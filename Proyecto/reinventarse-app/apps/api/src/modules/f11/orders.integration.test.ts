import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  ConfirmSaleRequest,
  CreateOrderRequest,
  OrderRequestStatus,
  InventoryItem,
  OrderCart,
  OrderConfirmationPreview,
  OrderDetail,
  OrderReceipt,
  RecoveredOrder,
  OrdersPage,
  SaleDetail,
  SaleQuote,
  SaleQuoteRequest,
} from "@reinventarse/contracts";
import { buildApp } from "../../app/build-app.js";
import { parseConfig } from "../../config.js";
import { createDatabase } from "../../database/connection.js";
import { requireLocalIntegrationDatabaseUrl } from "../../database/integration-url.js";
import { runMigrations } from "../../database/migrate.js";
import { recoverExpiredOutboxLeases } from "../../database/outbox/recovery.js";
import { InventoryService } from "../f03/application/inventory-service.js";
import { PricingService } from "../f03/application/pricing-service.js";
import { SupplierService } from "../f03/application/supplier-service.js";
import { businessDate } from "../f03/domain/rules.js";
import { DevelopmentMemoryMediaStore } from "../f03/infrastructure/development-memory-media-store.js";
import {
  dispatchSaleAnalytics,
  saleConfirmedEvent,
} from "../f05/application/analytics-outbox.js";
import { measurementBody } from "../f08/google-analytics.js";
import { setPublication } from "../f10/publication.js";
import { AdminSessionService } from "../security/application/admin-session-service.js";
import type { FirebaseIdentityProvider } from "../security/application/identity-provider.js";
import { dispatchOrderMail, removeExpiredOrderRequests } from "./mail.js";
import { orderMailEvent } from "./mail-policy.js";
import { OrdersService } from "./orders.js";
import { orderLinkToken } from "./order-link.js";
import { hashRequest } from "../../http/request-hash.js";

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url || new URL(url).pathname !== "/reinventarse_f11_test")(
  "F11 pedidos en PostgreSQL y HTTP",
  () => {
    const config = parseConfig({
      NODE_ENV: "test",
      DATABASE_URL: requireLocalIntegrationDatabaseUrl(url),
      LOG_LEVEL: "silent",
    });
    const runtime = createDatabase(config);
    const db = runtime.database;
    const restrictedUrl = new URL(config.databaseUrl);
    restrictedUrl.username = "f02_app";
    restrictedUrl.password = "f06-synthetic-restricted";
    const restricted =
      process.env.F11_TEST_RESTRICTED === "true"
        ? createDatabase({
            ...config,
            databaseUrl: restrictedUrl.toString(),
          })
        : runtime;
    const origin = "http://127.0.0.1:5173";
    const secret = "f11-synthetic-session-secret-no-external-provider";
    const identity: FirebaseIdentityProvider = {
      async verifyGoogleIdToken() {
        throw new Error("Synthetic sessions only");
      },
      async getUserByUid() {
        return null;
      },
      async findGoogleUserByVerifiedEmail() {
        return null;
      },
    };
    const sessions = new AdminSessionService(db, identity, secret);
    const mediaStore = new DevelopmentMemoryMediaStore();
    const inventory = new InventoryService(db, mediaStore);
    const pricing = new PricingService(db);
    const suffix = randomUUID();
    const tariff = `F11 precio ${suffix.slice(0, 8)}`;
    const buyer = (alias: string) => `${alias}-${suffix}@example.invalid`;
    const path = "/api/v1/orders";
    let requestClock: Date | undefined;
    const management = "/api/v1/order-management";
    const salesPath = "/api/v1/sales";
    let app: Awaited<ReturnType<typeof buildApp>>;
    let operator: Awaited<ReturnType<typeof staff>>;
    let catalog: Awaited<ReturnType<typeof staff>>;
    let onlyOrders: Awaited<ReturnType<typeof staff>>;
    let supplierId: string,
      categoryId: string,
      segmentId: string,
      subcategoryId: string;
    let photo: Buffer;

    async function staff(capabilities: string[]) {
      const id = randomUUID();
      const email = buyer(id);
      await db
        .insertInto("staff_accounts")
        .values({
          id,
          firebase_uid: id,
          email,
          email_normalized: email,
          role: "empleada",
          capabilities,
          is_enabled: true,
        })
        .execute();
      const now = new Date();
      return sessions.create(
        { uid: id, email, displayName: "Personal sintético", authTime: now },
        now,
      );
    }

    function staffHeaders(who = operator) {
      return {
        origin,
        cookie: `rv_session=${who.token}`,
        "x-csrf-token": who.session.csrfToken,
      };
    }

    async function garment(
      name: string,
      published = true,
    ): Promise<InventoryItem> {
      const item = await inventory.create(
        {
          supplierId,
          categoryId,
          subcategoryId,
          segmentId,
          productName: name,
          tariffLabel: tariff,
        },
        operator.session.actor.id,
        randomUUID(),
        new Date(),
      );
      await inventory.addPhoto(
        item.id,
        photo,
        "image/jpeg",
        operator.session.actor.id,
      );
      if (published)
        await setPublication(
          db,
          item.id,
          true,
          (await inventory.get(item.id)).item.version,
          operator.session.actor.id,
          new Date(),
        );
      return item;
    }

    async function changeTariff(priceCents: number) {
      const current = (await pricing.listTariffs()).find(
        ({ label }) => label === tariff,
      )!;
      await pricing.upsertTariff(
        { label: tariff, priceCents, expectedVersion: current.version },
        new Date(),
      );
    }

    async function cart(codes: string[]) {
      const response = await app.inject({
        method: "POST",
        url: `${path}/cart`,
        headers: { origin },
        payload: { codes },
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json<OrderCart>();
    }

    function send(key: string, input: CreateOrderRequest) {
      const remoteAddress = `127.${Buffer.from(key.slice(0, 6), "hex").join(".")}`;
      return app.inject({
        method: "POST",
        url: path,
        headers: { origin, "idempotency-key": key },
        payload: input,
        remoteAddress,
      });
    }

    async function tokenFor(key: string) {
      const row = await db
        .selectFrom("digital_order_requests")
        .select(["id", "generation"])
        .where("attempt_hash", "=", hashRequest(key))
        .executeTakeFirstOrThrow();
      return orderLinkToken(secret, row.id, row.generation);
    }

    function confirm(token: string, revision: string, source = origin) {
      return app.inject({
        method: "POST",
        url: `${path}/confirmation`,
        headers: { origin: source },
        payload: { token, revision },
        remoteAddress: `127.${Buffer.from(hashRequest(token).slice(0, 6), "hex").join(".")}`,
      });
    }

    function preview(token: string) {
      return app.inject({
        method: "POST",
        url: `${path}/confirmation/preview`,
        headers: { origin },
        payload: { token },
      });
    }

    function cancel(token: string, source = origin) {
      return app.inject({
        method: "POST",
        url: `${path}/confirmation/cancel`,
        headers: { origin: source },
        payload: { token },
        remoteAddress: `127.${Buffer.from(hashRequest(token).slice(0, 6), "hex").join(".")}`,
      });
    }

    async function order(codes: string[], alias: string) {
      const key = randomUUID();
      const input = {
        codes,
        name: "Visitante sintético",
        surname: "Ejemplo",
        dni: "12345678",
        email: buyer(alias),
        revision: (await cart(codes)).revision,
      };
      const response = await send(key, input);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json<OrderRequestStatus>().state).toBe(
        "awaiting_confirmation",
      );
      const confirmed = await confirm(await tokenFor(key), input.revision);
      expect(confirmed.statusCode, confirmed.body).toBe(200);
      const result = confirmed.json<RecoveredOrder>();
      const { id, mail_id: mailId } = await db
        .selectFrom("digital_orders")
        .select(["id", "mail_id"])
        .where("code", "=", result.code)
        .executeTakeFirstOrThrow();
      return { key, input, result, id, mailId };
    }

    function recover(key: string, source = origin) {
      return app.inject({
        method: "POST",
        url: `${path}/attempt`,
        headers: { origin: source, "idempotency-key": key },
      });
    }

    function detail(id: string) {
      return app.inject({
        method: "GET",
        url: `${management}/${id}`,
        headers: staffHeaders(),
      });
    }
    function discard(id: string, who = operator, csrf = true, reason = "El cliente pidió cerrar el pedido") {
      const headers = csrf
        ? staffHeaders(who)
        : { origin, cookie: `rv_session=${who.token}` };
      return app.inject({
        method: "POST",
        url: `${management}/${id}/discard`,
        headers,
        payload: { reason },
      });
    }

    async function saleInput(
      codes: string[],
      orderId?: string,
    ): Promise<ConfirmSaleRequest> {
      const input: SaleQuoteRequest = {
        codes,
        funding: { kind: "external" },
        ...(orderId ? { orderId } : {}),
      };
      const quote = await app.inject({
        method: "POST",
        url: `${salesPath}/quote`,
        headers: staffHeaders(),
        payload: input,
      });
      expect(quote.statusCode, quote.body).toBe(200);
      const { revision, external } = quote.json<SaleQuote>();
      return {
        ...input,
        revision,
        external: { method: "cash", amount: external },
      };
    }

    function sell(
      payload: ConfirmSaleRequest,
      key = randomUUID(),
      who = operator,
    ) {
      return app.inject({
        method: "POST",
        url: salesPath,
        headers: { ...staffHeaders(who), "idempotency-key": key },
        payload,
      });
    }

    async function counts() {
      const [sales, cash, units, credits] = await Promise.all([
        db
          .selectFrom("economic_sales")
          .select((eb) => eb.fn.countAll().as("n"))
          .executeTakeFirstOrThrow(),
        db
          .selectFrom("economic_cash_movements")
          .select((eb) => eb.fn.countAll().as("n"))
          .executeTakeFirstOrThrow(),
        db
          .selectFrom("inventory_items")
          .select((eb) => eb.fn.countAll().as("n"))
          .where("status", "=", "sold")
          .executeTakeFirstOrThrow(),
        db
          .selectFrom("credit_origins")
          .select((eb) => eb.fn.countAll().as("n"))
          .executeTakeFirstOrThrow(),
      ]);
      return [sales.n, cash.n, units.n, credits.n].map(Number);
    }

    beforeAll(async () => {
      await runMigrations(runtime);
      if (restricted !== runtime) {
        await runtime.pool
          .query(`GRANT SELECT, INSERT, UPDATE ON admin_sessions, staff_accounts TO f02_app;
          GRANT SELECT, UPDATE ON system_write_coordinator TO f02_app;`);
      }
      [operator, onlyOrders, catalog] = await Promise.all([
        staff(["sales.manage", "orders.manage"]),
        staff(["orders.manage"]),
        staff(["catalog.manage"]),
      ]);
      const now = new Date();
      const actorId = operator.session.actor.id;
      supplierId = (
        await new SupplierService(db).create(
          { name: `Proveedora sintética ${suffix}` },
          actorId,
          randomUUID(),
          now,
        )
      ).id;
      categoryId = (
        await inventory.createClassification(
          "category",
          `Categoría ${suffix}`,
          undefined,
          now,
        )
      ).id;
      subcategoryId = (
        await inventory.createClassification(
          "subcategory",
          `Subcategoría ${suffix}`,
          categoryId,
          now,
        )
      ).id;
      segmentId = (
        await inventory.createClassification(
          "segment",
          `Segmento ${suffix}`,
          undefined,
          now,
        )
      ).id;
      await pricing.upsertTariff({ label: tariff, priceCents: 600000 }, now);
      photo = await sharp({
        create: { width: 80, height: 80, channels: 3, background: "#c6a477" },
      })
        .jpeg()
        .toBuffer();
      const shared = { database: restricted.database, appOrigin: origin };
      app = await buildApp({
        config,
        checkDatabase: async () => undefined,
        loggerEnabled: false,
        orders: {
          ...shared,
          accepting: true,
          linkSecret: secret,
          clock: () => requestClock ?? new Date(),
        },
        sales: shared,
        security: {
          ...shared,
          identity,
          csrfSecret: secret,
          production: false,
          firebaseWebApiKey: "",
          firebaseWebAppId: "",
        },
      });
    });

    afterAll(async () => {
      await app?.close();
      if (runtime !== restricted) await restricted.close();
      await runtime.close();
    });

    it("revalida precio, promoción, duplicados, datos y disponibilidad antes de generar", async () => {
      const item = await garment("Prenda cambio de condiciones");
      const hidden = await garment("Prenda fuera de catálogo", false);
      const old = await cart([item.code, hidden.code]);
      expect(old).toMatchObject({
        totalCents: 600000,
        unavailable: [hidden.code],
      });
      const initial = await cart([item.code]);
      const base = {
        name: "Visitante",
        surname: "Ejemplo",
        dni: "12345678",
        email: buyer("validacion"),
        codes: [item.code],
        revision: initial.revision,
      };
      for (const input of [
        { ...base, codes: [] },
        { ...base, email: "sin-arroba" },
        { ...base, codes: [item.code, item.code] },
        { ...base, dni: "12.345.678" },
        { ...base, dni: "123456789" },
        { ...base, surname: undefined } as unknown as CreateOrderRequest,
      ]) {
        expect((await send(randomUUID(), input)).statusCode).toBe(400);
      }
      expect(
        (await send(randomUUID(), { ...base, name: "  " })).statusCode,
      ).toBe(422);
      await changeTariff(1000000);
      const today = businessDate(new Date());
      await pricing.createCampaign(
        {
          name: `Promoción F11 ${suffix}`,
          scope: "category",
          categoryId,
          percentBasisPoints: 1000,
          startsOn: today,
          endsOn: businessDate(new Date(Date.now() + 86_400_000)),
        },
        new Date(),
      );
      const changed = await send(randomUUID(), base);
      expect(changed.json()).toMatchObject({
        error: { code: "ORDER_CART_CHANGED" },
      });
      expect(await cart([item.code])).toMatchObject({ totalCents: 900000 });
      const current = await cart([item.code]);
      await setPublication(
        db,
        item.id,
        false,
        (await inventory.get(item.id)).item.version,
        operator.session.actor.id,
        new Date(),
      );
      expect(
        (await send(randomUUID(), { ...base, revision: current.revision }))
          .statusCode,
      ).toBe(409);
    });

    it("mantiene un solo pedido y mail ante doble envío y protege el detalle y descarte", async () => {
      const item = await garment("Oferta repetible");
      const key = randomUUID();
      const input = {
        name: "Visitante sintético",
        surname: "Ejemplo",
        dni: "12345678",
        email: buyer("duplicado"),
        codes: [item.code],
        revision: (await cart([item.code])).revision,
      };
      const before = await counts();
      const [first, second] = await Promise.all([
        send(key, input),
        send(key, input),
      ]);
      expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
      const staged = first.json<OrderRequestStatus>();
      expect(staged.state).toBe("awaiting_confirmation");
      expect(second.json()).toEqual(staged);
      expect((await recover(key)).statusCode).toBe(404);
      expect(
        await db
          .selectFrom("digital_orders")
          .select("id")
          .where("customer_email", "=", input.email)
          .execute(),
      ).toHaveLength(0);
      const token = await tokenFor(key);
      const confirmations = await Promise.all([
        confirm(token, input.revision),
        confirm(token, input.revision),
      ]);
      expect(confirmations.map(({ statusCode }) => statusCode)).toEqual([
        200, 200,
      ]);
      const receipt = confirmations[0]!.json<OrderReceipt>();
      expect(confirmations[1]!.json()).toEqual(receipt);
      expect(receipt).toMatchObject({
        code: expect.stringMatching(/^P-[A-F0-9]{12}$/u),
        mail: "pending",
        status: "pending",
        quantity: 1,
      });
      expect((await send(key, { ...input, name: "Distinto" })).statusCode).toBe(
        409,
      );
      expect((await recover(key)).json()).toEqual({
        ...receipt,
        codes: input.codes,
      });
      expect((await recover(key, "https://example.invalid")).statusCode).toBe(
        403,
      );
      expect((await recover(randomUUID())).statusCode).toBe(404);
      expect(await counts()).toEqual(before);

      const rows = await db
        .selectFrom("digital_orders")
        .select(["id", "mail_id"])
        .where("customer_email", "=", input.email)
        .execute();
      expect(rows).toHaveLength(1);
      const entry = rows[0]!;
      expect((await app.inject(`${path}/${receipt.code}`)).statusCode).toBe(
        404,
      );
      expect((await app.inject(`${management}/${entry.id}`)).statusCode).toBe(
        401,
      );
      expect(
        (
          await app.inject({
            url: `${management}/${entry.id}`,
            headers: staffHeaders(catalog),
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            url: `${management}?code=${receipt.code.toLowerCase()}`,
            headers: staffHeaders(onlyOrders),
          })
        ).json(),
      ).toMatchObject({ items: [{ code: receipt.code, status: "pending" }] });
      expect((await detail(randomUUID())).statusCode).toBe(404);
      expect((await discard(entry.id, operator, false)).statusCode).toBe(403);
      expect((await discard(entry.id, catalog)).statusCode).toBe(403);
      expect((await discard(entry.id, onlyOrders, true, "   ")).statusCode).toBe(400);
      expect((await discard(entry.id, onlyOrders)).statusCode).toBe(204);
      expect((await discard(entry.id, onlyOrders, true, "El motivo original se conserva")).statusCode).toBe(204);
      expect((await detail(entry.id)).json()).toMatchObject({
        status: "discarded",
        closedBy: "Empleada",
        closedAt: expect.any(String),
        discardReason: "El cliente pidió cerrar el pedido",
      });
      const found = await app.inject({
        method: "POST",
        url: `${path}/lookup`,
        headers: { origin },
        payload: { code: receipt.code },
      });
      expect(found.statusCode).toBe(200);
      expect(found.json()).toMatchObject({ status: "discarded" });
      expect(found.json()).not.toHaveProperty("discardReason");
      expect((await inventory.get(item.id)).item.status).toBe("available");
      expect(await counts()).toEqual(before);
    });

    it("elimina la solicitud cancelada y conserva pedidos ya confirmados", async () => {
      const item = await garment("Prenda del ensayo de cancelación");
      const key = randomUUID();
      const input = {
        codes: [item.code],
        name: "Visitante",
        surname: "Ejemplo",
        dni: "12345678",
        email: buyer("cancelacion-publica"),
        revision: (await cart([item.code])).revision,
      };
      const before = await counts();
      expect((await send(key, input)).statusCode).toBe(200);
      const token = await tokenFor(key);
      expect((await cancel(token, "https://example.invalid")).statusCode).toBe(403);
      expect((await preview(token)).statusCode).toBe(200);
      expect((await cancel(token)).statusCode).toBe(204);
      expect((await confirm(token, input.revision)).statusCode).toBe(404);
      expect((await preview(token)).statusCode).toBe(404);
      expect((await cancel(token)).statusCode).toBe(404);
      const stored = await db.selectFrom("digital_order_requests")
        .select("id").where("attempt_hash", "=", hashRequest(key)).execute();
      expect(stored).toHaveLength(0);
      expect(await db.selectFrom("digital_orders").select("id")
        .where("customer_email", "=", input.email).execute()).toHaveLength(0);
      expect((await cart([item.code])).items[0]?.code).toBe(item.code);

      const confirmed = await order([item.code], "cancelacion-pedido-confirmado");
      const confirmedToken = await tokenFor(confirmed.key);
      expect((await cancel(confirmedToken)).statusCode).toBe(409);
      expect((await recover(confirmed.key)).json()).toMatchObject({ code: confirmed.result.code });
      expect(await counts()).toEqual(before);
    });

    it("confirma desde el correo, renueva enlaces, elimina solicitudes vencidas y consulta sin datos privados", async () => {
      const [item, other] = await Promise.all([
        garment("Prenda confirmada por correo & <M>"),
        garment("Prenda retirada durante la solicitud"),
      ]);
      const now = new Date();
      const key = randomUUID();
      const stale = randomUUID();
      const expires = randomUUID();
      const authOnly = (suffix: string, session: string) =>
        app.inject({
          method: "POST",
          url: `${path}/request/${suffix}`,
          headers: { origin, "idempotency-key": session },
        });
      const contact = {
        name: "Visitante",
        surname: "Ejemplo",
        dni: "1234567",
        email: buyer("enlace"),
      };
      const original = await cart([item.code]);
      const retiredCart = await cart([other.code]);
      const startingTariff = (await pricing.listTariffs()).find(
        ({ label }) => label === tariff,
      )!.priceCents;
      const messages: { subject: string; text: string; html: string }[] = [];
      const drain = async () => {
        for (
          let i = 0;
          i < 80 &&
          (await dispatchOrderMail(
            restricted.database,
            async (message) => {
              if (message.to === contact.email) messages.push(message);
              return "accepted";
            },
            () => requestClock!,
            { origin, secret },
          ));
          i++
        ) {
          // Keeping this bounded also detects repeatedly leased jobs.
        }
      };
      const expectedDate = new Intl.DateTimeFormat("es-AR", {
        day: "2-digit",
        month: "2-digit",
        year: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        timeZone: "America/Argentina/Buenos_Aires",
      });
      const deadline = expectedDate.format(new Date(now.getTime() + 86_400_000));
      const expectMailDate = (token: string, sentence: string) => {
        const matching = messages.filter(({ text }) => text.includes(token));
        expect(matching).toHaveLength(1);
        expect(matching[0]!.text).toContain(sentence);
        expect(matching[0]!.text).not.toContain("(hora argentina)");
        expect(matching[0]!.html).toContain(`<p>${sentence}</p>`);
        expect(matching[0]!.html).not.toContain("(hora argentina)");
      };
      const expectRequestMail = (token: string) => {
        const sentence = `Podés confirmar hasta el ${deadline}.`;
        const link = `${origin}/tienda/pedidos/confirmar#${token}`;
        expectMailDate(token, sentence);
        const message = messages.find(({ text }) => text.includes(token))!;
        expect(message.text.split("\n\n")).toEqual([
          "Para generar tu pedido, abrí el enlace y presioná el botón «Confirmar pedido» en la tienda.",
          link,
          sentence,
          "Si no hiciste esta solicitud, podés ignorar este correo.",
        ]);
        expect(message.html).toContain("<strong>Confirmar pedido</strong> en la tienda.</p>");
        expect(message.html).toContain(`<a href="${link}">Abrir confirmación del pedido</a>`);
      };
      requestClock = now;
      try {
        const initial = await send(key, {
          ...contact,
          codes: [item.code],
          revision: original.revision,
        });
        expect(initial.json()).toMatchObject({
          state: "awaiting_confirmation",
          codes: [item.code],
          mail: "pending",
          remainingResends: 3,
        });
        expect(
          (
            await send(stale, {
              ...contact,
              codes: [other.code],
              revision: retiredCart.revision,
            })
          ).statusCode,
        ).toBe(200);
        expect(
          (
            await send(expires, {
              ...contact,
              codes: [item.code],
              revision: original.revision,
            })
          ).statusCode,
        ).toBe(200);
        expect((await authOnly("resend", randomUUID())).statusCode).toBe(404);
        expect((await authOnly("resend", key)).statusCode).toBe(429);
        const oldToken = await tokenFor(key);
        await drain();
        expectRequestMail(oldToken);
        messages.length = 0;
        requestClock = new Date(now.getTime() + 60_000);
        expect((await authOnly("resend", key)).json()).toMatchObject({
          remainingResends: 2,
          codes: [item.code],
          expiresAt: initial.json().expiresAt,
        });
        expect((await preview(oldToken)).statusCode).toBe(404);
        expect((await cancel(oldToken)).statusCode).toBe(404);
        for (const [minutes, remaining] of [
          [2, 1],
          [3, 0],
        ] as const) {
          requestClock = new Date(now.getTime() + minutes * 60_000);
          expect((await authOnly("resend", key)).json()).toMatchObject({
            remainingResends: remaining,
          });
        }
        requestClock = new Date(now.getTime() + 4 * 60_000);
        expect((await authOnly("resend", key)).statusCode).toBe(429);
        const token = await tokenFor(key);
        await drain();
        expectRequestMail(token);
        expect(messages.some(({ text }) => text.includes(oldToken))).toBe(
          false,
        );
        expect((await authOnly("status", key)).json()).toMatchObject({
          state: "awaiting_confirmation",
          codes: [item.code],
          mail: "accepted",
        });
        const before = await counts();
        await inventory.transition(
          other.id,
          "returned",
          "Salida sintética",
          operator.session.actor.id,
          randomUUID(),
        );
        const unavailable = await preview(await tokenFor(stale));
        expect(unavailable.json()).toMatchObject({
          state: "review",
          cart: { unavailable: [other.code] },
          unavailableLines: [{ code: other.code, name: "Prenda retirada durante la solicitud" }],
        });
        expect(
          (
            await confirm(
              await tokenFor(stale),
              unavailable.json().cart.revision,
            )
          ).statusCode,
        ).toBe(409);
        await changeTariff(startingTariff + 100_000);
        const review = (await preview(token)).json();
        expect(review).toMatchObject({
          state: "review",
          changed: true,
          pricesChanged: true,
          originalTotalCents: original.totalCents,
        });
        expect(review.cart.totalCents).not.toBe(original.totalCents);
        expect((await confirm(token, original.revision)).statusCode).toBe(409);
        expect(
          (
            await confirm(
              token,
              review.cart.revision,
              "https://untrusted.example",
            )
          ).statusCode,
        ).toBe(403);
        const receipt = (
          await confirm(token, review.cart.revision)
        ).json<OrderReceipt>();
        expect(receipt.createdAt).toBe(requestClock.toISOString());
        expect(
          Date.parse(receipt.expiresAt) - Date.parse(receipt.createdAt),
        ).toBe(14 * 86_400_000);
        await drain();
        const expiryParagraph = `El pedido tiene una vigencia de 14 días corridos desde su confirmación. Vence el ${expectedDate.format(new Date(receipt.expiresAt))}.`;
        expectMailDate(receipt.code, expiryParagraph);
        const finalMessage = messages.find(({ text }) => text.includes(receipt.code))!;
        expect(finalMessage.text.split("\n\n").slice(-5)).toEqual([
          "Presentá este código en el local. Puede presentarlo otra persona.",
          "Consultá el pedido con tu código en el siguiente enlace:",
          `${origin}/tienda/carrito#consultar-pedido`,
          expiryParagraph,
          "El pedido no reserva prendas ni congela precios. Revisamos disponibilidad y precios al momento de la compra. El pago se realiza en el local.",
        ]);
        expect(finalMessage.html).toContain(
          `<a href="${origin}/tienda/carrito#consultar-pedido">Consultar pedido</a>`,
        );
        expect(finalMessage.text).toContain("Prenda confirmada por correo & <M>");
        expect(finalMessage.html).toContain("Prenda confirmada por correo &amp; &lt;M&gt;");
        expect((await confirm(token, original.revision)).json()).toMatchObject({
          code: receipt.code,
        });
        expect(await counts()).toEqual(before);
        const found = await app.inject({
          method: "POST",
          url: `${path}/lookup`,
          headers: { origin },
          payload: { code: receipt.code },
        });
        expect(found.statusCode).toBe(200);
        expect(found.json()).toMatchObject({
          code: receipt.code,
          status: "pending",
          lines: [{ code: item.code }],
        });
        expect(found.body).not.toContain(contact.dni);
        expect(found.body).not.toContain(contact.email);
        expect(found.body).not.toContain(contact.surname);
        const orderRow = await db
          .selectFrom("digital_orders")
          .select("id")
          .where("code", "=", receipt.code)
          .executeTakeFirstOrThrow();
        expect((await detail(orderRow.id)).json()).toMatchObject({
          surname: contact.surname,
          dni: contact.dni,
        });
        const expiredToken = await tokenFor(expires);
        requestClock = new Date(now.getTime() + 86_400_000);
        expect((await preview(expiredToken)).statusCode).toBe(410);
        await removeExpiredOrderRequests(restricted.database, requestClock);
        expect((await preview(expiredToken)).statusCode).toBe(404);
        expect((await preview(token)).json()).toMatchObject({
          state: "confirmed",
          order: { code: receipt.code },
        });
      } finally {
        requestClock = undefined;
        await changeTariff(startingTariff);
      }
    });

    it("concreta una vez la selección parcial y comunica precio vigente y prenda agotada", async () => {
      const beforeSummary = await new OrdersService(db).summarize();
      await changeTariff(1000000);
      const [available, sold, foreign] = await Promise.all([
        garment("Prenda a vender"),
        garment("Prenda ya vendida"),
        garment("Prenda ajena al pedido"),
      ]);
      const request = await order([available.code, sold.code], "parcial");
      const informed = (await cart([available.code, sold.code])).totalCents;
      await changeTariff(1200000);
      expect((await sell(await saleInput([sold.code]))).statusCode).toBe(200);
      const current = (await detail(request.id)).json<OrderDetail>();
      const final = (await cart([available.code])).totalCents;
      expect(current.lines).toEqual([
        expect.objectContaining({
          code: available.code,
          current: expect.objectContaining({ finalCents: final }),
        }),
        expect.objectContaining({ code: sold.code, current: null }),
      ]);
      expect(current.totalCents).toBe(informed);
      expect(final).toBeGreaterThan(informed / 2);
      const input = await saleInput([available.code], request.id);
      expect(
        (await sell({ ...input, external: { method: "cash", amount: "1.00" } }))
          .statusCode,
      ).toBe(422);
      expect((await sell({ ...input, codes: [foreign.code] })).statusCode).toBe(
        422,
      );
      expect((await sell(input, randomUUID(), onlyOrders)).statusCode).toBe(
        403,
      );
      const key = randomUUID();
      const before = await counts();
      const [left, right] = await Promise.all([
        sell(input, key),
        sell(input, key),
      ]);
      expect([left.statusCode, right.statusCode]).toEqual([200, 200]);
      const sale = left.json<SaleDetail>();
      expect(right.json<SaleDetail>().id).toBe(sale.id);
      expect(await counts()).toEqual(before.map((n) => n + 1));
      expect((await sell(input)).statusCode).toBe(409);
      expect((await discard(request.id)).statusCode).toBe(409);
      expect((await detail(request.id)).json()).toMatchObject({
        status: "partially_completed",
        saleId: sale.id,
        lines: [
          { code: available.code, includedInSale: true },
          { code: sold.code, includedInSale: false },
        ],
      });
      expect((await detail(request.id)).json().lines[0]).not.toHaveProperty(
        "inventoryItemId",
      );
      const projected = await app.inject({
        url: `${management}?status=partially_completed&code=${request.result.code}&pageSize=10`,
        headers: staffHeaders(),
      });
      expect(projected.json()).toMatchObject({
        total: 1,
        next: null,
        items: [{ quantity: 2 }],
      });
      const summary = await app.inject({
        url: `${management}/summary`,
        headers: staffHeaders(onlyOrders),
      });
      expect(summary.statusCode).toBe(200);
      expect(summary.json()).toMatchObject({
        total: beforeSummary.total + 1,
        partiallyCompleted: beforeSummary.partiallyCompleted + 1,
      });
      const outbox = await db
        .selectFrom("outbox_messages")
        .select("payload")
        .where("message_type", "=", saleConfirmedEvent)
        .where(sql<string>`payload->>'transactionId'`, "=", sale.id)
        .execute();
      expect(outbox).toEqual([
        {
          payload: {
            transactionId: sale.id,
            currency: "ARS",
            quantity: 1,
            value: input.external.amount,
            occurredAt: expect.any(String),
            channel: "order",
          },
        },
      ]);
    });

    it("admite más de cinco pedidos independientes del mismo correo y recupera solo los intentos enviados", async () => {
      const item = await garment("Prenda para varios pedidos");
      const first = await order([item.code], "mismo-correo");
      const others = [];
      for (let index = 0; index < 5; index++)
        others.push(await order([item.code], "mismo-correo"));
      expect(
        new Set([first, ...others].map(({ result }) => result.code)).size,
      ).toBe(6);
      const second = others[0]!;
      await discard(second.id);
      const request = (attempts: string[], source = origin) =>
        app.inject({
          method: "POST",
          url: `${path}/recent`,
          headers: { origin: source },
          payload: { attempts },
        });
      const response = await request([first.key, second.key, randomUUID()]);
      expect(response.statusCode, response.body).toBe(200);
      const { items } = response.json<{ items: OrderReceipt[] }>();
      expect(items).toHaveLength(2);
      expect(items).toContainEqual(
        expect.objectContaining({
          code: second.result.code,
          status: "discarded",
        }),
      );
      const { codes: sentCodes, ...firstReceipt } = first.result;
      expect(sentCodes).toEqual([item.code]);
      expect(items).toContainEqual(firstReceipt);
      expect(Object.keys(items[0]!).sort()).toEqual([
        "code",
        "createdAt",
        "expiresAt",
        "mail",
        "quantity",
        "status",
        "totalCents",
      ]);
      const byCode = await request([first.result.code]);
      expect(byCode.statusCode).toBe(200);
      expect(byCode.json().items[0]).toMatchObject({ code: first.result.code });
      expect(byCode.json().items[0]).not.toHaveProperty("mail");
      expect(
        (await request([first.key], "https://example.invalid")).statusCode,
      ).toBe(403);
    });

    it("combina los filtros históricos con el código, el estado y las fechas locales", async () => {
      const first = await garment("Primera prenda para filtrar pedidos");
      const second = await garment("Segunda prenda para filtrar pedidos");
      const single = await order([first.code], "filtro-una");
      const pair = await order([first.code, second.code], "filtro-dos");
      const initial = pair.result.totalCents;
      const previousTariff = (await pricing.listTariffs()).find(
        ({ label }) => label === tariff,
      )!.priceCents;
      await changeTariff(previousTariff + 100_000);
      // Ambos registros quedan a lados opuestos de la medianoche en Córdoba.
      await db
        .updateTable("digital_orders")
        .set({ created_at: new Date("2026-11-21T02:59:59.999Z") })
        .where("id", "=", single.id)
        .execute();
      await db
        .updateTable("digital_orders")
        .set({ created_at: new Date("2026-11-21T03:00:00.000Z") })
        .where("id", "=", pair.id)
        .execute();
      const list = (params: string, who = operator) =>
        app.inject({
          url: `${management}?${params}`,
          headers: staffHeaders(who),
        });
      const request = `code=${pair.result.code}&from=2026-11-21&quantityOperator=gte&quantity=2&amountOperator=between&amountCents=${initial}&amountMaxCents=${initial}&pageSize=10`;
      const matched = await list(request, onlyOrders);
      await changeTariff(previousTariff);
      expect(matched.statusCode, matched.body).toBe(200);
      expect(matched.json<OrdersPage>()).toMatchObject({
        items: [{ code: pair.result.code, quantity: 2, totalCents: initial }],
        total: 1,
        next: null,
      });
      const status = matched.json<OrdersPage>().items[0]!.status;
      expect(
        (await list(`${request}&status=${status}`)).json<OrdersPage>().total,
      ).toBe(1);
      expect(
        (await list(`${request}&status=discarded`)).json<OrdersPage>().total,
      ).toBe(0);
      expect(
        (await list(`${request}&to=2026-11-21`)).json<OrdersPage>().total,
      ).toBe(1);
      expect(
        (
          await list(`code=${pair.result.code}&to=2026-11-20`)
        ).json<OrdersPage>().total,
      ).toBe(0);
      expect(
        (
          await list(
            `code=${single.result.code}&to=2026-11-20&quantityOperator=lte&quantity=1`,
          )
        ).json<OrdersPage>().total,
      ).toBe(1);
      expect(
        (
          await list(`code=${single.result.code}&from=2026-11-21`)
        ).json<OrdersPage>().total,
      ).toBe(0);
      expect(
        (
          await list(
            `code=${pair.result.code}&amountOperator=gt&amountCents=${initial}`,
          )
        ).json<OrdersPage>().total,
      ).toBe(0);
      expect(
        (
          await list(
            `code=${pair.result.code}&amountOperator=lt&amountCents=${initial + 1}`,
          )
        ).json<OrdersPage>().total,
      ).toBe(1);
      expect((await list(request, catalog)).statusCode).toBe(403);
      for (const params of [
        "from=2026-12-01&to=2026-11-30",
        "from=2026-02-30",
        "amountOperator=between&amountCents=200&amountMaxCents=100",
        "amountOperator=between&amountCents=200",
        "amountOperator=eq&amountCents=2.50",
        "quantityOperator=eq&quantity=-1",
        "quantityOperator=between&quantity=2&quantityMax=1",
      ]) {
        expect((await list(params)).statusCode, params).toBe(400);
      }
    });

    it("hace vencer a los 14 días sin tocar pedidos cerrados ni efectos económicos", async () => {
      const item = await garment("Prenda con vigencia");
      const pending = await order([item.code], "vence");
      const discarded = await order([item.code], "descartado-al-vencer");
      const soldItem = await garment("Prenda ya concretada");
      const completed = await order([soldItem.code], "concretado-al-vencer");
      expect((await discard(discarded.id)).statusCode).toBe(204);
      expect(
        (await sell(await saleInput([soldItem.code], completed.id))).statusCode,
      ).toBe(200);
      const proposal = await saleInput([item.code], pending.id);
      const expires = Date.parse(pending.result.expiresAt);
      expect(expires - Date.parse(pending.result.createdAt)).toBe(
        14 * 86_400_000,
      );
      const at = (millis: number) =>
        new OrdersService(db, () => new Date(millis));
      const beforeExpiry = await at(expires - 1).summarize();
      expect(beforeExpiry.nextExpiry).toBe(pending.result.expiresAt);
      const afterExpiry = await at(expires).summarize();
      expect(afterExpiry).toMatchObject({
        total: beforeExpiry.total,
        pending: beforeExpiry.pending - 1,
        expired: beforeExpiry.expired + 1,
        completed: beforeExpiry.completed,
        discarded: beforeExpiry.discarded,
      });
      expect((await at(expires - 1).recover(pending.key)).status).toBe(
        "pending",
      );
      expect((await at(expires).recover(pending.key)).status).toBe("expired");
      expect(
        (await at(expires + 86_400_000).recover(discarded.key)).status,
      ).toBe("discarded");
      expect(
        (await at(expires + 86_400_000).recover(completed.key)).status,
      ).toBe("completed");

      await db
        .updateTable("digital_orders")
        .set({ created_at: new Date(Date.now() - 14 * 86_400_000) })
        .where("id", "=", pending.id)
        .execute();
      const expired = (await detail(pending.id)).json<OrderDetail>();
      expect(expired).toMatchObject({
        status: "expired",
        closedBy: null,
        closedAt: expired.expiresAt,
      });
      expect(
        (
          await app.inject({
            url: `${management}?status=expired&code=${expired.code}`,
            headers: staffHeaders(),
          })
        ).json(),
      ).toMatchObject({ items: [{ code: expired.code, status: "expired" }] });
      const before = await counts();
      const quote = await app.inject({
        method: "POST",
        url: `${salesPath}/quote`,
        headers: staffHeaders(),
        payload: {
          codes: proposal.codes,
          funding: proposal.funding,
          orderId: pending.id,
        },
      });
      expect(quote.json()).toMatchObject({ error: { code: "ORDER_EXPIRED" } });
      expect((await sell(proposal)).json()).toMatchObject({
        error: { code: "ORDER_EXPIRED" },
      });
      expect((await discard(pending.id)).json()).toMatchObject({
        error: { code: "ORDER_EXPIRED" },
      });
      expect(await counts()).toEqual(before);
      expect((await inventory.get(item.id)).item.status).toBe("available");
    });

    it("rechaza una cotización abierta tras otra salida, un nuevo precio o una promoción", async () => {
      const kept = await garment("Prenda que debe seguir sin vender");
      const actor = operator.session.actor.id;
      for (const status of ["returned", "donated", "sold"] as const) {
        const item = await garment(`Prenda con salida ${status}`);
        const request = await order([item.code, kept.code], `salida-${status}`);
        const stale = await saleInput([item.code, kept.code], request.id);
        if (status === "sold") {
          expect((await sell(await saleInput([item.code]))).statusCode).toBe(
            200,
          );
        } else {
          if (status === "donated") {
            await db
              .updateTable("suppliers")
              .set({ donation_consent: "yes" })
              .where("id", "=", supplierId)
              .execute();
            await db
              .updateTable("inventory_items")
              .set({ received_on: "2020-01-01" })
              .where("id", "=", item.id)
              .execute();
          }
          await inventory.transition(
            item.id,
            status,
            "Salida sintética",
            actor,
            randomUUID(),
          );
          if (status === "donated") {
            await db
              .updateTable("suppliers")
              .set({ donation_consent: "unknown" })
              .where("id", "=", supplierId)
              .execute();
          }
        }
        const before = await counts();
        const quote = await app.inject({
          method: "POST",
          url: `${salesPath}/quote`,
          headers: staffHeaders(),
          payload: {
            codes: stale.codes,
            orderId: request.id,
            funding: stale.funding,
          },
        });
        const confirmation = await sell(stale);
        for (const result of [quote, confirmation]) {
          expect(result.statusCode).toBe(409);
          expect(result.json()).toMatchObject({
            error: { code: "SALE_ITEM_UNAVAILABLE" },
          });
        }
        expect((await detail(request.id)).json()).toMatchObject({
          status: "pending",
          saleId: null,
          totalCents: request.result.totalCents,
        });
        expect((await inventory.get(kept.id)).item.status).toBe("available");
        expect(await counts()).toEqual(before);
      }

      const request = await order([kept.code], "revision-economica");
      const tariffBefore = (await pricing.listTariffs()).find(
        ({ label }) => label === tariff,
      )!.priceCents;
      const before = await counts();
      const beforePrice = await saleInput([kept.code], request.id);
      await changeTariff(tariffBefore + 200_000);
      const priceConflict = await sell(beforePrice);
      expect(priceConflict.statusCode).toBe(409);
      expect(priceConflict.json()).toMatchObject({
        error: { code: "SALE_QUOTE_CHANGED" },
      });
      const beforePromotion = await saleInput([kept.code], request.id);
      const campaign = {
        name: `Promoción durante cotización ${suffix}`,
        scope: "category",
        categoryId,
        percentBasisPoints: 4500,
        startsOn: businessDate(new Date()),
        endsOn: businessDate(new Date(Date.now() + 86_400_000)),
      } as const;
      const created = await pricing.createCampaign(campaign);
      const promoConflict = await sell(beforePromotion);
      expect(promoConflict.statusCode).toBe(409);
      expect(promoConflict.json()).toMatchObject({
        error: { code: "SALE_QUOTE_CHANGED" },
      });
      await pricing.updateCampaign(created.id, {
        ...campaign,
        isActive: false,
        expectedVersion: created.version,
      });
      await changeTariff(tariffBefore);
      expect(await counts()).toEqual(before);
      expect((await inventory.get(kept.id)).item.status).toBe("available");
      expect((await detail(request.id)).json()).toMatchObject({
        status: "pending",
        saleId: null,
        totalCents: request.result.totalCents,
      });
    });

    it("acepta solo la composición revisada y registra un único pedido y correo definitivo", async () => {
      const [kept, first, second] = await Promise.all([
        garment("Prenda que sigue disponible"),
        garment("Primera prenda retirada"),
        garment("Segunda prenda retirada"),
      ]);
      const codes = [kept.code, first.code, second.code];
      const original = await cart(codes);
      const key = randomUUID();
      const email = buyer("aceptacion-parcial");
      expect((await send(key, {
        codes,
        revision: original.revision,
        name: "Visitante",
        surname: "Ejemplo",
        dni: "12345678",
        email,
      })).statusCode).toBe(200);
      const token = await tokenFor(key);
      const remove = (item: InventoryItem) =>
        inventory.transition(item.id, "returned", "Salida sintética", operator.session.actor.id, randomUUID());
      const review = async () => {
        const response = await preview(token);
        expect(response.statusCode, response.body).toBe(200);
        const result = response.json<OrderConfirmationPreview>();
        if (result.state !== "review") throw new Error("Faltó la revisión de la solicitud");
        return result;
      };
      await remove(first);
      const partial = await review();
      expect(partial.unavailableLines).toEqual([{ code: first.code, name: "Primera prenda retirada" }]);
      expect(partial.pricesChanged).toBe(false);
      expect((await confirm(token, original.revision)).statusCode).toBe(409);
      await remove(second);
      expect((await confirm(token, partial.cart.revision)).statusCode).toBe(409);
      const oneLeft = await review();
      const tariffBefore = (await pricing.listTariffs()).find(({ label }) => label === tariff)!.priceCents;
      try {
        await changeTariff(tariffBefore + 200_000);
        expect((await confirm(token, oneLeft.cart.revision)).statusCode).toBe(409);
        const latest = await review();
        expect(latest.unavailableLines).toEqual([
          { code: first.code, name: "Primera prenda retirada" },
          { code: second.code, name: "Segunda prenda retirada" },
        ]);
        expect(latest.pricesChanged).toBe(true);
        expect(latest.cart.items.map(({ code }) => code)).toEqual([kept.code]);
        expect(latest.cart.totalCents).toBe(latest.cart.items[0]!.finalPriceCents);
        const results = await Promise.all([
          confirm(token, latest.cart.revision),
          confirm(token, latest.cart.revision),
        ]);
        for (const result of results) expect(result.statusCode, result.body).toBe(200);
        const receipt = results[0]!.json();
        expect(results[1]!.json()).toEqual(receipt);
        expect(receipt).toMatchObject({ status: "pending", codes: [kept.code], quantity: 1, totalCents: latest.cart.totalCents });
        const stored = await db.selectFrom("digital_orders").select(["id", "mail_id"]).where("customer_email", "=", email).execute();
        expect(stored).toHaveLength(1);
        expect((await detail(stored[0]!.id)).json()).toMatchObject({
          status: "pending",
          totalCents: latest.cart.totalCents,
          lines: [{ code: kept.code, informedCents: latest.cart.totalCents }],
        });
        const final = await db.selectFrom("outbox_messages").select(["message_type", "payload"]).where("id", "=", stored[0]!.mail_id).executeTakeFirstOrThrow();
        expect(final.message_type).toBe(orderMailEvent);
        expect(final.payload).toEqual({ orderId: stored[0]!.id });
        const messages: string[] = [];
        for (let i = 0; i < 180 && messages.length === 0; i++) {
          if (!(await dispatchOrderMail(restricted.database, async (message) => {
            if (message.to === email && message.text.includes(receipt.code)) messages.push(message.text);
            return "accepted";
          }, () => new Date(), { origin, secret }))) break;
        }
        expect(messages).toHaveLength(1);
        expect(messages[0]).toContain(kept.productName);
        expect(messages[0]).not.toContain(first.productName);
        expect(messages[0]).not.toContain(second.productName);
        expect(messages[0]).toContain(
          new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" }).format(receipt.totalCents / 100),
        );
      } finally {
        await changeTariff(tariffBefore);
      }
    });

    it("conserva lo informado al confirmar y concilia la venta a tarifa y promoción vigentes", async () => {
      const item = await garment("Prenda con nueva etiqueta y promoción");
      const request = await order([item.code], "precio-despues-de-confirmar");
      const initial = (await detail(request.id)).json<OrderDetail>();
      const label = `F11 nueva etiqueta ${suffix.slice(0, 8)}`;
      await pricing.upsertTariff({ label, priceCents: 950_000 }, new Date());
      await inventory.update(item.id, {
        tariffLabel: label,
        expectedVersion: (await inventory.get(item.id)).item.version,
      }, operator.session.actor.id);
      const retagged = (await detail(request.id)).json<OrderDetail>();
      expect(retagged.lines[0]?.informedCents).toBe(initial.totalCents);
      expect(retagged.lines[0]?.current?.baseCents).toBe(950_000);
      const campaign = {
        name: `Promoción posterior ${suffix}`,
        scope: "category",
        categoryId,
        percentBasisPoints: 4500,
        startsOn: businessDate(new Date()),
        endsOn: businessDate(new Date(Date.now() + 86_400_000)),
      } as const;
      const created = await pricing.createCampaign(campaign);
      try {
        const current = (await detail(request.id)).json<OrderDetail>();
        expect(current.totalCents).toBe(initial.totalCents);
        expect(current.lines[0]).toMatchObject({
          informedCents: initial.totalCents,
          current: { baseCents: 950_000, finalCents: 522_500, campaign: campaign.name },
        });
        const input = await saleInput([item.code], request.id);
        expect(Number(input.external.amount)).toBe(5225);
        const sold = await sell(input);
        expect(sold.statusCode, sold.body).toBe(200);
        const sale = sold.json<SaleDetail>();
        const line = sale.lines[0]!;
        expect(Number(sale.total)).toBe(5225);
        expect(Number(line.credited)).toBe(2612.50);
        expect(Number(line.business)).toBe(2612.50);
        const cash = await db.selectFrom("economic_cash_movements").select(["amount", "method"]).where("sale_id", "=", sale.id).execute();
        expect(cash).toHaveLength(1);
        expect(cash[0]?.method).toBe("cash");
        expect(Number(cash[0]?.amount)).toBe(5225);
        const credit = await db.selectFrom("credit_origins").select("initial_amount").where("sale_line_id", "=", line.id).executeTakeFirstOrThrow();
        expect(Number(credit.initial_amount)).toBe(2612.50);
        expect((await detail(request.id)).json()).toMatchObject({
          status: "completed",
          totalCents: initial.totalCents,
          lines: [{ informedCents: initial.totalCents, includedInSale: true }],
        });
      } finally {
        await pricing.updateCampaign(created.id, {
          ...campaign,
          isActive: false,
          expectedVersion: created.version,
        });
      }
    });

    it("serializa venta física, otra concreción y descarte contra el pedido", async () => {
      const item = await garment("Unidad disputada");
      const request = await order([item.code], "carrera");
      const input = await saleInput([item.code], request.id);
      const physical = await saleInput([item.code]);
      const results = await Promise.all([
        sell(input),
        sell(physical),
        discard(request.id),
      ]);
      const saleStatuses = results
        .slice(0, 2)
        .map(({ statusCode }) => statusCode)
        .sort();
      expect(saleStatuses).toEqual([200, 409]);
      const orderStatus = (await detail(request.id)).json<OrderDetail>().status;
      expect(orderStatus).toBe(
        results[2]?.statusCode === 204 ? "discarded" : "completed",
      );

      const other = await garment("Otra unidad disputada");
      const second = await order([other.code], "dos-confirmaciones");
      const confirm = await saleInput([other.code], second.id);
      const competitions = await Promise.all([sell(confirm), sell(confirm)]);
      expect(competitions.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
    });

    it("recupera correo con cuota, marca rechazo e incertidumbre y entrega analítica sin duplicación", async () => {
      const item = await garment("Prenda para correo");
      const rejected = await order([item.code], "rechazado");
      const quota = await order([item.code], "cuota");
      const ambiguous = await order([item.code], "incierto");
      const crash = await order([item.code], "lease");
      const future = new Date(Date.now() + 5000);
      await db
        .updateTable("outbox_messages")
        .set({ status: "leased", lease_until: future })
        .where("id", "=", crash.mailId)
        .execute();
      await recoverExpiredOutboxLeases(db, new Date(+future + 1));
      const observed: { code: string; text: string }[] = [];
      const retried = new Set<string>();
      const capture = async (message: {
        code: string;
        text: string;
      }): Promise<"accepted" | "retry" | "uncertain" | "rejected"> => {
        observed.push(message);
        if (message.code === rejected.result.code) return "rejected";
        if (message.code === ambiguous.result.code) return "uncertain";
        if (message.code === quota.result.code && !retried.has(message.code)) {
          retried.add(message.code);
          return "retry";
        }
        return "accepted";
      };
      for (
        let index = 0;
        index < 40 &&
        (await dispatchOrderMail(restricted.database, capture, () => future));
        index++
      ) {
        /* drain */
      }
      expect((await recover(quota.key)).json()).toMatchObject({
        mail: "pending",
      });
      for (
        let index = 0;
        index < 40 &&
        (await dispatchOrderMail(
          restricted.database,
          capture,
          () => new Date(+future + 61_000),
        ));
        index++
      ) {
        /* retry */
      }
      expect((await recover(quota.key)).json()).toMatchObject({
        mail: "accepted",
      });
      expect((await recover(rejected.key)).json()).toMatchObject({
        mail: "failed",
      });
      expect((await recover(ambiguous.key)).json()).toMatchObject({
        mail: "uncertain",
      });
      expect((await recover(crash.key)).json()).toMatchObject({
        mail: "uncertain",
      });
      expect(
        observed.filter(({ code }) => code === ambiguous.result.code),
      ).toHaveLength(1);
      expect(
        observed.filter(({ code }) => code === crash.result.code),
      ).toHaveLength(0);
      expect(
        observed.find(({ code }) => code === quota.result.code)?.text,
      ).toContain("El pedido no reserva prendas ni congela precios");
      expect(
        await db
          .selectFrom("outbox_messages")
          .select("payload")
          .where("id", "=", quota.mailId)
          .where("message_type", "=", orderMailEvent)
          .executeTakeFirst(),
      ).toEqual({ payload: { orderId: quota.id } });

      const analytics: ReturnType<typeof measurementBody>[] = [];
      const clock = () => new Date();
      const transport = {
        async send(payload: Parameters<typeof measurementBody>[0]) {
          analytics.push(measurementBody(payload, "808.110"));
          expect(JSON.stringify(payload)).not.toContain("@example.invalid");
          return "delivered" as const;
        },
      };
      for (
        let index = 0;
        index < 100 && (await dispatchSaleAnalytics(db, transport, clock));
        index++
      ) {
        /* drain */
      }
      const events = analytics.flatMap(({ events }) => events);
      expect(
        events.filter(({ params }) => "rv_channel" in params),
      ).not.toHaveLength(0);
      expect(
        events.filter(({ params }) => !("rv_channel" in params)),
      ).not.toHaveLength(0);
      expect(new Set(events.map(({ params }) => params.event_id)).size).toBe(
        events.length,
      );
    });
  },
);
