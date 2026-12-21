import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "kysely";
import type { Correction, SaleQuoteRequest } from "@reinventarse/contracts";
import { buildApp } from "../../app/build-app.js";
import { parseConfig } from "../../config.js";
import { createDatabase } from "../../database/connection.js";
import { requireLocalIntegrationDatabaseUrl } from "../../database/integration-url.js";
import { runMigrations } from "../../database/migrate.js";
import { EconomicService } from "../f04/application/economic-service.js";
import { AdminSessionService } from "../security/application/admin-session-service.js";

const url = requireLocalIntegrationDatabaseUrl(process.env.TEST_DATABASE_URL);
const origin = "http://127.0.0.1:43123";
const secret = "f07-dedicated-synthetic-admin-session";

describe.skipIf(new URL(url).pathname !== "/reinventarse_f07_test")(
  "F07 corrections through restricted PostgreSQL and HTTP",
  () => {
    const config = (database: string) =>
      parseConfig({
        NODE_ENV: "test",
        DATABASE_URL: database,
        DATABASE_SSL_MODE: "disable",
        LOG_LEVEL: "silent",
      });
    const owner = createDatabase(config(url));
    const runtimeUrl = new URL(url);
    runtimeUrl.username = "f02_app";
    runtimeUrl.password = "f06-synthetic-restricted";
    const runtime = createDatabase(config(runtimeUrl.toString()));
    const db = owner.database;
    const identity = {
      verifyGoogleIdToken: async () => {
        throw new Error("Synthetic sessions only.");
      },
      getUserByUid: async () => null,
      findGoogleUserByVerifiedEmail: async () => null,
    };
    const sessions = new AdminSessionService(db, identity, secret);
    type Session = Awaited<ReturnType<typeof staff>>;
    let app: Awaited<ReturnType<typeof buildApp>>;
    let socia: Session;
    let employee: Session;
    let testClient = 0;

    beforeEach(() => {
      testClient += 1;
    });

    async function staff(role: "socia" | "empleada") {
      const id = randomUUID();
      const email = id + "@synthetic.invalid";
      await db
        .insertInto("staff_accounts")
        .values({
          id,
          firebase_uid: id,
          email,
          email_normalized: email,
          display_name: role,
          role,
          capabilities:
            role === "socia"
              ? []
              : [
                  "sales.manage",
                  "supplierPayout.manage",
                  "supplierBalance.adjust",
                  "cash.read",
                  "supplierAccount.read",
                  "supplierAccount.statement",
                ],
          is_enabled: true,
        })
        .execute();
      return sessions.create(
        { uid: id, email, displayName: null, authTime: new Date() },
        new Date(),
      );
    }
    function request(
      path: string,
      body?: object,
      who = employee,
      key: string = randomUUID(),
    ) {
      return app.inject({
        url: "/api/v1" + path,
        remoteAddress: `127.0.0.${testClient}`,
        method: body ? "POST" : "GET",
        ...(body ? { payload: body } : {}),
        headers: {
          origin,
          cookie: "rv_session=" + who.token,
          "x-csrf-token": who.session.csrfToken,
          "idempotency-key": key,
        },
      });
    }
    async function json(path: string, body?: object, who = employee) {
      const reply = await request(path, body, who);
      expect(reply.statusCode, reply.body).toBe(200);
      return reply.json();
    }
    async function supplier(opening?: string) {
      const id = randomUUID();
      const name = "Proveedora de prueba " + id.slice(0, 8);
      await db
        .insertInto("suppliers")
        .values({
          id,
          name,
          name_normalized: name.toLowerCase(),
          donation_consent: "unknown",
        })
        .execute();
      if (opening)
        await new EconomicService(db).recordOpeningBalances(
          socia.session.actor,
          randomUUID(),
          {
            sourceKey: randomUUID(),
            entries: [
              { supplierId: id, amount: opening, sourceReference: "SINTETICO" },
            ],
          },
        );
      return id;
    }
    async function tariff(price: number) {
      const label = randomUUID();
      await db
        .insertInto("price_tariffs")
        .values({ label, label_normalized: label, price_cents: price })
        .execute();
      return label;
    }
    async function item(supplierId: string, price: number) {
      const label = await tariff(price);
      return db
        .insertInto("inventory_items")
        .values({
          id: randomUUID(),
          supplier_id: supplierId,
          tariff_label: label,
          product_name: "Prenda sintética",
          status: "available",
        })
        .returning(["id", "code"])
        .executeTakeFirstOrThrow();
    }
    async function sale(
      codes: string[],
      funding: SaleQuoteRequest["funding"] = { kind: "external" },
    ) {
      const quote = await json("/sales/quote", { codes, funding });
      return json("/sales", {
        codes,
        funding,
        revision: quote.revision,
        external: {
          amount: quote.external,
          method: quote.external === "0.00" ? null : "cash",
        },
      });
    }
    async function correct(input: Correction, who = employee) {
      const { revision } = await json("/corrections/preview", input, who);
      return json("/corrections", { input, revision }, who);
    }
    async function withdraw(supplierId: string, amount: string) {
      const prepared = await json(
        "/supplier-accounts/" + supplierId + "/withdrawals",
        { amount, method: "cash" },
      );
      await json("/withdrawals/" + prepared.id + "/resolution", {
        decision: "delivered",
      });
      return prepared.id as string;
    }
    const cash = () => json("/cash");
    const account = (id: string) =>
      json("/supplier-accounts/" + id + "/balance");

    beforeAll(async () => {
      await runMigrations(owner);
      await sql`TRUNCATE digital_order_lines, digital_orders, withdrawal_events, economic_line_reversals, economic_corrections, economic_cash_movements,
      economic_financing_cells, credit_applications, withdrawal_intents, economic_line_complements, economic_sale_funding,
      credit_origins, economic_sale_lines, economic_sales, opening_balance_entries, opening_balance_batches, opening_fund`.execute(
        db,
      );
      await owner.pool.query(
        "GRANT SELECT, INSERT, UPDATE ON admin_sessions, staff_accounts TO f02_app; GRANT SELECT, UPDATE ON system_write_coordinator TO f02_app",
      );
      socia = await staff("socia");
      employee = await staff("empleada");
      await db
        .insertInto("opening_fund")
        .values({
          singleton_id: 1,
          cash: "20000.00",
          transfer: "5000.00",
          recorded_at: new Date(),
          actor_staff_id: socia.session.actor.id,
        })
        .execute();
      app = await buildApp({
        config: { logLevel: "silent" },
        loggerEnabled: false,
        checkDatabase: async () => {},
        security: {
          database: runtime.database,
          identity,
          appOrigin: origin,
          csrfSecret: secret,
          production: false,
          firebaseWebApiKey: "synthetic-key",
          firebaseWebAppId: "1:123456789:web:abcdef0123456789abcdef",
        },
        f03: { database: runtime.database, appOrigin: origin, mediaStore: null },
        sales: { database: runtime.database, appOrigin: origin },
        cashOperations: { database: runtime.database, appOrigin: origin },
      });
    });
    afterAll(async () => {
      await app?.close();
      await runtime.close();
      await owner.close();
    });

    it("CP-333: neutralizes a fictitious sale once and recovers its reference", async () => {
      const vendor = await supplier();
      const garment = await item(vendor, 1000000);
      const before = await cash();
      const sold = await sale([garment.code]);
      const input = {
        kind: "void",
        saleId: sold.id,
        reason: "Registro sintético ficticio",
      } as const;
      const { revision } = await json("/corrections/preview", input);
      const key = randomUUID();
      const first = await request(
        "/corrections",
        { input, revision },
        employee,
        key,
      );
      expect(first.statusCode, first.body).toBe(200);
      expect(
        (
          await request("/corrections", { input, revision }, employee, key)
        ).json(),
      ).toEqual(first.json());
      expect(
        (
          await request(
            "/corrections/attempt?kind=void",
            undefined,
            employee,
            key,
          )
        ).json(),
      ).toEqual(first.json());
      expect((await cash()).total).toBe(before.total);
      expect((await account(vendor)).balance).toBe("0.00");
      expect((await json("/sales/" + sold.id)).lines[0].active).toBe(false);
      expect(await json(`/sales/summary?q=${sold.id}&status=inactive`)).toEqual({
        sales: 1, garments: 0, amount: "0.00",
        cash: 0, transfer: 0, balance: 0, mixed: 0,
      });
      expect(await json(`/cash/summary?q=${sold.id}`)).toMatchObject({
        movements: 0, difference: "0.00",
      });
      expect(await json(`/supplier-accounts/${vendor}/movements/summary?q=${sold.id}`))
        .toMatchObject({ movements: 0, credited: "0.00" });
      expect(await json(`/supplier-accounts/statement/summary?supplierId=${vendor}&q=${sold.id}`))
        .toMatchObject({ suppliersWithoutBalance: 1, active: 0, reversed: 1, outstanding: "0.00" });
      const event = await db.selectFrom("outbox_messages")
        .select(["message_type", "payload", "status"])
        .where("id", "=", first.json().id).executeTakeFirstOrThrow();
      expect(event).toMatchObject({
        message_type: "analytics.sale-revised.v1",
        status: "pending",
        payload: {
          revisionId: first.json().id, transactionId: sold.id,
          parts: [{ kind: "void", quantity: -1, value: "-10000.00" }],
        },
      });
      expect(Object.keys(event.payload)).toEqual(expect.arrayContaining(["revisionId", "transactionId", "parts", "occurredAt", "currency"]));
      expect(Object.keys(event.payload)).toHaveLength(5);
      expect(
        (
          await db
            .selectFrom("inventory_items")
            .select("status")
            .where("id", "=", garment.id)
            .executeTakeFirst()
        )?.status,
      ).toBe("available");
    });

    it("CP-415: rectifies one line without touching the rest of the original sale", async () => {
      const a = await supplier(),
        b = await supplier();
      const first = await item(a, 2000000),
        second = await item(b, 400000);
      const sold = await sale([first.code, second.code]);
      const correction = await correct({
        kind: "price",
        lineId: sold.lines[0].id,
        tariffLabel: await tariff(1800000),
        reason: "Precio real de prueba",
      });
      expect(await db.selectFrom("outbox_messages").select("payload").where("id", "=", correction.id).executeTakeFirst())
        .toMatchObject({ payload: { parts: [{ kind: "price", quantity: 0, value: "-2000.00" }] } });
      const updated = await json("/sales/" + sold.id);
      expect(updated).toMatchObject({
        total: "22000.00",
        external: "22000.00",
        lines: [{ price: "18000.00", credited: "9000.00" }, sold.lines[1]],
      });
      expect(await json(`/sales/summary?q=${sold.id}&event=price`)).toMatchObject({
        sales: 1, garments: 2, amount: "22000.00", cash: 1,
      });
      expect(await json(`/cash/summary?q=${sold.id}`)).toMatchObject({
        movements: 1, difference: "22000.00",
      });
      expect((await account(a)).balance).toBe("9000.00");
      expect((await account(b)).balance).toBe("2000.00");
    });

    it("rectifies by tariff with the recorded promotion and rejects arbitrary or stale prices", async () => {
      const vendor = await supplier();
      const garment = await item(vendor, 2000000);
      const campaignId = randomUUID();
      const now = new Date();
      await db.insertInto("price_campaigns").values({
        id: campaignId, name: "Promoción sintética", scope: "all", category_id: null, segment_id: null,
        percent_basis_points: 1000, starts_on: "2020-01-01", ends_on: "2035-01-01",
        is_active: true, created_at: now, updated_at: now,
      }).execute();
      const sold = await sale([garment.code]);
      expect(sold.lines[0]).toMatchObject({ price: "18000.00", discountBps: 1000 });
      await db.updateTable("price_campaigns").set({ is_active: false }).where("id", "=", campaignId).execute();
      const input = {
        kind: "price", lineId: sold.lines[0].id, tariffLabel: await tariff(2400000),
        reason: "Tarifa correcta comprobada",
      } as const;
      expect((await request("/pricing/tariffs")).statusCode).toBe(200);
      expect((await request("/corrections/preview", { ...input, amount: "0.01" })).statusCode).toBe(400);
      expect((await request("/corrections/preview", { ...input, tariffLabel: "Tarifa inexistente" })).statusCode).toBe(422);
      const preview = await json("/corrections/preview", input);
      expect(preview.rows).toContainEqual({ label: "Precio de la prenda", before: "18000.00", after: "21600.00", monetary: true });
      await db.updateTable("price_tariffs").set({ price_cents: 2500000, version: 2 }).where("label", "=", input.tariffLabel).execute();
      expect((await request("/corrections", { input, revision: preview.revision })).statusCode).toBe(409);
      expect((await json("/sales/" + sold.id)).total).toBe("18000.00");
      await correct(input);
      expect(await json("/sales/" + sold.id)).toMatchObject({
        total: "22500.00", external: "22500.00",
        lines: [{ base: "25000.00", price: "22500.00", discountBps: 1000, credited: "11250.00" }],
      });
      expect(await account(vendor)).toMatchObject({ balance: "11250.00" });
      expect(await json(`/cash/summary?q=${sold.id}`)).toMatchObject({ difference: "22500.00" });
      expect(await db.selectFrom("price_tariffs").select("price_cents").where("label", "=", input.tariffLabel).executeTakeFirst())
        .toEqual({ price_cents: 2500000 });
    });

    it("lists combined sale events and shows the original sale and actual additional payment from an exchange", async () => {
      const a = await supplier();
      const b = await supplier();
      const first = await item(a, 400000);
      const returned = await item(a, 300000);
      const replacement = await item(b, 200000);
      const original = await sale([first.code, returned.code]);
      await correct({
        kind: "price",
        lineId: original.lines[0].id,
        tariffLabel: await tariff(350000),
        reason: "Precio realmente pagado.",
      });
      const exchanged = await correct({
        kind: "exchange",
        lineId: original.lines[1].id,
        code: replacement.code,
        inspected: true,
        reason: "Intercambio de prendas de distintas proveedoras.",
      });
      expect(await json("/sales/" + original.id)).toMatchObject({
        events: expect.arrayContaining(["price", "exchange"]),
        total: "3500.00",
        lines: [
          { active: true },
          { active: false, historicalCredit: "1500.00", business: "1500.00" },
        ],
      });
      expect(await json("/sales/" + exchanged.replacementSaleId)).toMatchObject(
        {
          external: "2000.00",
          events: ["replacement"],
          exchangeOrigin: {
            saleId: original.id,
            code: returned.code,
            newCash: "0.00",
          },
        },
      );
      const filtered = await json(
        `/sales?q=${original.id.slice(0, 8)}&event=exchange&status=active&from=2000-01-01&to=2099-12-31&minimumAmount=3500.00&maximumAmount=3500.00&method=cash`,
      );
      expect(filtered.items.map(({ id }: { id: string }) => id)).toEqual([
        original.id,
      ]);
      expect(filtered.total).toBe(1);
      const firstPage = await json("/sales?q=Prenda+sint%C3%A9tica&pageSize=1");
      expect(firstPage.items).toHaveLength(1);
      expect(firstPage.next).toBe(firstPage.items[0].id);
      expect(firstPage.total).toBeGreaterThan(1);
      const nextPage = await json(
        `/sales?q=Prenda+sint%C3%A9tica&pageSize=1&after=${firstPage.next}`,
      );
      expect(nextPage.items).toHaveLength(1);
      expect(nextPage.items[0].id).not.toBe(firstPage.items[0].id);
      expect(nextPage.total).toBe(firstPage.total);
      expect(
        (await json("/sales?q=Prenda+sint%C3%A9tica&event=replacement")).items,
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: exchanged.replacementSaleId }),
        ]),
      );
      expect(
        (await request("/sales?from=2099-01-01&to=2000-12-31")).statusCode,
      ).toBe(400);
    });

    it("CP-401: neutralizes a historical duplicate without undoing the identified real sale", async () => {
      const vendor = await supplier();
      const garment = await item(vendor, 1000000);
      const sold = await sale([garment.code]);
      const before = await cash();
      const duplicate = randomUUID();
      const duplicateLine = randomUUID();
      const originalSale = await db
        .selectFrom("economic_sales")
        .select([
          "actor_staff_id",
          "registered_at",
          "conditions_version",
          "buyer_supplier_id",
          "actor_name",
          "buyer_name",
        ])
        .where("id", "=", sold.id)
        .executeTakeFirstOrThrow();
      await db
        .insertInto("economic_sales")
        .values({ ...originalSale, id: duplicate })
        .execute();
      const line = await db
        .selectFrom("economic_sale_lines")
        .select([
          "ordinal",
          "item_id",
          "supplier_id",
          "base_price",
          "discount_bps",
          "campaign_id",
          "final_price",
        ])
        .where("sale_id", "=", sold.id)
        .executeTakeFirstOrThrow();
      await db
        .insertInto("economic_sale_lines")
        .values({
          ...line,
          id: duplicateLine,
          sale_id: duplicate,
          active: false,
        })
        .execute();
      const original = await db
        .selectFrom("credit_origins")
        .select([
          "supplier_id",
          "factor_numerator",
          "factor_denominator",
          "initial_amount",
          "remaining_amount",
          "benefit_budget",
          "withdrawal_at",
        ])
        .where("sale_line_id", "=", sold.lines[0].id)
        .executeTakeFirstOrThrow();
      await db
        .insertInto("credit_origins")
        .values({
          ...original,
          id: randomUUID(),
          sale_line_id: duplicateLine,
          opening_entry_id: null,
        })
        .execute();
      await db
        .insertInto("economic_sale_funding")
        .values({
          sale_id: duplicate,
          algorithm: "f00-budget-v2",
          external_amount: "10000.00",
          external_method: "cash",
        })
        .execute();
      await db
        .insertInto("economic_line_complements")
        .values({
          line_id: duplicateLine,
          sale_id: duplicate,
          amount: "10000.00",
        })
        .execute();
      await db
        .insertInto("economic_cash_movements")
        .values({
          id: randomUUID(),
          sale_id: duplicate,
          withdrawal_id: null,
          amount: "10000.00",
          method: "cash",
          actor_staff_id: socia.session.actor.id,
          recorded_at: new Date(),
        })
        .execute();
      await correct({
        kind: "void",
        saleId: duplicate,
        duplicateOf: sold.id,
        reason: "Duplicado importado para verificación",
      });
      expect((await cash()).total).toBe(before.total);
      expect((await account(vendor)).balance).toBe("5000.00");
      expect(await json("/sales/" + sold.id)).toEqual(sold);
      expect(
        (
          await db
            .selectFrom("inventory_items")
            .select("status")
            .where("id", "=", garment.id)
            .executeTakeFirst()
        )?.status,
      ).toBe("sold");
    });

    it("CP-417: reapplies an exact multi-origin matrix without duplicating cash", async () => {
      const buyer = await supplier("2000.04"),
        vendor = await supplier(),
        replacement = await supplier();
      const origin = await item(buyer, 1000000),
        original = await item(vendor, 800004),
        changed = await item(replacement, 800004);
      await sale([origin.code]);
      const sold = await sale([original.code], {
        kind: "balance",
        supplierId: buyer,
        amount: "5000.04",
      });
      expect(sold).toMatchObject({
        debit: "5000.04",
        benefit: "600.00",
        external: "2400.00",
      });
      const before = await cash();
      const result = await correct({
        kind: "exchange",
        lineId: sold.lines[0].id,
        code: changed.code,
        inspected: true,
        reason: "Cambio voluntario sintético",
      });
      const after = await json("/sales/" + result.replacementSaleId);
      expect(after.lines[0]).toMatchObject({
        price: "8000.04",
        credited: "4000.02",
        applications: sold.lines[0].applications,
      });
      expect((await account(buyer)).balance).toBe("2000.00");
      expect((await account(vendor)).balance).toBe("0.00");
      expect((await cash()).total).toBe(before.total);
    });

    it("CP-418: preserves every cent and benefit in an exact equal-price exchange", async () => {
      const buyer = await supplier("3.33");
      const vendor = await supplier();
      const replacement = await supplier();
      const first = await item(buyer, 534);
      const original = await item(vendor, 600);
      const changed = await item(replacement, 600);
      await sale([first.code]);
      const sold = await sale([original.code], {
        kind: "balance",
        supplierId: buyer,
        amount: "5.00",
      });
      expect(sold).toMatchObject({
        debit: "5.00",
        benefit: "0.33",
        external: "0.67",
      });
      const before = await cash();
      const change = await correct({
        kind: "exchange",
        lineId: sold.lines[0].id,
        code: changed.code,
        inspected: true,
        reason: "Restitución exacta de prueba",
      });
      const after = await json("/sales/" + change.replacementSaleId);
      expect(after.lines[0]).toMatchObject({
        applications: sold.lines[0].applications,
        credited: "3.00",
      });
      expect((await account(buyer)).balance).toBe("1.00");
      expect((await account(vendor)).balance).toBe("0.00");
      expect((await cash()).total).toBe(before.total);
    });

    it("CP-416: exchanges only one line and preserves another line with a later withdrawal", async () => {
      const a = await supplier(),
        b = await supplier(),
        c = await supplier();
      const first = await item(a, 1000000),
        second = await item(b, 400000),
        replacement = await item(c, 1200000);
      const sold = await sale([first.code, second.code]);
      await db
        .updateTable("credit_origins")
        .set({ withdrawal_at: new Date(Date.now() - 1000) })
        .where("sale_line_id", "=", sold.lines[1].id)
        .execute();
      const withdrawalId = await withdraw(b, "500.00");
      const before = await cash();
      await correct({
        kind: "exchange",
        lineId: sold.lines[0].id,
        code: replacement.code,
        inspected: true,
        method: "cash",
        reason: "Una línea de venta múltiple",
      });
      expect((await json("/sales/" + sold.id)).lines[1]).toEqual(sold.lines[1]);
      expect((await account(a)).balance).toBe("0.00");
      expect((await account(b)).balance).toBe("1500.00");
      expect((await account(c)).balance).toBe("6000.00");
      expect((await json("/withdrawals/" + withdrawalId)).amount).toBe(
        "500.00",
      );
      expect(Number((await cash()).total) - Number(before.total)).toBe(2000);
    });

    it("CP-404/405: preserves compatible withdrawals and prevents new referrals for blocked corrections", async () => {
      const valid = await supplier();
      const invalid = await supplier();
      for (const [vendor, payout] of [
        [valid, "500.00"],
        [invalid, "9500.00"],
      ]) {
        const garment = await item(vendor!, 2000000);
        const sold = await sale([garment.code]);
        await db
          .updateTable("credit_origins")
          .set({ withdrawal_at: new Date(Date.now() - 1000) })
          .where("sale_line_id", "=", sold.lines[0].id)
          .execute();
        await withdraw(vendor!, payout!);
        const input = {
          kind: "price",
          lineId: sold.lines[0].id,
          tariffLabel: await tariff(1800000),
          reason: "Importe comprobado",
        } as const;
        const before = await cash();
        if (vendor === valid) {
          await correct(input);
          expect((await account(valid)).balance).toBe("8500.00");
          expect(Number(before.total) - Number((await cash()).total)).toBe(
            2000,
          );
        } else {
          expect(
            (await request("/corrections/preview", input)).statusCode,
          ).toBe(409);
          const key = randomUUID();
          const first = await request(
            "/corrections/review",
            input,
            employee,
            key,
          );
          expect(first.statusCode, first.body).toBe(409);
          expect(first.json().error.code).toBe("CORRECTION_REVIEW_DISABLED");
          expect(
            (await request("/corrections/review", input, employee, key)).json(),
          ).toEqual(first.json());
          expect((await account(invalid)).balance).toBe("500.00");
          expect((await cash()).total).toBe(before.total);
          const history = await json(
            "/corrections/history?kind=void&id=" + sold.id,
          );
          expect(history.items).toEqual([]);
          expect(
            await json(
              `/supplier-accounts/statement?supplierId=${invalid}&correction=pending`,
            ),
          ).toMatchObject({ origins: [] });
        }
      }
    });

    it("CP-361/407: keeps one cash outflow while rectifying a withdrawal and the linked opening debt", async () => {
      const a = await supplier("10000.00"),
        b = await supplier("10000.00");
      const id = await withdraw(a, "3000.00");
      const before = await cash();
      await correct({
        kind: "withdrawal",
        withdrawalId: id,
        supplierId: b,
        amount: "3000.00",
        method: "cash",
        reason: "Se transcribió otra cuenta",
      });
      expect((await account(a)).balance).toBe("10000.00");
      expect((await account(b)).balance).toBe("7000.00");
      expect((await cash()).total).toBe(before.total);
      const count = await db
        .selectFrom("economic_cash_movements")
        .select(({ fn }) => fn.countAll<number>().as("count"))
        .where("withdrawal_id", "=", id)
        .executeTakeFirstOrThrow();
      expect(Number(count.count)).toBe(1);
      const balance = await account(b);
      await correct({
        kind: "opening",
        originId: balance.origins[0].id,
        amount: "8500.00",
        source: "SINTETICO",
        reason: "Cotejo de fuente",
      });
      expect((await account(b)).balance).toBe("5500.00");
      expect((await cash()).total).toBe(before.total);
      expect(
        (await json("/supplier-accounts/" + b + "/statement")).reconciled,
      ).toBe(true);
      expect(
        await json(
          `/supplier-accounts/statement?supplierId=${b}&origin=opening&correction=applied`,
        ),
      ).toMatchObject({
        reconciled: true,
        origins: [
          {
            id: balance.origins[0].id,
            appliedCorrections: 1,
            pendingCorrections: 0,
            applications: [{ withdrawalId: id, debit: "3000.00" }],
          },
        ],
      });
    });

    it("F07-409: reads the current withdrawal from both accounts after reallocating it without duplicating cash", async () => {
      const a = await supplier("5000.00");
      const b = await supplier("2500.00");
      const c = await supplier("1500.00");
      const garment = await item(c, 300000);
      await sale([garment.code], {
        kind: "balance",
        supplierId: a,
        amount: "2000.00",
      });
      expect((await account(a)).balance).toBe("3000.00");
      const id = await withdraw(a, "1000.00");
      const beforeCash = await cash();
      expect((await account(a)).balance).toBe("2000.00");
      const correction = await correct({
        kind: "withdrawal",
        withdrawalId: id,
        supplierId: b,
        amount: "1000.00",
        method: "cash",
        reason: "Se entregó a B y el registro se hizo en A.",
      });

      expect((await account(a)).balance).toBe("3000.00");
      expect((await account(b)).balance).toBe("1500.00");
      expect((await cash()).total).toBe(beforeCash.total);
      const originB = await db
        .selectFrom("credit_origins")
        .select("id")
        .where("supplier_id", "=", b)
        .executeTakeFirstOrThrow();
      for (const supplierId of [a, b]) {
        const history = await json(
          `/supplier-accounts/${supplierId}/withdrawals`,
        );
        expect(history.items).toContainEqual(
          expect.objectContaining({ id, supplierId: b }),
        );
        expect(await json(`/withdrawals/${id}`)).toMatchObject({
          supplierId: b,
          amount: "1000.00",
          method: "cash",
          status: "confirmed",
          applications: [{ originId: originB.id, amount: "1000.00" }],
          resolution: { actorName: "empleada" },
        });
        const statement = await json(
          `/supplier-accounts/${supplierId}/statement`,
        );
        expect(statement).toMatchObject({
          reconciled: true,
          origins: [{ withdrawn: supplierId === b ? "1000.00" : "0.00" }],
        });
        const movements = await json(
          `/supplier-accounts/${supplierId}/movements?q=${id.slice(0, 8)}`,
        );
        expect(movements.items).toHaveLength(supplierId === b ? 1 : 0);
        if (supplierId === b)
          expect(movements.items[0]).toMatchObject({
            withdrawalId: id,
            resultingBalance: "1500.00",
          });
      }
      const audit = await json(`/corrections/history?kind=withdrawal&id=${id}`);
      expect(audit.items).toMatchObject([
        { id: correction.id, actor: "empleada", kind: "withdrawal" },
      ]);
      const matches = await json(
        `/supplier-accounts/movements?q=${correction.id.slice(0, 8)}&kind=withdrawal&correction=applied&amountOperator=eq&amount=1000.00`,
      );
      expect(matches.items).toMatchObject([
        {
          supplierId: b,
          withdrawalId: id,
          corrected: true,
          amount: "-1000.00",
        },
      ]);
      expect(
        await json(`/supplier-accounts/${b}/credits/${originB.id}`),
      ).toMatchObject({
        id: originB.id,
        eligible: true,
        initial: "2500.00",
        withdrawn: "1000.00",
        remaining: "1500.00",
        reconciled: true,
      });
      const rows = await db
        .selectFrom("credit_applications")
        .select(["active", "debit"])
        .where("withdrawal_id", "=", id)
        .orderBy("active")
        .execute();
      expect(rows).toEqual([
        { active: false, debit: "1000.00" },
        { active: true, debit: "1000.00" },
      ]);
      expect(
        (
          await db
            .selectFrom("economic_cash_movements")
            .select("id")
            .where("withdrawal_id", "=", id)
            .execute()
        ).length,
      ).toBe(1);
    });

    it("F07-409: blocks a real discrepancy in the current application or cash backing", async () => {
      const supplierId = await supplier("5000.00");
      const otherSupplier = await supplier("2500.00");
      const id = await withdraw(supplierId, "1000.00");
      const applied = await db
        .selectFrom("credit_applications")
        .select(["id", "origin_id"])
        .where("withdrawal_id", "=", id)
        .executeTakeFirstOrThrow();
      const wrongOrigin = await db
        .selectFrom("credit_origins")
        .select("id")
        .where("supplier_id", "=", otherSupplier)
        .executeTakeFirstOrThrow();
      const assertBlocked = async () => {
        const denied = await request(`/withdrawals/${id}`);
        expect(denied.statusCode).toBe(409);
        expect(denied.json()).toMatchObject({
          error: { code: "WITHDRAWAL_REVIEW_REQUIRED" },
        });
      };
      await db
        .updateTable("credit_applications")
        .set({ origin_id: wrongOrigin.id })
        .where("id", "=", applied.id)
        .execute();
      await assertBlocked();
      await db
        .updateTable("credit_applications")
        .set({ origin_id: applied.origin_id, active: false })
        .where("id", "=", applied.id)
        .execute();
      await assertBlocked();
      await db
        .updateTable("credit_applications")
        .set({ active: true })
        .where("id", "=", applied.id)
        .execute();
      await db
        .updateTable("economic_cash_movements")
        .set({ active: false })
        .where("withdrawal_id", "=", id)
        .execute();
      await assertBlocked();
      await db
        .updateTable("economic_cash_movements")
        .set({ active: true, method: "transfer" })
        .where("withdrawal_id", "=", id)
        .execute();
      await assertBlocked();
      await db
        .updateTable("economic_cash_movements")
        .set({ method: "cash", amount: "999.99" })
        .where("withdrawal_id", "=", id)
        .execute();
      await assertBlocked();
      await db
        .updateTable("economic_cash_movements")
        .set({ amount: "1000.00" })
        .where("withdrawal_id", "=", id)
        .execute();
      expect(await json(`/withdrawals/${id}`)).toMatchObject({
        amount: "1000.00",
        supplierId,
      });
    });

    it("CP-209/212: permits documentary expense correction only to Socia", async () => {
      const movement = await json(
        "/cash/operations",
        {
          kind: "expense",
          amount: "800.00",
          method: "cash",
          concept: "Gasto sintético",
        },
        socia,
      );
      const input = {
        kind: "cash",
        movementId: movement.id ?? movement.operation.id,
        amount: "500.00",
        method: "cash",
        reason: "Importe real del gasto",
      } as const;
      expect((await request("/corrections/preview", input)).statusCode).toBe(
        403,
      );
      const before = await cash();
      await correct(input, socia);
      const after = await cash();
      expect(Number(after.cash) - Number(before.cash)).toBe(300);
    });

    it("CA-033-14/15: validates original FIFO and preserves compatible later purchases", async () => {
      const buyer = await supplier("10000.00");
      const vendor = await supplier();
      const id = await withdraw(buyer, "5000.00");
      const garment = await item(vendor, 100000);
      const later = await sale([garment.code], {
        kind: "price",
        supplierId: buyer,
      });
      const before = await cash();
      await correct({
        kind: "withdrawal",
        withdrawalId: id,
        supplierId: buyer,
        amount: "3000.00",
        method: "cash",
        reason: "El importe real fue menor",
      });
      expect((await account(buyer)).balance).toBe("6000.00");
      expect((await account(vendor)).balance).toBe("500.00");
      expect((await json("/sales/" + later.id)).lines).toEqual(later.lines);
      expect(Number((await cash()).total) - Number(before.total)).toBe(2000);
      const incorrect = await supplier("10000.00");
      const target = await supplier("10000.00");
      const another = await withdraw(incorrect, "3000.00");
      const next = await item(vendor, 800000);
      const used = await sale([next.code], {
        kind: "price",
        supplierId: target,
      });
      const intact = await cash();
      const response = await request("/corrections/preview", {
        kind: "withdrawal",
        withdrawalId: another,
        supplierId: target,
        amount: "3000.00",
        method: "cash",
        reason: "Rectificación incompatible",
      });
      expect(response.statusCode, response.body).toBe(409);
      expect((await account(target)).balance).toBe("2000.00");
      expect((await json("/sales/" + used.id)).lines).toEqual(used.lines);
      expect((await cash()).total).toBe(intact.total);
    });
  },
);
