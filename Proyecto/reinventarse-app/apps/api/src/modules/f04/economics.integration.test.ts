import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { sql, type Transaction } from "kysely";
import { Migrator } from "kysely/migration";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../app/build-app.js";
import { parseConfig } from "../../config.js";
import {
  createDatabase,
  withCoordinatedTransaction,
} from "../../database/connection.js";
import { requireLocalIntegrationDatabaseUrl } from "../../database/integration-url.js";
import { runMigrations } from "../../database/migrate.js";
import { ApplicationMigrationProvider } from "../../database/migrations/provider.js";
import type { DatabaseSchema } from "../../database/types.js";
import { AdminSessionService } from "../security/application/admin-session-service.js";
import type { FirebaseIdentityProvider } from "../security/application/identity-provider.js";
import {
  EconomicService,
  readConditions,
} from "./application/economic-service.js";
import {
  captureSaleOrigins,
  loadFundingOrigins,
  persistSaleFunding,
  quoteFunding,
} from "./application/sale-economics.js";
import { reverseLine } from "./domain/financing.js";
import { power, sumMoney } from "./domain/money.js";

const url = requireLocalIntegrationDatabaseUrl(process.env.TEST_DATABASE_URL);
const dedicatedDatabase = new URL(url).pathname === "/reinventarse_f04_test";

describe.skipIf(!dedicatedDatabase)("F04 PostgreSQL economic gate", () => {
  const config = parseConfig({
    NODE_ENV: "test",
    DATABASE_URL: url,
    DATABASE_POOL_MAX: "8",
    DATABASE_SSL_MODE: "disable",
    LOG_LEVEL: "silent",
  });
  const runtime = createDatabase(config);
  const contender = createDatabase(config);
  const db = runtime.database;
  const service = new EconomicService(db);
  const appOrigin = "http://localhost:5173";
  const csrfSecret = "f04-synthetic-session-secret-contained-in-test-only";
  const identity: FirebaseIdentityProvider = {
    verifyGoogleIdToken: async () => {
      throw new Error("identity boundary not used");
    },
    getUserByUid: async () => null,
    findGoogleUserByVerifiedEmail: async () => null,
  };
  const sessions = new AdminSessionService(db, identity, csrfSecret);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let socia: Awaited<ReturnType<typeof createSession>>;
  let cashReader: Awaited<ReturnType<typeof createSession>>;
  let openingOperator: Awaited<ReturnType<typeof createSession>>;
  let priceOperator: Awaited<ReturnType<typeof createSession>>;
  const conditionsUrl = "/api/v1/economics/conditions";
  const fundUrl = "/api/v1/economics/opening-fund";
  const changed = {
    expectedVersion: 1,
    monetarySupplierBps: 4000,
    monetaryBusinessBps: 6000,
    reinvestmentSupplierBps: 7000,
    reinvestmentBusinessBps: 3000,
  };
  const opening = { cash: "2000.00", transfer: "3000.00" };

  async function createSession(
    role: "socia" | "empleada",
    capabilities: string[],
  ) {
    const id = randomUUID();
    const email = `f04-${id}@synthetic.invalid`;
    await db
      .insertInto("staff_accounts")
      .values({
        id,
        firebase_uid: id,
        email,
        email_normalized: email,
        role,
        is_enabled: true,
        capabilities,
      })
      .execute();
    const now = new Date();
    return sessions.create(
      { uid: id, email, displayName: null, authTime: now },
      now,
    );
  }

  function createApp() {
    return buildApp({
      config,
      loggerEnabled: false,
      checkDatabase: async () => {
        await runtime.pool.query("SELECT 1");
      },
      security: {
        database: db,
        identity,
        appOrigin,
        csrfSecret,
        production: false,
        firebaseWebApiKey: "synthetic-test-key",
        firebaseWebAppId: "1:123456789:web:abcdef0123456789abcdef",
      },
      economics: { database: db, appOrigin },
    });
  }

  function headers(session: typeof socia, key = randomUUID()) {
    return {
      cookie: `rv_session=${session.token}`,
      origin: appOrigin,
      "x-csrf-token": session.session.csrfToken,
      "idempotency-key": key,
    };
  }

  async function syntheticSupplier() {
    const id = randomUUID();
    await db
      .insertInto("suppliers")
      .values({
        id,
        name: "Proveedora sintética",
        name_normalized: "proveedora sintética",
        email: null,
        phone: null,
        donation_consent: "unknown",
        archived_at: null,
      })
      .execute();
    return id;
  }

  async function saleWithLines(
    tx: Transaction<DatabaseSchema>,
    prices: readonly { seller: string; amount: string }[],
    at: Date,
    buyer: string | null = null,
  ) {
    const id = randomUUID();
    const conditions = await readConditions(tx);
    await tx
      .insertInto("economic_sales")
      .values({
        id,
        actor_staff_id: socia.session.actor.id,
        conditions_version: conditions.version,
        registered_at: at,
        buyer_supplier_id: buyer,
      })
      .execute();
    const lines = [];
    for (const [position, line] of prices.entries()) {
      const itemId = randomUUID();
      const lineId = randomUUID();
      await tx
        .insertInto("inventory_items")
        .values({
          id: itemId,
          supplier_id: line.seller,
          tariff_label: "Sintética",
          category_id: null,
          subcategory_id: null,
          segment_id: null,
          color: null,
          size: null,
          brand: null,
          received_on: null,
          status: "available",
        })
        .execute();
      await tx
        .insertInto("economic_sale_lines")
        .values({
          id: lineId,
          sale_id: id,
          item_id: itemId,
          supplier_id: line.seller,
          ordinal: position + 1,
          base_price: line.amount,
          discount_bps: 0,
          final_price: line.amount,
          campaign_id: null,
        })
        .execute();
      lines.push({
        id: lineId,
        order: position + 1,
        price: line.amount,
        itemId,
      });
    }
    return { id, lines };
  }

  // Technical fixtures establish prior credits and cash receipts without providing a sales use case.
  async function syntheticPaidSale(seller: string, amount: string, at: Date) {
    return withCoordinatedTransaction(db, async (tx) => {
      const sale = await saleWithLines(tx, [{ seller, amount }], at);
      await persistSaleFunding(
        tx,
        sale.id,
        { kind: "external" },
        { amount, method: "cash" },
      );
      const credits = await captureSaleOrigins(tx, sale.id);
      await tx
        .insertInto("economic_cash_movements")
        .values({
          id: randomUUID(),
          sale_id: sale.id,
          withdrawal_id: null,
          amount,
          method: "cash",
          recorded_at: at,
          actor_staff_id: socia.session.actor.id,
        })
        .execute();
      return { ...sale, credit: credits[0]! };
    });
  }

  async function failWrite(
    table: keyof DatabaseSchema,
    action: () => Promise<unknown>,
  ) {
    await sql`CREATE FUNCTION f04_test_fail_write() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'synthetic write failure'; END $$`.execute(db);
    try {
      await sql`CREATE TRIGGER f04_test_fail_write BEFORE INSERT OR UPDATE ON ${sql.id(table)}
        FOR EACH ROW EXECUTE FUNCTION f04_test_fail_write()`.execute(db);
      await expect(action()).rejects.toThrow("synthetic write failure");
    } finally {
      await sql`DROP TRIGGER IF EXISTS f04_test_fail_write ON ${sql.id(table)}`.execute(
        db,
      );
      await sql`DROP FUNCTION f04_test_fail_write()`.execute(db);
    }
  }

  async function waitForBlockedConnections(count: number) {
    for (let retry = 0; retry < 100; retry++) {
      const result = await runtime.pool.query<{ waiting: number }>(
        "SELECT count(*)::integer AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%system_write_coordinator%'",
      );
      if (result.rows[0]!.waiting >= count) return;
      await pause(20);
    }
    throw new Error("No se observó la espera real por el coordinador SQL.");
  }

  beforeAll(async () => {
    await runMigrations(runtime);
    app = await createApp();
    socia = await createSession("socia", []);
    cashReader = await createSession("empleada", ["cash.read"]);
    openingOperator = await createSession("empleada", [
      "cash.opening.manage",
      "balances.opening.manage",
    ]);
    priceOperator = await createSession("empleada", ["priceList.manage"]);
  });

  beforeEach(async () => {
    await sql`TRUNCATE digital_order_lines, digital_orders, withdrawal_events, economic_line_reversals, economic_corrections, economic_cash_movements,
      economic_financing_cells, credit_applications, withdrawal_intents, economic_line_complements,
      economic_sale_funding, credit_origins, economic_sale_lines, economic_sales, opening_balance_entries,
      opening_balance_batches, opening_fund`.execute(db);
    await db
      .deleteFrom("economic_conditions")
      .where("version", ">", 1)
      .execute();
    await db
      .deleteFrom("idempotency_records")
      .where("scope", "like", "f04:%")
      .execute();
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all([contender.close(), runtime.close()]);
  });

  it("CP-128/130/131/132: defaults, capabilities, CSRF and rejected amounts, with no notifications", async () => {
    expect((await app.inject({ url: conditionsUrl })).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          url: conditionsUrl,
          headers: headers(priceOperator),
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: conditionsUrl,
          headers: headers(priceOperator),
          payload: changed,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({ url: conditionsUrl, headers: headers(socia) })
      ).json(),
    ).toMatchObject({
      monetarySupplierBps: 5000,
      monetaryBusinessBps: 5000,
      reinvestmentSupplierBps: 6000,
      reinvestmentBusinessBps: 4000,
      version: 1,
      algorithm: "f00-budget-v2",
    });
    const outboxBefore = await db
      .selectFrom("outbox_messages")
      .select("id")
      .execute();
    for (const [payload, expected] of [
      [{ ...changed, monetaryBusinessBps: 7000 }, 422],
      [{ ...changed, monetarySupplierBps: 0, monetaryBusinessBps: 10000 }, 422],
      [
        {
          ...changed,
          reinvestmentSupplierBps: 3000,
          reinvestmentBusinessBps: 7000,
        },
        422,
      ],
      [{ ...changed, monetarySupplierBps: "4000" }, 400],
      [{ ...changed, seller: "untrusted" }, 400],
    ] as const) {
      expect(
        (
          await app.inject({
            method: "POST",
            url: conditionsUrl,
            headers: headers(socia),
            payload,
          })
        ).statusCode,
      ).toBe(expected);
    }
    expect(
      (
        await app.inject({
          method: "POST",
          url: conditionsUrl,
          headers: { ...headers(socia), origin: "https://different.invalid" },
          payload: changed,
        })
      ).statusCode,
    ).toBe(403);
    expect((await readConditions(db)).version).toBe(1);
    expect(
      (
        await app.inject({
          method: "POST",
          url: conditionsUrl,
          headers: headers(socia),
          payload: changed,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      await db.selectFrom("outbox_messages").select("id").execute(),
    ).toEqual(outboxBefore);
    for (const path of [
      "/api/v1/sales",
      "/api/v1/withdrawals",
      "/api/v1/economics/opening-balances",
    ]) {
      expect(
        (
          await app.inject({
            method: "POST",
            url: path,
            headers: headers(socia),
            payload: {},
          })
        ).statusCode,
      ).toBe(404);
    }
  });

  it("CP-326: future configuration and stable FIFO for same instants, keeping the old factor and calendar", async () => {
    const seller = await syntheticSupplier();
    const now = new Date();
    const first = await syntheticPaidSale(seller, "10000.00", now);
    const requestHeaders = headers(socia);
    const operation = await app.inject({
      method: "POST",
      url: conditionsUrl,
      headers: requestHeaders,
      payload: changed,
    });
    expect(operation.statusCode).toBe(200);
    const second = await syntheticPaidSale(seller, "10000.00", now);
    await service.recordOpeningBalances(socia.session.actor, randomUUID(), {
      sourceKey: "synthetic-older",
      entries: [
        { supplierId: seller, sourceReference: "row-1", amount: "30.00" },
      ],
    });
    const origins = await loadFundingOrigins(db, seller, now);
    expect(
      origins.map((item) => [item.money, power(item), item.eligible]),
    ).toEqual([
      ["30.00", "30.00", true],
      ["5000.00", "6000.00", false],
      ["4000.00", "7000.00", false],
    ]);
    expect(origins.map((item) => item.id).slice(1)).toEqual([
      first.credit.id,
      second.credit.id,
    ]);
    expect(second.credit.withdrawal_at).toBe(first.credit.withdrawal_at);
    const withdrawalAt = new Date(first.credit.withdrawal_at);
    expect(
      (
        await loadFundingOrigins(
          db,
          seller,
          new Date(withdrawalAt.getTime() - 1),
        )
      )[1]?.eligible,
    ).toBe(false);
    expect(
      (await loadFundingOrigins(db, seller, withdrawalAt))[1]?.eligible,
    ).toBe(true);
    const recovered = await app.inject({
      url: `${conditionsUrl}/attempt`,
      headers: requestHeaders,
    });
    expect(recovered.json()).toEqual(operation.json());
    expect(
      (
        await app.inject({
          url: `${conditionsUrl}/attempt`,
          headers: headers(priceOperator, requestHeaders["idempotency-key"]),
        })
      ).statusCode,
    ).toBe(403);
  });

  it("CP-178/179/180/181/340: known zero, missing, debt, funds and saved result are independent", async () => {
    expect(
      (await app.inject({ url: fundUrl, headers: headers(priceOperator) }))
        .statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ url: fundUrl, headers: headers(cashReader) })).json(),
    ).toEqual({ fund: null });
    expect(
      (
        await app.inject({
          method: "POST",
          url: fundUrl,
          payload: opening,
          headers: headers(cashReader),
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: fundUrl,
          payload: { cash: "1.00" },
          headers: headers(openingOperator),
        })
      ).statusCode,
    ).toBe(400);
    const supplierIds = await Promise.all(
      Array.from({ length: 4 }, syntheticSupplier),
    );
    const batch = {
      sourceKey: "synthetic-actual-source",
      entries: ["5000.00", "3000.00", "0.00", null].map((amount, index) => ({
        supplierId: supplierIds[index]!,
        amount,
        sourceReference: `synthetic-row-${index}`,
      })),
    };
    const batchKey = randomUUID();
    const summary = await service.recordOpeningBalances(
      openingOperator.session.actor,
      batchKey,
      batch,
    );
    expect(summary).toMatchObject({
      total: "8000.00",
      confirmed: 3,
      pending: 1,
    });
    expect(
      await service.recordOpeningBalances(
        openingOperator.session.actor,
        batchKey,
        batch,
      ),
    ).toEqual(summary);
    await expect(
      service.recordOpeningBalances(
        openingOperator.session.actor,
        randomUUID(),
        batch,
      ),
    ).rejects.toMatchObject({ code: "OPENING_BALANCE_ALREADY_RECORDED" });
    expect(
      await db
        .selectFrom("opening_balance_entries")
        .select("amount")
        .where("batch_id", "=", summary.batchId)
        .orderBy("source_reference")
        .execute(),
    ).toEqual([
      { amount: "5000.00" },
      { amount: "3000.00" },
      { amount: "0.00" },
      { amount: null },
    ]);
    expect(
      await db.selectFrom("economic_sales").selectAll().execute(),
    ).toHaveLength(0);
    expect(
      await db.selectFrom("economic_cash_movements").selectAll().execute(),
    ).toHaveLength(0);
    expect(
      (await app.inject({ url: fundUrl, headers: headers(cashReader) })).json(),
    ).toEqual({ fund: null });

    const key = randomUUID();
    const fundHeaders = headers(openingOperator, key);
    const payload = { cash: "2000.00", transfer: "10000.00" };
    const recorded = await app.inject({
      method: "POST",
      url: fundUrl,
      payload,
      headers: fundHeaders,
    });
    expect(recorded.statusCode).toBe(200);
    expect(recorded.json()).toMatchObject({ ...payload, total: "12000.00" });
    expect(
      (
        await app.inject({
          url: `${fundUrl}/attempt`,
          headers: headers(socia, key),
        })
      ).statusCode,
    ).toBe(404);
    const restartedApp = await createApp();
    try {
      const recovered = await restartedApp.inject({
        url: `${fundUrl}/attempt`,
        headers: fundHeaders,
      });
      expect(recovered.json()).toEqual(recorded.json());
      const replay = await restartedApp.inject({
        method: "POST",
        url: fundUrl,
        payload,
        headers: fundHeaders,
      });
      expect(replay.json()).toEqual(recorded.json());
    } finally {
      await restartedApp.close();
    }
    expect(
      (
        await app.inject({
          method: "POST",
          url: fundUrl,
          payload: opening,
          headers: fundHeaders,
        })
      ).json().error.code,
    ).toBe("IDEMPOTENCY_CONFLICT");
    expect(
      (
        await app.inject({
          method: "POST",
          url: fundUrl,
          payload,
          headers: headers(openingOperator),
        })
      ).statusCode,
    ).toBe(409);
    const origins = (
      await Promise.all(
        supplierIds.map((id) => loadFundingOrigins(db, id, new Date())),
      )
    ).flat();
    expect(
      origins.every(
        (origin) => origin.eligible && origin.initialBonus === "0.00",
      ),
    ).toBe(true);
    expect(sumMoney(origins.map(power))).toBe("8000.00");
    const position = await sql<{ net: string }>`SELECT
      (f.cash + f.transfer - (SELECT sum(remaining_amount) FROM credit_origins))::text AS net FROM opening_fund f`.execute(
      db,
    );
    expect(position.rows[0]?.net).toBe("4000.00");
  });

  it("validates a persisted repeating factor at the half-cent boundary", async () => {
    const seller = await syntheticSupplier();
    await service.changeConditions(socia.session.actor, randomUUID(), {
      expectedVersion: 1,
      monetarySupplierBps: 12,
      monetaryBusinessBps: 9988,
      reinvestmentSupplierBps: 13,
      reinvestmentBusinessBps: 9987,
    });
    const at = new Date();
    const sale = await syntheticPaidSale(seller, "50.00", at);
    expect(sale.credit).toMatchObject({
      initial_amount: "0.06",
      benefit_budget: "0.01",
      factor_numerator: 13,
      factor_denominator: 12,
    });
    const [credit] = await loadFundingOrigins(db, seller, at);
    expect(power(credit!)).toBe("0.07");
  });

  it("records explicit zero as a fund and rejects imprecise or out-of-range amounts", async () => {
    const request = (payload: Record<string, unknown>) =>
      app.inject({
        method: "POST",
        url: fundUrl,
        payload,
        headers: headers(socia),
      });
    expect(
      (await request({ cash: "1.001", transfer: "0.00" })).statusCode,
    ).toBe(400);
    expect((await request({ cash: 1, transfer: "0.00" })).statusCode).toBe(400);
    expect(
      (await request({ cash: "9999999999999999.99", transfer: "0.01" }))
        .statusCode,
    ).toBe(422);
    expect(
      (await request({ cash: "0.00", transfer: "0.00" })).json(),
    ).toMatchObject({ total: "0.00" });
    const fund = await service.getOpeningFund(cashReader.session.actor);
    expect(fund.fund?.cash).toBe("0.00");
  });

  it("serializes competing initial funds across two connections", async () => {
    const blocker = await runtime.pool.connect();
    const other = new EconomicService(contender.database);
    await blocker.query("BEGIN");
    const key = randomUUID();
    try {
      await blocker.query(
        "SELECT singleton_id FROM system_write_coordinator WHERE singleton_id = 1 FOR UPDATE",
      );
      const operations = Promise.allSettled([
        service.recordOpeningFund(socia.session.actor, key, opening),
        other.recordOpeningFund(
          openingOperator.session.actor,
          randomUUID(),
          opening,
        ),
      ]);
      await waitForBlockedConnections(2);
      await blocker.query("COMMIT");
      const results = await operations;
      expect(
        results.filter((entry) => entry.status === "fulfilled"),
      ).toHaveLength(1);
      expect(
        results.find((entry) => entry.status === "rejected"),
      ).toMatchObject({ reason: { code: "OPENING_FUND_ALREADY_RECORDED" } });
      expect(
        await db.selectFrom("opening_fund").select("singleton_id").execute(),
      ).toHaveLength(1);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
  });

  it("competing configuration and capture serialize, and stale commands cannot overwrite", async () => {
    const blocker = await runtime.pool.connect();
    const seller = await syntheticSupplier();
    const other = new EconomicService(contender.database);
    await blocker.query("BEGIN");
    try {
      await blocker.query(
        "SELECT singleton_id FROM system_write_coordinator WHERE singleton_id = 1 FOR UPDATE",
      );
      const update = service.changeConditions(
        socia.session.actor,
        randomUUID(),
        changed,
      );
      await waitForBlockedConnections(1);
      const nextSale = syntheticPaidSale(seller, "10000.00", new Date());
      await waitForBlockedConnections(2);
      await blocker.query("COMMIT");
      expect((await update).version).toBe(2);
      const captured = await nextSale;
      expect(captured.credit).toMatchObject({
        factor_numerator: 7000,
        factor_denominator: 4000,
        initial_amount: "4000.00",
      });
      await expect(
        other.changeConditions(socia.session.actor, randomUUID(), changed),
      ).rejects.toMatchObject({
        code: "ECONOMIC_CONDITIONS_VERSION_CONFLICT",
      });
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
  });

  it("revalidates capabilities after the coordinator lock", async () => {
    const staff = await createSession("empleada", ["cash.opening.manage"]);
    const blocker = await runtime.pool.connect();
    await blocker.query("BEGIN");
    try {
      await blocker.query(
        "SELECT singleton_id FROM system_write_coordinator WHERE singleton_id = 1 FOR UPDATE",
      );
      const operation = service.recordOpeningFund(
        staff.session.actor,
        randomUUID(),
        opening,
      );
      const failed = expect(operation).rejects.toMatchObject({
        code: "CAPABILITY_REQUIRED",
      });
      await waitForBlockedConnections(1);
      await blocker.query(
        "UPDATE staff_accounts SET capabilities = ARRAY['cash.read']::text[] WHERE id = $1",
        [staff.session.actor.id],
      );
      await blocker.query("COMMIT");
      await failed;
      expect(await db.selectFrom("opening_fund").selectAll().execute()).toEqual(
        [],
      );
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
  });

  it("prevents two competing purchases from consuming the same cents", async () => {
    const buyer = await syntheticSupplier();
    const seller = await syntheticSupplier();
    const at = new Date();
    await syntheticPaidSale(buyer, "20000.00", at);
    const buy = (database: typeof db) =>
      withCoordinatedTransaction(database, async (tx) => {
        const sale = await saleWithLines(
          tx,
          [{ seller, amount: "5000.00" }],
          at,
          buyer,
        );
        const funding = await persistSaleFunding(
          tx,
          sale.id,
          { kind: "price" },
          { amount: "0.00", method: null },
        );
        await captureSaleOrigins(tx, sale.id);
        return funding;
      });
    const first = await buy(db);
    expect(first.applications[0]).toMatchObject({
      debit: "4166.67",
      benefit: "833.33",
    });
    const [remainder] = await loadFundingOrigins(db, buyer, at);
    expect(remainder?.money).toBe("5833.33");
    expect(power(remainder!)).toBe("7000.00");

    const blocker = await runtime.pool.connect();
    await blocker.query("BEGIN");
    try {
      await blocker.query(
        "SELECT singleton_id FROM system_write_coordinator WHERE singleton_id = 1 FOR UPDATE",
      );
      const attempts = Promise.allSettled([buy(db), buy(contender.database)]);
      await waitForBlockedConnections(2);
      await blocker.query("COMMIT");
      expect((await attempts).map((attempt) => attempt.status).sort()).toEqual([
        "fulfilled",
        "rejected",
      ]);
      expect(
        await db.selectFrom("credit_applications").select("id").execute(),
      ).toHaveLength(2);
      expect((await loadFundingOrigins(db, buyer, at))[0]?.money).toBe(
        "1666.66",
      );
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
  });

  it("rolls back every opening balance write and commits an earlier unknown when later confirmed", async () => {
    const supplier = await syntheticSupplier();
    const batch = {
      sourceKey: "synthetic-cutover",
      entries: [
        { supplierId: supplier, sourceReference: "row-1", amount: "4000.00" },
      ],
    };
    for (const table of [
      "opening_balance_batches",
      "opening_balance_entries",
      "credit_origins",
      "idempotency_records",
    ] as const) {
      await failWrite(table, () =>
        service.recordOpeningBalances(socia.session.actor, randomUUID(), batch),
      );
      expect(
        await db.selectFrom("opening_balance_batches").selectAll().execute(),
      ).toEqual([]);
      expect(
        await db.selectFrom("opening_balance_entries").selectAll().execute(),
      ).toEqual([]);
      expect(
        await db.selectFrom("credit_origins").selectAll().execute(),
      ).toEqual([]);
    }
    await service.recordOpeningBalances(socia.session.actor, randomUUID(), {
      sourceKey: "synthetic-earlier",
      entries: [
        { supplierId: supplier, sourceReference: "row-1", amount: null },
      ],
    });
    expect(await loadFundingOrigins(db, supplier, new Date())).toEqual([]);
    await service.recordOpeningBalances(
      socia.session.actor,
      randomUUID(),
      batch,
    );
    expect((await loadFundingOrigins(db, supplier, new Date()))[0]?.money).toBe(
      "4000.00",
    );
    const fund = await service.recordOpeningFund(
      socia.session.actor,
      randomUUID(),
      opening,
    );
    expect(sumMoney([fund.total])).toBe("5000.00");
  });

  it("rolls back each active command when either its domain write or durable result fails", async () => {
    for (const table of [
      "economic_conditions",
      "idempotency_records",
    ] as const) {
      await failWrite(table, () =>
        service.changeConditions(socia.session.actor, randomUUID(), changed),
      );
      expect((await readConditions(db)).version).toBe(1);
    }
    for (const table of ["opening_fund", "idempotency_records"] as const) {
      await failWrite(table, () =>
        service.recordOpeningFund(socia.session.actor, randomUUID(), opening),
      );
      expect(await db.selectFrom("opening_fund").selectAll().execute()).toEqual(
        [],
      );
    }
    expect(
      await db
        .selectFrom("idempotency_records")
        .selectAll()
        .where("scope", "like", "f04:%")
        .execute(),
    ).toEqual([]);
  });

  it("CP-376: the persisted financing leaves 0.04, power 0.05, and obligations of 6.02 without changing cash", async () => {
    const buyer = await syntheticSupplier();
    const seller = await syntheticSupplier();
    const at = new Date("2026-11-02T01:00:00.000Z");
    await syntheticPaidSale(buyer, "20.00", at);
    const before = await loadFundingOrigins(db, buyer, at);
    const { sale, funded } = await withCoordinatedTransaction(
      db,
      async (tx) => {
        const sale = await saleWithLines(
          tx,
          [{ seller, amount: "11.95" }],
          at,
          buyer,
        );
        const funded = await persistSaleFunding(
          tx,
          sale.id,
          { kind: "price" },
          { amount: "0.00", method: null },
        );
        const [credit] = await captureSaleOrigins(tx, sale.id);
        expect(credit).toMatchObject({
          initial_amount: "5.98",
          withdrawal_at: "2026-12-01T03:00:00.000Z",
        });
        return { sale, funded };
      },
    );
    expect(quoteFunding(before, sale.lines, { kind: "price" })).toEqual(funded);
    expect(funded.applications[0]).toMatchObject({
      debit: "9.96",
      benefit: "1.99",
    });
    const [remainder] = await loadFundingOrigins(db, buyer, at);
    expect(remainder).toMatchObject({ eligible: false, money: "0.04" });
    expect(power(remainder!)).toBe("0.05");
    const reconciliation = await sql<{
      debt: string;
      cash: string;
      net: string;
    }>`
      WITH debt AS (SELECT sum(remaining_amount) AS amount FROM credit_origins),
        cash AS (SELECT sum(amount) AS amount FROM economic_cash_movements)
      SELECT debt.amount::text AS debt, cash.amount::text AS cash, (cash.amount-debt.amount)::text AS net FROM debt, cash
    `.execute(db);
    expect(reconciliation.rows[0]).toEqual({
      debt: "6.02",
      cash: "20.00",
      net: "13.98",
    });
  });

  it("CP-328: persists the exact mixed-origin matrix and rolls back every financing write", async () => {
    const buyer = await syntheticSupplier();
    const seller = await syntheticSupplier();
    const at = new Date("2026-11-01T21:00:00.000Z");
    const previous = await syntheticPaidSale(buyer, "5.34", at);
    await service.recordOpeningBalances(socia.session.actor, randomUUID(), {
      sourceKey: "synthetic-mixed",
      entries: [
        { supplierId: buyer, sourceReference: "row-1", amount: "3.33" },
      ],
    });
    const origins = await loadFundingOrigins(db, buyer, at);
    const selection = { kind: "balance", amount: "5.00" } as const;
    for (const table of [
      "economic_sale_funding",
      "economic_line_complements",
      "credit_origins",
      "credit_applications",
      "economic_financing_cells",
    ] as const) {
      await failWrite(table, () =>
        withCoordinatedTransaction(db, async (tx) => {
          const sale = await saleWithLines(
            tx,
            [
              { seller, amount: "2.01" },
              { seller: buyer, amount: "3.99" },
            ],
            at,
            buyer,
          );
          return persistSaleFunding(tx, sale.id, selection, {
            amount: "0.67",
            method: "transfer",
          });
        }),
      );
      expect(await loadFundingOrigins(db, buyer, at)).toEqual(origins);
      expect(
        await db.selectFrom("economic_sales").select("id").execute(),
      ).toEqual([{ id: previous.id }]);
      expect(
        await db.selectFrom("credit_applications").selectAll().execute(),
      ).toEqual([]);
    }

    const { sale, result } = await withCoordinatedTransaction(
      db,
      async (tx) => {
        const sale = await saleWithLines(
          tx,
          [
            { seller, amount: "2.01" },
            { seller: buyer, amount: "3.99" },
          ],
          at,
          buyer,
        );
        await expect(captureSaleOrigins(tx, sale.id)).rejects.toThrow();
        const result = await persistSaleFunding(tx, sale.id, selection, {
          amount: "0.67",
          method: "transfer",
        });
        await captureSaleOrigins(tx, sale.id);
        return { sale, result };
      },
    );
    expect(quoteFunding(origins, sale.lines, selection)).toEqual(result);
    expect(
      result.applications.map(({ debit, benefit }) => [debit, benefit]),
    ).toEqual([
      ["3.33", "0.00"],
      ["1.67", "0.33"],
    ]);
    const saved = await db
      .selectFrom("economic_financing_cells as cell")
      .innerJoin(
        "credit_applications as application",
        "application.id",
        "cell.application_id",
      )
      .select([
        "application.origin_id as origin",
        "cell.line_id as line",
        "cell.debit",
        "cell.benefit",
      ])
      .where("cell.sale_id", "=", sale.id)
      .execute();
    expect(saved).toEqual(expect.arrayContaining(result.financing.cells));
    const complements = await db
      .selectFrom("economic_line_complements")
      .select(["line_id as line", "amount"])
      .where("sale_id", "=", sale.id)
      .orderBy("amount")
      .execute();
    const restored = reverseLine(
      result.origins,
      { cells: saved, external: complements, reversed: [] },
      sale.lines[0]!.id,
    );
    expect(restored.financing.reversed).toEqual([sale.lines[0]!.id]);
    expect(() =>
      reverseLine(restored.origins, restored.financing, sale.lines[0]!.id),
    ).toThrow("INVALID_REVERSAL");
    expect(
      (await loadFundingOrigins(db, buyer, at)).map((origin) => origin.money),
    ).toEqual(["1.00", "2.00"]);
  });

  it("rejects wrong sale medium, non-finite money, and duplicate active lines while preserving resales", async () => {
    const seller = await syntheticSupplier();
    const at = new Date();
    const first = await syntheticPaidSale(seller, "20.00", at);
    const source = await db
      .selectFrom("economic_sale_lines")
      .selectAll()
      .where("id", "=", first.lines[0]!.id)
      .executeTakeFirstOrThrow();
    await expect(
      db
        .insertInto("economic_sale_lines")
        .values({
          ...source,
          id: randomUUID(),
          ordinal: 2,
        })
        .execute(),
    ).rejects.toMatchObject({ code: "23505" });
    await expect(
      service.recordOpeningFund(socia.session.actor, randomUUID(), {
        cash: "NaN",
        transfer: "0.00",
      }),
    ).rejects.toMatchObject({ code: "INVALID_OPENING_FUND_AMOUNT" });
    await expect(
      sql`UPDATE credit_origins SET benefit_budget = 'NaN' WHERE id = ${first.credit.id}`.execute(
        db,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await withCoordinatedTransaction(db, async (tx) => {
      const next = await saleWithLines(
        tx,
        [{ seller, amount: "10.00" }],
        at,
        seller,
      );
      await expect(
        persistSaleFunding(
          tx,
          next.id,
          { kind: "external" },
          { amount: "10.00", method: null },
        ),
      ).rejects.toMatchObject({ code: "FUNDING_COMPLEMENT_MISMATCH" });
      await tx
        .updateTable("economic_sale_lines")
        .set({ active: false })
        .where("id", "=", source.id)
        .execute();
      await tx
        .updateTable("economic_sale_lines")
        .set({ item_id: source.item_id })
        .where("id", "=", next.lines[0]!.id)
        .execute();
    });
    expect(
      await db
        .selectFrom("economic_sale_lines")
        .select("active")
        .where("item_id", "=", source.item_id)
        .orderBy("active")
        .execute(),
    ).toEqual([{ active: false }, { active: true }]);
  });

  it("prevents buy/withdrawal-intent overlap and refuses destructive downgrade with history", async () => {
    const seller = await syntheticSupplier();
    await service.recordOpeningFund(socia.session.actor, randomUUID(), opening);
    const now = new Date();
    await db
      .insertInto("withdrawal_intents")
      .values({
        id: randomUUID(),
        supplier_id: seller,
        actor_staff_id: socia.session.actor.id,
        amount: "1.00",
        method: "cash",
        status: "uncertain",
        prepared_at: now,
        resolved_at: null,
        resolved_by_staff_id: null,
      })
      .execute();
    await expect(
      withCoordinatedTransaction(db, async (tx) => {
        const sale = await saleWithLines(
          tx,
          [{ seller, amount: "1.00" }],
          now,
          seller,
        );
        return persistSaleFunding(
          tx,
          sale.id,
          { kind: "price" },
          { amount: "1.00", method: "cash" },
        );
      }),
    ).rejects.toMatchObject({ code: "BALANCE_PROTECTED_BY_WITHDRAWAL" });
    const migrator = new Migrator({
      db,
      provider: new ApplicationMigrationProvider(),
      migrationTableName: "schema_migrations",
      migrationLockTableName: "schema_migration_lock",
    });
    const failed = await migrator.migrateTo("005_f03_inventory_product_name");
    expect(failed.error).toBeInstanceOf(Error);
    expect(
      await db.selectFrom("opening_fund").select("cash").execute(),
    ).toEqual([{ cash: "2000.00" }]);
    await runMigrations(runtime);
  });
});
