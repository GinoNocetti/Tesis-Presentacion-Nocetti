import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import type {
  AccountBalance,
  ConfirmSaleRequest,
  AccountStatement,
  AccountStatementList,
  EconomicSupplierList,
  OriginApplications,
  SaleDetail,
  SaleQuote,
  SaleQuoteRequest,
} from "@reinventarse/contracts";
import { buildApp } from "../../app/build-app.js";
import { parseConfig } from "../../config.js";
import {
  createDatabase,
  withCoordinatedTransaction,
} from "../../database/connection.js";
import { requireLocalIntegrationDatabaseUrl } from "../../database/integration-url.js";
import { runMigrations } from "../../database/migrate.js";
import { recoverExpiredOutboxLeases } from "../../database/outbox/recovery.js";
import { EconomicService } from "../f04/application/economic-service.js";
import { SupplierService } from "../f03/application/supplier-service.js";
import { InventoryService } from "../f03/application/inventory-service.js";
import { DevelopmentMemoryMediaStore } from "../f03/infrastructure/development-memory-media-store.js";
import { setPublication } from "../f10/publication.js";
import { summarizeStatement } from "./application/account-queries.js";
import { AdminSessionService } from "../security/application/admin-session-service.js";
import type { FirebaseIdentityProvider } from "../security/application/identity-provider.js";
import {
  dispatchSaleAnalytics,
  saleConfirmedEvent,
} from "./application/analytics-outbox.js";

const url = requireLocalIntegrationDatabaseUrl(process.env.TEST_DATABASE_URL);
const dedicated = new URL(url).pathname === "/reinventarse_f05_test";

describe.skipIf(!dedicated)("F05 isolated PostgreSQL and HTTP", () => {
  const config = parseConfig({
    NODE_ENV: "test",
    DATABASE_URL: url,
    DATABASE_POOL_MAX: "10",
    DATABASE_SSL_MODE: "disable",
    LOG_LEVEL: "silent",
  });
  const runtime = createDatabase(config);
  const database = runtime.database;
  const origin = "http://127.0.0.1:5173";
  const csrfSecret = "f05-synthetic-session-secret-contained-in-test-only";
  const identity: FirebaseIdentityProvider = {
    verifyGoogleIdToken: async () => {
      throw new Error("Synthetic sessions only");
    },
    getUserByUid: async () => null,
    findGoogleUserByVerifiedEmail: async () => null,
  };
  const sessions = new AdminSessionService(database, identity, csrfSecret);
  const media = new DevelopmentMemoryMediaStore();
  let app: Awaited<ReturnType<typeof buildApp>>;
  type Session = Awaited<ReturnType<typeof staff>>;
  let socia: Session;
  let cashier: Session;
  let reader: Session;
  let lostKey: string | undefined;
  let listenAddress: string;
  let clientNumber = 1;

  async function staff(role: "socia" | "empleada", capabilities: string[]) {
    const id = randomUUID();
    const email = `${id}@synthetic.invalid`;
    await database
      .insertInto("staff_accounts")
      .values({
        id,
        email,
        email_normalized: email,
        firebase_uid: id,
        is_enabled: true,
        role,
        capabilities,
        display_name:
          role === "socia" ? "Socia de prueba" : "Empleada de prueba",
      })
      .execute();
    return sessions.create(
      { uid: id, email, displayName: null, authTime: new Date() },
      new Date(),
    );
  }

  function headers(who: Session = cashier, key = randomUUID() as string) {
    return {
      cookie: `rv_session=${who.token}`,
      origin,
      "x-csrf-token": who.session.csrfToken,
      "idempotency-key": key,
    };
  }

  async function supplier(name: string) {
    const id = randomUUID();
    await database
      .insertInto("suppliers")
      .values({
        id,
        name,
        name_normalized: name.toLowerCase(),
        donation_consent: "unknown",
        email: null,
        phone: null,
      })
      .execute();
    await database
      .insertInto("supplier_history")
      .values({
        id: randomUUID(),
        supplier_id: id,
        actor_staff_id: socia.session.actor.id,
        action: "created",
        before_state: null,
        after_state: { name },
      })
      .execute();
    return id;
  }
  async function garment(supplierId: string, price: number) {
    const label = randomUUID();
    await database
      .insertInto("price_tariffs")
      .values({ label, label_normalized: label, price_cents: price })
      .execute();
    return database
      .insertInto("inventory_items")
      .values({
        id: randomUUID(),
        supplier_id: supplierId,
        tariff_label: label,
        product_name: "Prenda de prueba",
        category_id: null,
        subcategory_id: null,
        segment_id: null,
        color: null,
        size: null,
        brand: null,
        received_on: null,
        status: "available",
      })
      .returning(["id", "code", "tariff_label"])
      .executeTakeFirstOrThrow();
  }

  async function quote(
    input: SaleQuoteRequest,
    who = cashier,
  ): Promise<SaleQuote> {
    const response = await app.inject({
      url: "/api/v1/sales/quote",
      remoteAddress: `127.0.0.${clientNumber}`,
      method: "POST",
      headers: headers(who),
      payload: input,
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  }
  async function prepare(
    codes: string[],
    funding: SaleQuoteRequest["funding"] = { kind: "external" },
    who = cashier,
  ): Promise<ConfirmSaleRequest> {
    const result = await quote({ codes, funding }, who);
    return {
      codes,
      funding,
      revision: result.revision,
      external: {
        amount: result.external,
        method: result.external === "0.00" ? null : "cash",
      },
    };
  }
  function confirm(
    payload: ConfirmSaleRequest,
    who = cashier,
    key = randomUUID() as string,
  ) {
    return app.inject({
      url: "/api/v1/sales",
      remoteAddress: `127.0.0.${clientNumber}`,
      method: "POST",
      headers: headers(who, key),
      payload,
    });
  }
  async function sell(codes: string[], funding?: SaleQuoteRequest["funding"]) {
    const result = await confirm(await prepare(codes, funding));
    expect(result.statusCode, result.body).toBe(200);
    return result.json<SaleDetail>();
  }
  async function read(path: string, who = socia) {
    const result = await app.inject({
      url: `/api/v1/${path}`,
      remoteAddress: `127.0.0.${clientNumber}`,
      headers: headers(who),
    });
    expect(result.statusCode, result.body).toBe(200);
    return result.json();
  }
  async function countEffects() {
    const {
      rows: [counts],
    } = await sql`
      SELECT (SELECT count(*)::int FROM economic_sales) AS sales,
        (SELECT count(*)::int FROM inventory_items WHERE status='sold') AS sold,
        (SELECT count(*)::int FROM credit_origins) AS origins,
        (SELECT count(*)::int FROM credit_applications) AS applications,
        (SELECT count(*)::int FROM economic_cash_movements) AS cash,
        (SELECT count(*)::int FROM outbox_messages WHERE message_type='analytics.sale-confirmed.v1') AS events,
        (SELECT count(*)::int FROM idempotency_records WHERE scope LIKE 'f05:sale:%') AS operations`.execute(
      database,
    );
    return counts;
  }
  async function waitForCoordinator() {
    for (let attempt = 0; attempt < 80; attempt++) {
      const {
        rows: [state],
      } = await runtime.pool.query<{ waiting: boolean }>(
        "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%system_write_coordinator%') AS waiting",
      );
      if (state?.waiting) return;
      await delay(20);
    }
    throw new Error("No se observó espera por el coordinador.");
  }

  beforeAll(async () => {
    await runMigrations(runtime);
    app = await buildApp({
      config,
      loggerEnabled: false,
      checkDatabase: async () => {},
      security: {
        database,
        identity,
        appOrigin: origin,
        csrfSecret,
        production: false,
        firebaseWebApiKey: "synthetic-test-key",
        firebaseWebAppId: "1:123456789:web:abcdef0123456789abcdef",
      },
      sales: { database, appOrigin: origin },
      f03: { database, appOrigin: origin, mediaStore: media },
    });
    app.addHook("onSend", (request, reply, payload, done) => {
      if (
        lostKey &&
        request.headers["idempotency-key"] === lostKey &&
        request.method === "POST" &&
        request.url === "/api/v1/sales" &&
        reply.statusCode === 200
      ) {
        lostKey = undefined;
        reply.raw.destroy();
      }
      done(null, payload);
    });
    listenAddress = await app.listen({ host: "127.0.0.1", port: 0 });
    socia = await staff("socia", []);
    cashier = await staff("empleada", ["sales.manage"]);
    reader = await staff("empleada", ["supplierAccount.read", "cash.read"]);
  });
  beforeEach(async () => {
    clientNumber++;
    await sql`TRUNCATE digital_order_requests, digital_order_lines, digital_orders, withdrawal_events, economic_line_reversals, economic_corrections, economic_cash_movements, economic_financing_cells,
      credit_applications, withdrawal_intents, economic_line_complements, economic_sale_funding, credit_origins,
      economic_sale_lines, economic_sales, opening_balance_entries, opening_balance_batches, opening_fund`.execute(
      database,
    );
    await database
      .deleteFrom("inventory_item_history")
      .where("action", "=", "sold")
      .execute();
    await database
      .updateTable("inventory_items")
      .set({ status: "available" })
      .where("status", "=", "sold")
      .execute();
    await database
      .deleteFrom("outbox_messages")
      .where("message_type", "=", "analytics.sale-confirmed.v1")
      .execute();
    await database
      .deleteFrom("idempotency_records")
      .where("scope", "like", "f05:sale:%")
      .execute();
    await database
      .deleteFrom("economic_conditions")
      .where("version", ">", 1)
      .execute();
    await database
      .updateTable("staff_accounts")
      .set({ capabilities: ["sales.manage"] })
      .where("id", "=", cashier.session.actor.id)
      .execute();
  });
  afterAll(async () => {
    await app?.close();
    await runtime.close();
  });

  it("summarizes filtered sales by their exclusive funding modes across pages", async () => {
    const buyer = await supplier("Compradora sintética");
    const seller = await supplier("Titular sintética");
    const seed = await garment(buyer, 1000000);
    const cashSale = await sell([seed.code]);
    const transfer = await prepare([(await garment(seller, 50000)).code]);
    const transferred = await confirm({
      ...transfer,
      external: { ...transfer.external, method: "transfer" },
    });
    expect(transferred.statusCode, transferred.body).toBe(200);
    await sell([(await garment(seller, 120000)).code], {
      kind: "price",
      supplierId: buyer,
    });
    const mixed = await sell([(await garment(seller, 360000)).code], {
      kind: "balance",
      supplierId: buyer,
      amount: "1000.00",
    });
    const summary = {
      sales: 4,
      garments: 4,
      amount: "15300.00",
      cash: 1,
      transfer: 1,
      balance: 1,
      mixed: 1,
    };
    expect(
      await read(`sales/summary?after=${cashSale.id}&pageSize=1`, cashier),
    ).toEqual(summary);
    expect(await read(`sales/summary?q=${mixed.id}`)).toEqual({
      sales: 1,
      garments: 1,
      amount: "3600.00",
      cash: 0,
      transfer: 0,
      balance: 0,
      mixed: 1,
    });
    expect(await read("sales/summary?method=balance")).toMatchObject({
      sales: 1, balance: 1, mixed: 0,
    });
    expect(await read("sales/summary?q=sin-coincidencia-sintetica")).toEqual({
      sales: 0,
      garments: 0,
      amount: "0.00",
      cash: 0,
      transfer: 0,
      balance: 0,
      mixed: 0,
    });
  });

  it("CP-095–106, CP-115/116: prepares without writing and confirms lines, receipt and durable analytics", async () => {
    const first = await garment(await supplier("Titular A"), 600000);
    const second = await garment(await supplier("Titular B"), 400000);
    const draft = await prepare([first.code, second.code]);
    expect(draft.external.amount).toBe("10000.00");
    expect(await countEffects()).toEqual({
      sales: 0,
      sold: 0,
      origins: 0,
      applications: 0,
      cash: 0,
      events: 0,
      operations: 0,
    });
    for (const invalid of [
      { ...draft, external: { amount: "9000.00", method: "cash" } },
      { ...draft, external: { amount: "10000.00", method: "card" } },
      { ...draft, codes: [first.code, first.code] },
    ]) {
      expect(
        (
          await app.inject({
            url: "/api/v1/sales",
            method: "POST",
            headers: headers(),
            payload: invalid,
          })
        ).statusCode,
      ).toBeGreaterThanOrEqual(400);
    }
    const result = await confirm(draft);
    expect(result.statusCode, result.body).toBe(200);
    const sale = result.json<SaleDetail>();
    expect(sale).toMatchObject({
      total: "10000.00",
      debit: "0.00",
      external: "10000.00",
      buyer: null,
      conditionsVersion: 1,
    });
    expect(sale.lines.map(({ credited }) => credited)).toEqual([
      "3000.00",
      "2000.00",
    ]);
    await database
      .updateTable("price_tariffs")
      .set({ price_cents: 1 })
      .where("label", "=", first.tariff_label)
      .execute();
    expect(await read(`sales/${sale.id}`)).toEqual(sale);
    expect(await read(`sales?q=${first.code}`)).toMatchObject({
      items: [{ id: sale.id }],
    });
    expect(
      await read(`sales?q=${first.code}&amount=10000.00&amountOperator=eq`),
    ).toMatchObject({
      items: [{ id: sale.id }],
    });
    expect(
      await read(`sales?q=${first.code}&amount=10000.00&amountOperator=gt`),
    ).toMatchObject({
      items: [],
    });
    expect(
      await read(`sales?q=${first.code}&amount=10000.01&amountOperator=lt`),
    ).toMatchObject({
      items: [{ id: sale.id }],
    });
    expect(await countEffects()).toEqual({
      sales: 1,
      sold: 2,
      origins: 2,
      applications: 0,
      cash: 1,
      events: 1,
      operations: 1,
    });
    const row = await database
      .selectFrom("outbox_messages")
      .select(["payload", "status"])
      .where("message_type", "=", "analytics.sale-confirmed.v1")
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      status: "pending",
      payload: {
        transactionId: sale.id,
        currency: "ARS",
        value: "10000.00",
        quantity: 2,
      },
    });
    expect(Object.keys(row.payload).sort()).toEqual([
      "currency",
      "occurredAt",
      "quantity",
      "transactionId",
      "value",
    ]);
  });

  it("CP-107/110/111/139/322: reconciles funding, account applications and cash including archived debt", async () => {
    const buyer = await supplier("Cuenta A");
    const owner = await supplier("Cuenta B");
    await database
      .insertInto("opening_fund")
      .values({
        singleton_id: 1,
        cash: "100.00",
        transfer: "0.00",
        recorded_at: new Date(),
        actor_staff_id: socia.session.actor.id,
      })
      .execute();
    const source = await sell([(await garment(buyer, 1000000)).code]);
    const item = await garment(owner, 300000);
    const purchase = await sell([item.code], {
      kind: "price",
      supplierId: buyer,
    });
    expect(purchase).toMatchObject({
      total: "3000.00",
      debit: "2500.00",
      benefit: "500.00",
      external: "0.00",
      method: null,
      balanceApplications: [
        {
          originId: source.lines[0]!.credit!.originId,
          supplierId: buyer,
          originKind: "sale",
          debit: "2500.00",
          benefit: "500.00",
        },
      ],
      lines: [
        {
          credit: { supplierId: owner, originKind: "sale" },
          credited: "1500.00",
        },
      ],
    });
    const archived = new SupplierService(database);
    await archived.setArchived(owner, true, socia.session.actor.id);
    expect(await read(`supplier-accounts/${buyer}/balance`)).toMatchObject({
      balance: "2500.00",
      eligible: "0.00",
      waiting: "2500.00",
      power: "3000.00",
    });
    expect(await read(`supplier-accounts/${buyer}/movements`)).toMatchObject({
      items: [
        {
          kind: "purchase",
          originKind: "sale",
          amount: "-2500.00",
          resultingBalance: "2500.00",
        },
        { kind: "credit", amount: "5000.00" },
      ],
    });
    expect(
      await read("supplier-accounts/movements/recent", reader),
    ).toMatchObject({
      items: [
        { supplierName: "Cuenta B", kind: "credit", amount: "1500.00" },
        { supplierName: "Cuenta A", kind: "purchase", amount: "-2500.00" },
        { supplierName: "Cuenta A", kind: "credit", amount: "5000.00" },
      ],
    });
    const statement = await read(`supplier-accounts/${buyer}/statement`);
    expect(statement.reconciled).toBe(true);
    expect(statement.origins[0]).toMatchObject({
      purchased: "2500.00",
      remaining: "2500.00",
      reconciled: true,
    });
    const generated = purchase.lines[0]!.credit!;
    expect(
      await read(
        `supplier-accounts/${generated.supplierId}/credits/${generated.originId}`,
      ),
    ).toMatchObject({
      saleId: purchase.id,
      saleLineActive: true,
      initial: "1500.00",
    });
    expect(
      await read(
        `supplier-accounts/${buyer}/statement/${statement.origins[0].id}`,
      ),
    ).toMatchObject({
      reconciled: true,
      items: [{ saleId: purchase.id, debit: "2500.00", benefit: "500.00" }],
    });
    expect(await read("cash")).toMatchObject({
      total: "10100.00",
      obligations: "4000.00",
      waiting: "4000.00",
      afterObligations: "6100.00",
      items: [{ amount: "10000.00" }],
    });
    expect(await read(`supplier-accounts/${owner}/balance`)).toMatchObject({
      balance: "1500.00",
    });
    expect((await read("supplier-accounts?q=Cuenta%20B")).items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: owner, archived: true }),
      ]),
    );
  });

  it("CP-148: warns across statement pages and keeps only verifiable applications without changing amounts", async () => {
    const buyer = await supplier("Titular de rendición");
    const seller = await supplier("Otra cuenta");
    const path = `supplier-accounts/${buyer}/statement`;
    expect(await read(path)).toEqual({
      origins: [],
      next: null,
      reconciled: true,
    });
    await sell([(await garment(buyer, 1000000)).code]);
    const initial: AccountStatement = await read(path);
    const credit = initial.origins[0]!;
    const applicationsPath = `${path}/${credit.id}`;
    expect(await read(applicationsPath)).toEqual({
      items: [],
      next: null,
      reconciled: true,
    });
    const recentCodes = [];
    for (let index = 0; index < 25; index++) {
      recentCodes.push((await garment(buyer, 10000)).code);
    }
    await sell(recentCodes);
    const balancePath = `supplier-accounts/${buyer}/balance`;
    const firstBalance: AccountBalance = await read(`${balancePath}?pageSize=5`);
    expect(firstBalance.total).toBe(26);
    expect(firstBalance.origins).toHaveLength(5);
    expect(firstBalance.next).not.toBeNull();
    const nextBalance: AccountBalance = await read(
      `${balancePath}?pageSize=5&after=${firstBalance.next}`,
    );
    expect(nextBalance.total).toBe(firstBalance.total);
    expect(nextBalance.balance).toBe(firstBalance.balance);
    expect(nextBalance.origins).toHaveLength(5);
    expect(nextBalance.origins.map(({ id }) => id)).not.toContain(firstBalance.next);
    const method = { kind: "price", supplierId: buyer } as const;
    const kept = await sell([(await garment(seller, 300000)).code], method);
    const missing = await sell([(await garment(seller, 300000)).code], method);
    const complete: OriginApplications = await read(applicationsPath);
    expect(complete).toMatchObject({
      reconciled: true,
      items: [{ saleId: missing.id }, { saleId: kept.id }],
    });
    const creditList = "supplier-accounts/statement";
    const filters = `supplierId=${buyer}&origin=sale&pageSize=10`;
    const latest: AccountStatementList = await read(`${creditList}?${filters}`);
    expect(latest.origins).toHaveLength(10);
    expect(latest.next).not.toBeNull();
    expect(latest.origins.every((entry) => entry.supplierId === buyer)).toBe(
      true,
    );
    expect(
      await read(`${creditList}?${filters}&after=${latest.next}`),
    ).toMatchObject({
      origins: expect.not.arrayContaining([
        expect.objectContaining({ id: latest.next }),
      ]),
    });
    const date = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Argentina/Cordoba",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(credit.creditedAt));
    expect(
      await read(
        `${creditList}?${filters}&q=${credit.id.slice(0, 8)}&from=${date}&to=${date}&amountOperator=eq&amount=5000.00&status=spent&correction=none`,
      ),
    ).toMatchObject({
      next: null,
      reconciled: true,
      origins: [
        {
          id: credit.id,
          status: "spent",
          applicationCount: 2,
          applications: complete.items,
        },
      ],
    });
    const applicationId = complete.items[0]!.id;
    await database
      .updateTable("credit_applications")
      .set({ benefit: "499.99" })
      .where("id", "=", applicationId)
      .execute();
    expect(await read(applicationsPath)).toMatchObject({
      reconciled: false,
      items: [{ debit: "2500.00" }, { debit: "2500.00" }],
    });
    await database.transaction().execute(async (transaction) => {
      await transaction
        .deleteFrom("economic_financing_cells")
        .where("application_id", "=", applicationId)
        .execute();
      await transaction
        .deleteFrom("credit_applications")
        .where("id", "=", applicationId)
        .execute();
    });
    const countersBefore = await database
      .selectFrom("credit_origins")
      .selectAll()
      .where("id", "=", credit.id)
      .executeTakeFirstOrThrow();
    const effectsBefore = await countEffects();
    const first: AccountStatement = await read(path);
    expect(first.reconciled).toBe(false);
    expect(first.origins).toHaveLength(25);
    expect(first.origins.every((origin) => origin.reconciled)).toBe(true);
    expect(first.next).not.toBeNull();
    expect(await read(`${path}?after=${first.next}`)).toMatchObject({
      reconciled: false,
      origins: [
        {
          id: credit.id,
          purchased: "5000.00",
          remaining: "0.00",
          reconciled: false,
        },
      ],
    });
    expect(await read(applicationsPath)).toMatchObject({
      reconciled: false,
      items: [{ saleId: kept.id, debit: "2500.00", benefit: "500.00" }],
    });
    expect(
      await read(`${creditList}?${filters}&status=incomplete`),
    ).toMatchObject({
      reconciled: false,
      origins: [
        {
          id: credit.id,
          reconciled: false,
          applicationCount: 1,
          applications: [{ saleId: kept.id }],
        },
      ],
    });
    expect(
      await read(
        `${creditList}?q=${credit.id}&amountOperator=eq&amount=5000.00`,
      ),
    ).toMatchObject({ origins: [], reconciled: false });
    for (const [url, who, expected] of [
      [`${creditList}?from=2026-10-02&to=2026-10-01`, socia, 400],
      [creditList, reader, 403],
    ] as const) {
      expect(
        (await app.inject({ url: `/api/v1/${url}`, headers: headers(who) }))
          .statusCode,
      ).toBe(expected);
    }
    expect(await read(`supplier-accounts/${seller}/statement`)).toMatchObject({
      reconciled: true,
    });
    expect(
      (
        await app.inject({
          url: `/api/v1/supplier-accounts/${seller}/statement/${credit.id}`,
          headers: headers(socia),
        })
      ).statusCode,
    ).toBe(404);
    expect(
      await database
        .selectFrom("credit_origins")
        .selectAll()
        .where("id", "=", credit.id)
        .executeTakeFirstOrThrow(),
    ).toEqual(countersBefore);
    expect(await countEffects()).toEqual(effectsBefore);
  });

  it("CP-323/326/327/328/376: preserves FIFO, old conditions and cents in simulations and confirmation", async () => {
    const buyer = await supplier("Cuenta con arrastre");
    const owner = await supplier("Otra titular");
    await new EconomicService(database).recordOpeningBalances(
      socia.session.actor,
      randomUUID(),
      {
        sourceKey: randomUUID(),
        entries: [
          {
            supplierId: buyer,
            sourceReference: "arrastre-sintetico",
            amount: "5000.00",
          },
        ],
      },
    );
    await sell([(await garment(buyer, 1000000)).code]);
    const before = await countEffects();
    for (const input of [
      { mode: "price", amount: "8000.00" },
      { mode: "balance", amount: "7500.00" },
    ]) {
      const simulation = await app.inject({
        url: `/api/v1/supplier-accounts/${buyer}/simulations`,
        method: "POST",
        headers: headers(socia),
        payload: input,
      });
      expect(simulation.statusCode, simulation.body).toBe(200);
      expect(simulation.json()).toMatchObject({
        total: "8000.00",
        debit: "7500.00",
        benefit: "500.00",
        remaining: "2500.00",
        remainingPower: "3000.00",
      });
    }
    expect(await countEffects()).toEqual(before);
    const draft = await garment(owner, 800000);
    const sold = await sell([draft.code], { kind: "price", supplierId: buyer });
    expect(sold.lines[0]?.applications.map(({ debit }) => debit)).toEqual([
      "5000.00",
      "2500.00",
    ]);
    expect(sold.balanceApplications).toMatchObject([
      {
        originKind: "opening",
        supplierId: buyer,
        debit: "5000.00",
        benefit: "0.00",
      },
      {
        originKind: "sale",
        supplierId: buyer,
        debit: "2500.00",
        benefit: "500.00",
      },
    ]);
    expect(await read(`supplier-accounts/${buyer}/statement`)).toMatchObject({
      origins: [{ remaining: "2500.00" }, { remaining: "0.00" }],
    });
    const fullMovementSummary = await read(
      `supplier-accounts/${buyer}/movements/summary?pageSize=10&after=${sold.id}`,
      reader,
    );
    expect(fullMovementSummary).toEqual({
      movements: 3,
      credited: "10000.00",
      saleCredits: "5000.00",
      openingCredits: "5000.00",
      covered: "8000.00",
      debited: "7500.00",
      benefit: "500.00",
      withdrawals: "0.00",
    });
    const purchases = await read(`supplier-accounts/movements/summary?kind=purchase&q=${sold.id.slice(0, 8)}`);
    expect(purchases).toMatchObject({ movements: 1, credited: "0.00", covered: "8000.00" });
    const balances = `supplier-accounts/statement/summary?supplierId=${buyer}`;
    expect(await read(balances)).toEqual({
      suppliersWithBalance: 1,
      suppliersWithoutBalance: 0,
      active: 1,
      spent: 1,
      reversed: 0,
      incomplete: 0,
      outstanding: "2500.00",
      withdrawable: "0.00",
      waiting: "2500.00",
    });
    expect(await read(`${balances}&origin=opening`)).toMatchObject({
      suppliersWithBalance: 1, suppliersWithoutBalance: 0,
      active: 0, spent: 1, outstanding: "0.00",
    });
    expect(await read(`${balances}&q=sin-resultados`)).toMatchObject({
      suppliersWithBalance: 1, suppliersWithoutBalance: 0,
      active: 0, spent: 0, outstanding: "0.00",
    });
    const pending = await database
      .selectFrom("credit_origins")
      .select("withdrawal_at")
      .where("supplier_id", "=", buyer)
      .where("remaining_amount", ">", "0.00")
      .executeTakeFirstOrThrow();
    const releaseDate = pending.withdrawal_at!;
    expect(await summarizeStatement(database, { supplierId: buyer }, true, new Date(releaseDate.getTime() - 1)))
      .toMatchObject({ outstanding: "2500.00", withdrawable: "0.00", waiting: "2500.00" });
    expect(await summarizeStatement(database, { supplierId: buyer }, true, releaseDate))
      .toMatchObject({ outstanding: "2500.00", withdrawable: "2500.00", waiting: "0.00" });
    expect((await app.inject({ url: `/api/v1/${balances}`, headers: headers(reader) })).statusCode).toBe(403);

    const centBuyer = await supplier("Cuenta centavos");
    await sell([(await garment(centBuyer, 2000)).code]);
    const small = await sell([(await garment(owner, 1195)).code], {
      kind: "price",
      supplierId: centBuyer,
    });
    expect(small).toMatchObject({
      debit: "9.96",
      benefit: "1.99",
      external: "0.00",
    });
    expect(await read(`supplier-accounts/${centBuyer}/balance`)).toMatchObject({
      balance: "0.04",
      waiting: "0.04",
      power: "0.05",
    });
  });

  it("CP-108/112/325: uses the best promotion, an actual transfer and one credit per line", async () => {
    const buyer = await supplier("Compradora mixta");
    const first = await supplier("Titular de oferta");
    const second = await supplier("Titular general");
    await sell([(await garment(buyer, 1000000)).code]);
    const promoted = await garment(first, 1000000);
    const plain = await garment(second, 400000);
    const category = randomUUID();
    await database
      .insertInto("inventory_categories")
      .values({
        id: category,
        name: category,
        name_normalized: category,
        is_active: true,
      })
      .execute();
    await database
      .updateTable("inventory_items")
      .set({ category_id: category })
      .where("id", "=", promoted.id)
      .execute();
    await database
      .insertInto("price_campaigns")
      .values(
        [1000, 2000].map((percent) => ({
          id: randomUUID(),
          name: `Oferta ${percent}`,
          scope: "category" as const,
          category_id: category,
          segment_id: null,
          percent_basis_points: percent,
          starts_on: "2000-01-01",
          ends_on: "2099-01-01",
          is_active: true,
        })),
      )
      .execute();
    const input = await prepare([promoted.code, plain.code], {
      kind: "balance",
      supplierId: buyer,
      amount: "5000.00",
    });
    const response = await confirm({
      ...input,
      external: { amount: "6000.00", method: "transfer" },
    });
    expect(response.statusCode, response.body).toBe(200);
    const sale = response.json<SaleDetail>();
    expect(sale).toMatchObject({
      total: "12000.00",
      debit: "5000.00",
      benefit: "1000.00",
      external: "6000.00",
      method: "transfer",
      lines: [
        {
          base: "10000.00",
          discountBps: 2000,
          price: "8000.00",
          credited: "4000.00",
        },
        { price: "4000.00", credited: "2000.00" },
      ],
    });
    expect(await read("cash")).toMatchObject({
      cash: "10000.00",
      transfer: "6000.00",
      total: "16000.00",
      obligations: "6000.00",
    });
    expect(await read(`supplier-accounts/${buyer}/balance`)).toMatchObject({
      balance: "0.00",
      origins: [],
    });
    expect(await read(`supplier-accounts/${buyer}/statement`)).toMatchObject({
      origins: [{ remaining: "0.00", benefit: "1000.00" }],
    });
  });

  it("blocks a supplier's own garments in both balance modes without blocking external payment", async () => {
    const buyer = await supplier("Proveedora compradora");
    const other = await supplier("Proveedora compradora");
    await sell([(await garment(buyer, 12000000)).code]);
    const ownItem = await garment(buyer, 3000000);
    const otherItem = await garment(other, 3300000);
    const codes = [otherItem.code, ownItem.code];
    const external = await prepare(codes);
    for (const funding of [
      { kind: "price", supplierId: buyer },
      { kind: "balance", supplierId: buyer, amount: "55000.00" },
    ] as const) {
      const quoted = await app.inject({
        url: "/api/v1/sales/quote",
        remoteAddress: `127.0.0.${clientNumber}`,
        method: "POST",
        headers: headers(),
        payload: { codes, funding },
      });
      const confirmed = await confirm({ ...external, funding });
      for (const response of [quoted, confirmed]) {
        expect(response.statusCode, response.body).toBe(422);
        expect(response.json()).toMatchObject({
          error: { code: "SALE_OWN_SUPPLIER_ITEM" },
        });
      }
    }
    expect(await quote({
      codes: [otherItem.code],
      funding: { kind: "price", supplierId: buyer },
    })).toMatchObject({
      debit: "27500.00",
      benefit: "5500.00",
    });
    expect((await confirm(external)).statusCode).toBe(200);
  });

  it("suggests a smaller manual debit when the same sale can use more benefit", async () => {
    const buyer = await supplier("Compradora de prueba");
    const other = await supplier("Titular de prueba");
    await sell([(await garment(buyer, 12000000)).code]);
    const codes = [(await garment(other, 6300000)).code];
    const funding = {
      kind: "balance", supplierId: buyer, amount: "55000.00",
    } as const;
    const manual = await quote({ codes, funding });
    expect(manual).toMatchObject({
      total: "63000.00",
      debit: "55000.00",
      benefit: "8000.00",
      external: "0.00",
      suggestedBalance: { debit: "52500.00", benefit: "10500.00" },
    });
    const adjusted = await quote({ codes, funding: { ...funding, amount: "52500.00" } });
    expect(adjusted).toMatchObject({
      debit: "52500.00",
      benefit: "10500.00",
      external: "0.00",
    });
    expect(adjusted.suggestedBalance).toBeUndefined();
    const partial = await quote({ codes, funding: { ...funding, amount: "50000.00" } });
    expect(partial.external).toBe("3000.00");
    expect(partial.suggestedBalance).toBeUndefined();
  });

  it("keeps an uncertain analytics delivery out of automatic retries", async () => {
    const account = await supplier("Analítica sintética");
    await sell([(await garment(account, 10000)).code]);
    const now = new Date();
    let calls = 0;
    const transport = {
      send: async () => {
        calls++;
        return "uncertain" as const;
      },
    };
    await dispatchSaleAnalytics(database, transport, () => now);
    await dispatchSaleAnalytics(database, transport, () => now);
    expect(calls).toBe(1);
    expect(
      await database
        .selectFrom("outbox_messages")
        .select(["status", "last_error_code", "attempt_count"])
        .where("message_type", "=", saleConfirmedEvent)
        .executeTakeFirst(),
    ).toEqual({
      status: "failed",
      last_error_code: "analytics_delivery_uncertain",
      attempt_count: 1,
    });
    await sell([(await garment(account, 10000)).code]);
    await database
      .updateTable("outbox_messages")
      .set({ status: "leased", lease_until: new Date(now.getTime() - 1) })
      .where("message_type", "=", saleConfirmedEvent)
      .where("status", "=", "pending")
      .execute();
    expect(await recoverExpiredOutboxLeases(database, now)).toBe(1);
    await dispatchSaleAnalytics(database, transport, () => now);
    expect(calls).toBe(1);
  });

  it("CP-103/113/330/331: only one connection sells the same garment or consumes an insufficient shared balance", async () => {
    const buyer = await supplier("Cuenta concurrente");
    const owner = await supplier("Dueña concurrente");
    const item = await garment(buyer, 1000000);
    const same = await prepare([item.code]);
    expect(
      (await Promise.all([confirm(same), confirm(same)]))
        .map((response) => response.statusCode)
        .sort(),
    ).toEqual([200, 409]);
    const a = await garment(owner, 480000);
    const b = await garment(owner, 360000);
    const first = await prepare([a.code], {
      kind: "balance",
      supplierId: buyer,
      amount: "4000.00",
    });
    const second = await prepare([b.code], {
      kind: "balance",
      supplierId: buyer,
      amount: "3000.00",
    });
    const results = await Promise.all([confirm(first), confirm(second)]);
    expect(results.map((response) => response.statusCode).sort()).toEqual([
      200, 409,
    ]);
    expect(await countEffects()).toMatchObject({
      sales: 2,
      sold: 2,
      cash: 1,
      applications: 1,
    });
  });

  it("F10 retira los enlaces y fotos de una venta real que compite con publicación", async () => {
    const item = await garment(await supplier("Titular de prueba F10"), 160000);
    const inventory = new InventoryService(database, media);
    const jpeg = await sharp({
      create: { width: 12, height: 12, channels: 3, background: "#6a6555" },
    }).jpeg().toBuffer();
    const actor = socia.session.actor.id;
    const initial = await inventory.addPhoto(item.id, jpeg, "image/jpeg", actor);
    const online = await setPublication(database, item.id, true, initial.item.version, actor, new Date());
    const detail = await app.inject(`/api/v1/catalog/items/${item.code}`);
    expect(detail.statusCode).toBe(200);
    const photo = detail.json().photos[0].url as string;
    expect((await app.inject(photo)).statusCode).toBe(200);
    const temporarilyHidden = await setPublication(database, item.id, false, online.version, actor, new Date());
    const draft = await prepare([item.code]);
    const [sale] = await Promise.all([
      confirm(draft),
      setPublication(database, item.id, true, temporarilyHidden.version, actor, new Date()).catch(error => {
        expect(error).toMatchObject({ statusCode: 409 });
      }),
    ]);
    if (sale.statusCode === 409) expect((await confirm(await prepare([item.code]))).statusCode).toBe(200);
    else expect(sale.statusCode).toBe(200);
    expect((await inventory.get(item.id)).item.status).toBe("sold");
    expect((await app.inject(`/api/v1/catalog/items/${item.code}`)).statusCode).toBe(404);
    expect((await app.inject(photo)).statusCode).toBe(404);
  });

  it("reauthorizes and checks prices after real wait on the coordinator", async () => {
    const item = await garment(await supplier("Prueba de espera"), 100000);
    const original = await prepare([item.code]);
    let result: ReturnType<typeof confirm> | undefined;
    await withCoordinatedTransaction(database, async (transaction) => {
      result = confirm(original);
      await waitForCoordinator();
      await transaction
        .updateTable("price_tariffs")
        .set({ price_cents: 200000 })
        .where("label", "=", item.tariff_label)
        .execute();
    });
    expect((await result)?.json()).toMatchObject({
      error: { code: "SALE_QUOTE_CHANGED" },
    });
    const fresh = await prepare([item.code]);
    await withCoordinatedTransaction(database, async (transaction) => {
      result = confirm(fresh);
      await waitForCoordinator();
      await transaction
        .updateTable("staff_accounts")
        .set({ capabilities: [] })
        .where("id", "=", cashier.session.actor.id)
        .execute();
    });
    expect((await result)?.statusCode).toBe(403);
    expect(await countEffects()).toMatchObject({
      sales: 0,
      origins: 0,
      cash: 0,
    });
  });

  it("CP-104/105: rolls back late write failure and recovers after a real cut following commit", async () => {
    const item = await garment(
      await supplier("Prueba de recuperación"),
      100000,
    );
    const input = await prepare([item.code]);
    const key = randomUUID();
    await sql`CREATE FUNCTION f05_synthetic_write_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic rollback'; END $$;
      CREATE TRIGGER f05_synthetic_write_failure BEFORE INSERT ON outbox_messages FOR EACH ROW EXECUTE FUNCTION f05_synthetic_write_failure();`.execute(
      database,
    );
    try {
      expect((await confirm(input, cashier, key)).statusCode).toBe(500);
    } finally {
      await sql`DROP TRIGGER f05_synthetic_write_failure ON outbox_messages; DROP FUNCTION f05_synthetic_write_failure();`.execute(
        database,
      );
    }
    expect(await countEffects()).toEqual({
      sales: 0,
      sold: 0,
      origins: 0,
      applications: 0,
      cash: 0,
      events: 0,
      operations: 0,
    });
    expect(
      (
        await app.inject({
          url: "/api/v1/sales/attempt",
          headers: headers(cashier, key),
        })
      ).statusCode,
    ).toBe(404);
    lostKey = key;
    await expect(
      fetch(`${listenAddress}/api/v1/sales`, {
        method: "POST",
        headers: {
          ...headers(cashier, key),
          "content-type": "application/json",
        },
        body: JSON.stringify(input),
      }),
    ).rejects.toThrow();
    const recovered = await app.inject({
      url: "/api/v1/sales/attempt",
      headers: headers(cashier, key),
    });
    expect(recovered.statusCode, recovered.body).toBe(200);
    expect((await confirm(input, cashier, key)).json()).toEqual(
      recovered.json(),
    );
    expect(
      (
        await confirm(
          { ...input, external: { ...input.external, method: "transfer" } },
          cashier,
          key,
        )
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await app.inject({
          url: "/api/v1/sales/attempt",
          headers: headers(socia, key),
        })
      ).statusCode,
    ).toBe(404);
    expect(await countEffects()).toMatchObject({
      sales: 1,
      sold: 1,
      origins: 1,
      cash: 1,
      events: 1,
      operations: 1,
    });
  });

  it("looks up available garments and pages relevant buyers with existing Sales permissions", async () => {
    const term = `Florencia ${randomUUID()}`;
    const names = await Promise.all(
      Array.from({ length: 26 }, () => supplier(term)),
    );
    const buyer = names[0]!;
    await database
      .updateTable("suppliers")
      .set({ phone: "+541100000123" })
      .where("id", "=", buyer)
      .execute();
    await database
      .updateTable("suppliers")
      .set({ archived_at: new Date() })
      .where("id", "=", buyer)
      .execute();
    const firstPage = (await read(
      `supplier-accounts?q=${encodeURIComponent(term)}`,
      cashier,
    )) as EconomicSupplierList;
    const secondPage = (await read(
      `supplier-accounts?q=${encodeURIComponent(term)}&after=${firstPage.next}`,
      cashier,
    )) as EconomicSupplierList;
    const matches = [...firstPage.items, ...secondPage.items];
    expect(matches).toHaveLength(26);
    expect(new Set(matches.map(({ id }) => id))).toEqual(new Set(names));
    expect(matches.find(({ id }) => id === buyer)).toMatchObject({
      archived: true,
      reference: buyer.slice(0, 8),
    });
    expect(await read("sales/buyers", cashier)).toEqual({
      items: [],
      next: null,
    });
    const saleBuyers = (await read(
      `sales/buyers?q=${encodeURIComponent(term)}`,
      cashier,
    )) as EconomicSupplierList;
    expect(saleBuyers.items.length).toBe(25);
    expect(
      saleBuyers.items.every(
        ({ createdAt, contactHint }) => createdAt && contactHint === null,
      ),
    ).toBe(true);

    const item = await garment(buyer, 1000000);
    const returnItem = await garment(buyer, 600000);
    const description = `Campera ${randomUUID()}`;
    await database
      .updateTable("inventory_items")
      .set({ product_name: description })
      .where("id", "in", [item.id, returnItem.id])
      .execute();
    await database
      .updateTable("inventory_items")
      .set({ status: "returned" })
      .where("id", "=", returnItem.id)
      .execute();
    const lookup = `sales/inventory?q=${encodeURIComponent(description)}`;
    const available = {
      items: [
        {
          code: item.code,
          product: description,
          supplier: term,
          supplierId: buyer,
          price: "10000.00",
        },
      ],
      total: 1,
    };
    expect(await read(lookup, cashier)).toEqual(available);
    expect(await read(`${lookup}&pageSize=12`, cashier)).toEqual(available);
    expect(await read(`${lookup}&pageSize=25`, cashier)).toEqual(available);
    expect(await read(`${lookup}&page=2&pageSize=25`, cashier)).toEqual({
      items: [],
      total: 1,
    });
    expect(
      (
        await app.inject({
          url: `/api/v1/${lookup}&pageSize=100`,
          headers: headers(cashier),
        })
      ).statusCode,
    ).toBe(400);
    expect(await read(`sales/inventory?q=${item.code}`, cashier)).toEqual(
      available,
    );
    expect(
      await read(
        `sales/inventory?codes=${returnItem.code},${item.code}`,
        cashier,
      ),
    ).toEqual(available);
    expect(
      (
        await app.inject({
          url: `/api/v1/sales/inventory?codes=${item.code}`,
          headers: headers(reader),
        })
      ).statusCode,
    ).toBe(403);
    const recent = (await read("sales/inventory", cashier)) as typeof available;
    expect(recent.total).toBeLessThanOrEqual(9);
    expect(recent.items).toEqual(expect.arrayContaining(available.items));
    expect(recent.items.some(({ code }) => code === returnItem.code)).toBe(
      false,
    );
    expect(await read(`sales/buyers/${buyer}/balance`, cashier)).toEqual({
      balance: "0.00",
      power: "0.00",
    });
    expect(
      (await app.inject({ url: `/api/v1/${lookup}`, headers: headers(reader) }))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          url: `/api/v1/sales/buyers/${buyer}/balance`,
          headers: headers(reader),
        })
      ).statusCode,
    ).toBe(403);

    await sell([item.code]);
    expect(await read(lookup, cashier)).toEqual({ items: [], total: 0 });
    expect(await read(`sales/inventory?codes=${item.code}`, cashier)).toEqual({
      items: [],
      total: 0,
    });
    expect(
      ((await read("sales/inventory", cashier)) as typeof available).items.some(
        ({ code }) => code === item.code,
      ),
    ).toBe(false);
    expect(await read(`sales/buyers/${buyer}/balance`, cashier)).toEqual({
      balance: "5000.00",
      power: "6000.00",
    });
    expect(
      (
        await app.inject({
          url: `/api/v1/supplier-accounts/${buyer}/statement`,
          headers: headers(cashier),
        })
      ).statusCode,
    ).toBe(403);
  });

  it("limits the recent account activity preview to ten movements with account-read permission", async () => {
    const path = "supplier-accounts/movements/recent";
    expect(await read(path, reader)).toEqual({ items: [] });
    const first = await supplier("Cuenta anterior");
    const latest = await supplier("Cuenta reciente");
    const codes = [];
    for (let number = 0; number < 10; number++) {
      codes.push((await garment(first, 10000)).code);
    }
    await sell(codes);
    await sell([(await garment(latest, 20000)).code]);
    const preview = await read(path, reader);
    expect(preview.items).toHaveLength(10);
    const historyPath = "supplier-accounts/movements";
    const firstPage = await read(`${historyPath}?pageSize=10`, reader);
    expect(firstPage.items).toHaveLength(10);
    expect(firstPage.next).toBe(firstPage.items[9].id);
    const older = await read(
      `${historyPath}?pageSize=10&after=${firstPage.next}`,
      reader,
    );
    expect(older.items).toHaveLength(1);
    expect(older.next).toBeNull();
    const match = await read(
      `${historyPath}?q=${older.items[0].id.slice(0, 8)}&kind=credit&amountOperator=eq&amount=50.00`,
      reader,
    );
    expect(match.items).toEqual(older.items);
    expect(
      (
        await read(
          `supplier-accounts/${latest}/movements?kind=credit&amountOperator=gt&amount=50.00`,
          reader,
        )
      ).items,
    ).toMatchObject([{ supplierId: latest, resultingBalance: "100.00" }]);
    expect(
      (
        await app.inject({
          url: `/api/v1/${historyPath}?from=2026-11-23&to=2026-11-22`,
          headers: headers(reader),
        })
      ).statusCode,
    ).toBe(400);
    expect(preview.items[0]).toMatchObject({
      supplierName: "Cuenta reciente",
      kind: "credit",
      amount: "100.00",
    });
    expect(Object.keys(preview.items[0]).sort()).toEqual([
      "amount",
      "at",
      "id",
      "kind",
      "supplierName",
    ]);
    expect(
      preview.items
        .slice(1)
        .every(
          (item: { supplierName: string }) =>
            item.supplierName === "Cuenta anterior",
        ),
    ).toBe(true);
    const statementOnly = await staff("empleada", [
      "supplierAccount.statement",
    ]);
    for (const who of [cashier, statementOnly]) {
      const denied = await app.inject({
        url: `/api/v1/${path}`,
        headers: headers(who),
      });
      expect(denied.statusCode).toBe(403);
      expect(
        (
          await app.inject({
            url: `/api/v1/${historyPath}`,
            headers: headers(who),
          })
        ).statusCode,
      ).toBe(403);
    }
    expect((await app.inject({ url: `/api/v1/${path}` })).statusCode).toBe(401);
  });

  it("denies unauthorized and future operations at the API boundary", async () => {
    const account = await supplier("Cuenta protegida");
    expect((await app.inject({ url: "/api/v1/sales" })).statusCode).toBe(401);
    expect(
      (await app.inject({ url: "/api/v1/sales", headers: headers(reader) }))
        .statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ url: "/api/v1/cash", headers: headers(cashier) }))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          url: `/api/v1/supplier-accounts/${account}/statement`,
          headers: headers(reader),
        })
      ).statusCode,
    ).toBe(403);
    expect(
      await read(`supplier-accounts/${account}/balance`, reader),
    ).toMatchObject({ balance: "0.00" });
    for (const path of [
      "cash/withdrawals",
      `supplier-accounts/${account}/withdrawals`,
      `sales/${randomUUID()}/corrections`,
    ]) {
      expect(
        (
          await app.inject({
            url: `/api/v1/${path}`,
            method: "POST",
            headers: headers(socia),
            payload: {},
          })
        ).statusCode,
      ).toBe(404);
    }
  });
});
