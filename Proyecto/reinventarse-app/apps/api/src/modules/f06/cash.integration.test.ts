import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DirectCash, Withdrawal } from "@reinventarse/contracts";
import { buildApp } from "../../app/build-app.js";
import { parseConfig } from "../../config.js";
import { createDatabase } from "../../database/connection.js";
import { requireLocalIntegrationDatabaseUrl } from "../../database/integration-url.js";
import { runMigrations } from "../../database/migrate.js";
import { EconomicService } from "../f04/application/economic-service.js";
import { AdminSessionService } from "../security/application/admin-session-service.js";

const databaseUrl = requireLocalIntegrationDatabaseUrl(
  process.env.TEST_DATABASE_URL,
);
const dedicated = new URL(databaseUrl).pathname === "/reinventarse_f06_test";
const port = "http://127.0.0.1:43119";
const secret = "synthetic-f06-only-secret-for-session-testing";

describe.skipIf(!dedicated)("F06 with isolated PostgreSQL and HTTP", () => {
  const config = (url: string) =>
    parseConfig({
      NODE_ENV: "test",
      DATABASE_URL: url,
      DATABASE_SSL_MODE: "disable",
      LOG_LEVEL: "silent",
    });
  const owner = createDatabase(config(databaseUrl));
  const restrictedUrl = new URL(databaseUrl);
  restrictedUrl.username = "f02_app";
  restrictedUrl.password = "f06-synthetic-restricted";
  const runtime = createDatabase(config(restrictedUrl.toString()));
  const db = owner.database;
  const identity = {
    verifyGoogleIdToken: async () => {
      throw new Error("Synthetic sessions only");
    },
    getUserByUid: async () => null,
    findGoogleUserByVerifiedEmail: async () => null,
  };
  const sessions = new AdminSessionService(db, identity, secret);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let origin: string;
  let clock = new Date();
  let dropKey: string | undefined;
  type Session = Awaited<ReturnType<typeof staff>>;
  let socia: Session;
  let employee: Session;
  let reader: Session;

  async function staff(role: "socia" | "empleada", capabilities: string[]) {
    const id = randomUUID();
    const email = `${id}@synthetic.invalid`;
    await db
      .insertInto("staff_accounts")
      .values({
        id,
        firebase_uid: id,
        email,
        email_normalized: email,
        display_name: "Persona de prueba",
        is_enabled: true,
        role,
        capabilities,
      })
      .execute();
    return sessions.create(
      { uid: id, email, displayName: null, authTime: new Date() },
      new Date(),
    );
  }
  function headers(who: Session, key: string = randomUUID()) {
    return {
      cookie: `rv_session=${who.token}`,
      origin: port,
      "x-csrf-token": who.session.csrfToken,
      "idempotency-key": key,
    };
  }
  function inject(url: string, who = employee, payload?: object, key?: string) {
    return app.inject({
      url: "/api/v1" + url,
      method: payload ? "POST" : "GET",
      ...(payload ? { payload } : {}),
      headers: headers(who, key),
    });
  }
  async function supplier(opening: string | null = "5000.00") {
    const id = randomUUID();
    await db
      .insertInto("suppliers")
      .values({
        id,
        name: "Proveedora de prueba",
        name_normalized: "proveedora de prueba",
        donation_consent: "unknown",
      })
      .execute();
    if (opening !== null)
      await new EconomicService(db).recordOpeningBalances(
        socia.session.actor,
        randomUUID(),
        {
          sourceKey: randomUUID(),
          entries: [
            { supplierId: id, sourceReference: randomUUID(), amount: opening },
          ],
        },
      );
    return id;
  }
  function prepare(
    id: string,
    amount = "1000.00",
    who = employee,
    key?: string,
  ) {
    return inject(
      `/supplier-accounts/${id}/withdrawals`,
      who,
      { amount, method: "cash" },
      key,
    );
  }
  function resolve(
    id: string,
    decision: string,
    who = employee,
    key?: string,
    note?: string,
  ) {
    return inject(
      `/withdrawals/${id}/resolution`,
      who,
      { decision, ...(note ? { note } : {}) },
      key,
    );
  }
  async function status(id: string, expected: number, who = employee) {
    const response = await inject(`/withdrawals/${id}`, who);
    expect(response.statusCode, response.body).toBe(expected);
    return response;
  }
  async function prepared(id: string, amount?: string) {
    const response = await prepare(id, amount);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<Withdrawal>();
  }
  async function cash(who = reader, filters = "") {
    const response = await inject(`/cash${filters}`, who);
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  }

  beforeAll(async () => {
    await runMigrations(owner);
    await sql`TRUNCATE digital_order_lines, digital_orders, withdrawal_events, economic_line_reversals, economic_corrections, economic_cash_movements,
      economic_financing_cells, credit_applications, withdrawal_intents, economic_line_complements,
      economic_sale_funding, credit_origins, economic_sale_lines, economic_sales,
      opening_balance_entries, opening_balance_batches, opening_fund`.execute(
      db,
    );
    await db
      .deleteFrom("idempotency_records")
      .where("scope", "like", "f06:%")
      .execute();
    await owner.pool
      .query(`GRANT SELECT, INSERT, UPDATE ON admin_sessions,staff_accounts TO f02_app;
      GRANT SELECT, UPDATE ON system_write_coordinator TO f02_app;`);
    socia = await staff("socia", []);
    employee = await staff("empleada", [
      "supplierPayout.manage",
      "sales.manage",
      "supplierAccount.read",
      "supplierAccount.statement",
      "cash.expense.manage",
      "cash.contribution.manage",
      "cash.transfer.manage",
    ]);
    reader = await staff("empleada", ["cash.read"]);
    clock = new Date();
    await db
      .insertInto("opening_fund")
      .values({
        singleton_id: 1,
        cash: "25000.00",
        transfer: "5000.00",
        recorded_at: clock,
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
        appOrigin: port,
        csrfSecret: secret,
        production: false,
        firebaseWebApiKey: "synthetic-key",
        firebaseWebAppId: "1:123456789:web:abcdef0123456789abcdef",
      },
      sales: { database: runtime.database, appOrigin: port },
      cashOperations: {
        database: runtime.database,
        appOrigin: port,
        clock: () => clock,
      },
    });
    app.addHook("onSend", (request, reply, payload, done) => {
      if (
        dropKey &&
        request.headers["idempotency-key"] === dropKey &&
        reply.statusCode === 200
      ) {
        dropKey = undefined;
        reply.raw.destroy();
      }
      done(null, payload);
    });
    origin = await app.listen({ host: "127.0.0.1", port: 0 });
  });
  afterAll(async () => {
    await app?.close();
    await runtime.close();
    await owner.close();
  });

  it("CP-150/388/411/412: protects before delivery, blocks concurrent preparation and purchase, then recovers a unique payout", async () => {
    const person = await supplier();
    const seller = await supplier(null);
    await db
      .insertInto("price_tariffs")
      .values({
        label: "Prueba F06",
        label_normalized: "prueba f06",
        price_cents: 120000,
      })
      .onConflict((clause) => clause.column("label").doNothing())
      .execute();
    const garment = await db
      .insertInto("inventory_items")
      .values({
        id: randomUUID(),
        supplier_id: seller,
        tariff_label: "Prueba F06",
        product_name: "Prenda de prueba",
        status: "available",
      })
      .returning("code")
      .executeTakeFirstOrThrow();
    const key = randomUUID();
    const before = await cash();
    const first = await prepare(person, "1000.00", employee, key);
    expect(first.statusCode, first.body).toBe(200);
    const intent = first.json<Withdrawal>();
    expect(intent).toMatchObject({ status: "protected", mayDeliver: true });
    expect(
      (await prepare(person, "1000.00", employee, key)).json(),
    ).toMatchObject({ id: intent.id, mayDeliver: false });
    expect((await prepare(person)).statusCode).toBe(409);
    const protectedQuote = await inject("/sales/quote", employee, {
      codes: [garment.code],
      funding: { kind: "price", supplierId: person },
    });
    expect(protectedQuote.statusCode).toBe(409);
    expect(protectedQuote.json()).toMatchObject({
      error: {
        code: "BALANCE_PROTECTED_BY_WITHDRAWAL",
        message:
          "La proveedora seleccionada tiene un retiro pendiente de resolución. No es posible utilizar su saldo hasta que se resuelva.",
      },
    });
    expect(
      (await inject(`/sales/buyers/${person}/balance`)).json(),
    ).toMatchObject({
      balance: "5000.00",
      protectedByWithdrawal: true,
    });
    expect((await inject(`/supplier-accounts/${person}`)).json()).toMatchObject(
      {
        id: person,
        name: "Proveedora de prueba",
      },
    );
    expect(
      (await inject(`/supplier-accounts/${person}`, reader)).statusCode,
    ).toBe(403);
    expect((await cash()).cash).toBe(before.cash);
    expect((await status(intent.id, 200)).json()).toMatchObject({
      status: "protected",
      mayDeliver: false,
      applications: [],
    });
    const resolution = randomUUID();
    dropKey = resolution;
    await expect(
      fetch(`${origin}/api/v1/withdrawals/${intent.id}/resolution`, {
        method: "POST",
        headers: {
          ...headers(employee, resolution),
          "content-type": "application/json",
        },
        body: JSON.stringify({ decision: "delivered" }),
      }),
    ).rejects.toThrow();
    expect((await status(intent.id, 200, reader)).json()).toMatchObject({
      status: "confirmed",
      mayDeliver: false,
      applications: [{ amount: "1000.00" }],
    });
    expect((await status(intent.id, 200, reader)).json()).not.toHaveProperty(
      "resolution",
    );
    expect(
      (await inject(`/sales/buyers/${person}/balance`)).json(),
    ).toMatchObject({
      balance: "4000.00",
      protectedByWithdrawal: false,
    });
    expect(
      (await resolve(intent.id, "delivered", employee, resolution)).statusCode,
    ).toBe(200);
    expect((await resolve(intent.id, "delivered")).statusCode).toBe(200);
    expect((await resolve(intent.id, "not-delivered")).statusCode).toBe(409);
    const { rows } = await sql<{
      count: number;
    }>`SELECT count(*)::int FROM economic_cash_movements WHERE withdrawal_id = ${intent.id}`.execute(
      db,
    );
    expect(rows[0]?.count).toBe(1);
    const statement = await inject(`/supplier-accounts/${person}/statement`);
    expect(statement.json()).toMatchObject({
      reconciled: true,
      origins: [{ withdrawn: "1000.00", remaining: "4000.00" }],
    });
    expect((await cash()).cash).toBe("24000.00");
  });

  it("CP-388/413/414: preserves protection during concurrent attempts and expiry, honours revocation and requires Socia on uncertainty", async () => {
    const person = await supplier("2000.00");
    expect((await prepare(person, "2000.01")).json()).toMatchObject({
      error: { code: "INSUFFICIENT_ELIGIBLE" },
    });
    const competed = await Promise.all([prepare(person), prepare(person)]);
    expect(competed.map(({ statusCode }) => statusCode).sort()).toEqual([
      200, 409,
    ]);
    const record = competed
      .find((response) => response.statusCode === 200)!
      .json<Withdrawal>();
    clock = new Date(Date.parse(record.deliveryUntil) + 1000);
    expect((await status(record.id, 200)).json()).toMatchObject({
      status: "protected",
      mayDeliver: false,
    });
    const delegate = await staff("empleada", ["supplierPayout.manage"]);
    await db
      .updateTable("staff_accounts")
      .set({ capabilities: [] })
      .where("id", "=", delegate.session.actor.id)
      .execute();
    expect(
      (await resolve(record.id, "not-delivered", delegate)).statusCode,
    ).toBe(403);
    expect((await resolve(record.id, "uncertain")).json()).toMatchObject({
      status: "uncertain",
    });
    expect((await resolve(record.id, "not-delivered")).statusCode).toBe(409);
    expect((await resolve(record.id, "not-delivered", socia)).statusCode).toBe(
      409,
    );
    expect((await prepare(person)).statusCode).toBe(409);
    expect(
      (
        await resolve(
          record.id,
          "not-delivered",
          socia,
          undefined,
          "Comprobó que no se entregó",
        )
      ).json(),
    ).toMatchObject({ status: "cancelled" });
    expect((await status(record.id, 200)).json()).toMatchObject({
      status: "cancelled",
      resolvedAt: expect.any(String),
      resolution: {
        actorName: "Persona de prueba",
        note: "Comprobó que no se entregó",
      },
      applications: [],
    });
    const next = await prepared(person);
    expect((await resolve(next.id, "not-delivered")).json()).toMatchObject({
      status: "cancelled",
    });
    expect((await cash()).cash).toBe("24000.00");
    expect((await inject(`/withdrawals/${record.id}`, reader)).statusCode).toBe(
      404,
    );
  });

  it("CP-182–198/204/207: classifies direct cash operations, keeps transfers neutral and enforces role separation", async () => {
    const partnerId = socia.session.actor.id;
    const operations: DirectCash[] = [
      {
        kind: "expense",
        amount: "500.00",
        method: "cash",
        concept: "Insumos de prueba",
      },
      {
        kind: "contribution",
        amount: "2000.00",
        method: "transfer",
        partnerId,
      },
      { kind: "partner-payout", amount: "1000.00", method: "cash", partnerId },
      {
        kind: "internal-transfer",
        amount: "700.00",
        method: "cash",
        destination: "transfer",
      },
    ];
    for (const input of operations) {
      const who = input.kind === "partner-payout" ? socia : employee;
      expect((await inject("/cash/operations", reader, input)).statusCode).toBe(
        403,
      );
      if (input.kind === "partner-payout")
        expect(
          (await inject("/cash/operations", employee, input)).statusCode,
        ).toBe(403);
      const key = randomUUID();
      const first = await inject("/cash/operations", who, input, key);
      expect(first.statusCode, first.body).toBe(200);
      expect(
        (await inject("/cash/operations", who, input, key)).json(),
      ).toEqual(first.json());
      expect(
        (await inject("/cash/operations/attempt", who, undefined, key)).json(),
      ).toEqual(first.json());
      expect(
        (
          await inject(
            "/cash/operations",
            who,
            { ...input, amount: "50.00" },
            key,
          )
        ).statusCode,
      ).toBe(409);
    }
    const sameFund = {
      kind: "internal-transfer",
      amount: "1.00",
      method: "cash",
      destination: "cash",
    };
    expect(
      (await inject("/cash/operations", employee, sameFund)).statusCode,
    ).toBe(422);
    expect(await cash()).toMatchObject({
      cash: "21800.00",
      transfer: "7700.00",
      total: "29500.00",
      cashIn: "2000.00",
      cashOut: "2500.00",
    });
    expect((await cash(reader, "?kind=partner-payout")).items).toEqual(
      (await cash(socia, "?kind=partner-payout")).items,
    );
    expect(
      (await cash(reader, "?kind=internal-transfer&method=transfer")).items,
    ).toMatchObject([
      { kind: "internal-transfer", amount: "700.00", destination: "transfer" },
    ]);
    const localDay = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "America/Argentina/Cordoba",
    }).format(clock);
    const cutoff = `?kind=expense&method=cash&from=${localDay}&to=${localDay}`;
    const flow = { total: "0.00", cash: "0.00", transfer: "0.00" };
    const summary = await inject("/cash/summary?pageSize=10", reader);
    expect(summary.statusCode, summary.body).toBe(200);
    expect(summary.json()).toMatchObject({
      income: { ...flow, total: "2000.00", transfer: "2000.00" },
      expense: { ...flow, total: "2500.00", cash: "2500.00" },
      difference: "-500.00",
      movements: (await cash(reader)).items.length,
    });
    expect((await inject("/cash/summary?kind=internal-transfer&method=transfer", reader)).json())
      .toEqual({ movements: 1, income: flow, expense: flow, difference: "0.00" });
    const filtered = await cash(reader, `${cutoff}&minimumAmount=500.00`);
    expect(filtered.items).toMatchObject([
      { kind: "expense", amount: "-500.00" },
    ]);
    const movement = filtered.items[0]!;
    expect((await inject(`/cash/summary${cutoff}&minimumAmount=500.00&after=${movement.id}&q=${movement.id.slice(0, 8)}`, reader)).json())
      .toEqual({
        movements: 1, income: flow,
        expense: { ...flow, total: "500.00", cash: "500.00" }, difference: "-500.00",
      });
    expect((await inject(`/cash/summary${cutoff}&minimumAmount=500.01`, reader)).json())
      .toEqual({ movements: 0, income: flow, expense: flow, difference: "0.00" });
    expect(await cash(reader, `${cutoff}&minimumAmount=500.01`)).toMatchObject({
      items: [],
      cash: filtered.cash,
      transfer: filtered.transfer,
      total: filtered.total,
    });
    expect(
      (await cash(reader, "?kind=internal-transfer&minimumAmount=700.00"))
        .items,
    ).toMatchObject([{ amount: "700.00" }]);
    expect((await inject("/cash?minimumAmount=-0.01", reader)).statusCode).toBe(
      400,
    );
    const invalid = await inject("/cash?from=2026-11-21&to=2026-11-20", reader);
    expect(invalid.statusCode).toBe(422);
    expect(invalid.json()).toMatchObject({
      error: { code: "CASH_INVALID_PERIOD" },
    });
    expect(await cash()).toMatchObject({ cash: "21800.00", total: "29500.00" });
    await expect(
      runtime.pool.query("DELETE FROM withdrawal_events"),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("CP-151/153/156: withdraws FIFO over the arrival balance and newly eligible origins at the inclusive boundary", async () => {
    const ownerId = await supplier("3000.00");
    const label = randomUUID();
    await db
      .insertInto("price_tariffs")
      .values({ label, label_normalized: label, price_cents: 400000 })
      .execute();
    const items = await db
      .insertInto("inventory_items")
      .values(
        [1, 2].map(() => ({
          id: randomUUID(),
          supplier_id: ownerId,
          tariff_label: label,
          product_name: "Prenda de prueba",
          status: "available" as const,
        })),
      )
      .returning("code")
      .execute();
    const codes = items.map((item) => item.code);
    const funding = { kind: "external" };
    const quote = await inject("/sales/quote", employee, { codes, funding });
    expect(quote.statusCode, quote.body).toBe(200);
    const sale = await inject("/sales", employee, {
      codes,
      funding,
      revision: quote.json().revision,
      external: { amount: "8000.00", method: "cash" },
    });
    expect(sale.statusCode, sale.body).toBe(200);
    const credits = await db
      .selectFrom("credit_origins")
      .select(["id", "sale_line_id"])
      .where("supplier_id", "=", ownerId)
      .orderBy("fifo_ordinal")
      .execute();
    const boundary = new Date(Date.now() - 50);
    // Only the disposable fixture is advanced to the eligibility boundary.
    await db
      .updateTable("credit_origins")
      .set({ withdrawal_at: boundary })
      .where("id", "=", credits[1]!.id)
      .execute();
    clock = new Date(boundary.getTime() - 1);
    expect((await prepare(ownerId, "4500.00")).json()).toMatchObject({
      error: { code: "INSUFFICIENT_ELIGIBLE" },
    });
    clock = boundary;
    const record = await prepared(ownerId, "4500.00");
    const confirmed = await resolve(record.id, "delivered");
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect(confirmed.json()).toMatchObject({
      applications: [
        { originId: credits[0]!.id, amount: "3000.00" },
        { originId: credits[1]!.id, amount: "1500.00" },
      ],
    });
    expect(
      (await inject(`/supplier-accounts/${ownerId}/balance`)).json(),
    ).toMatchObject({
      balance: "2500.00",
      eligible: "500.00",
      waiting: "2000.00",
      power: "3000.00",
    });
    expect(
      (await inject(`/supplier-accounts/${ownerId}/statement`)).json(),
    ).toMatchObject({ reconciled: true });
    const summary = await inject(
      `/supplier-accounts/${ownerId}/movements/summary?kind=withdrawal&q=${record.id}`,
    );
    expect(summary.statusCode, summary.body).toBe(200);
    expect(summary.json()).toMatchObject({ movements: 1, withdrawals: "4500.00" });
  });

  it("keeps the intention protected when the cash write fails, then completes exactly once", async () => {
    const person = await supplier();
    const record = await prepared(person);
    const before = await cash();
    await sql`CREATE FUNCTION f06_test_stop_cash() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic write failure'; END $$;
      CREATE TRIGGER f06_test_stop_cash BEFORE INSERT ON economic_cash_movements
        FOR EACH ROW EXECUTE FUNCTION f06_test_stop_cash()`.execute(db);
    const key = randomUUID();
    try {
      expect(
        (await resolve(record.id, "delivered", employee, key)).statusCode,
      ).toBe(500);
    } finally {
      await sql`DROP TRIGGER f06_test_stop_cash ON economic_cash_movements; DROP FUNCTION f06_test_stop_cash()`.execute(
        db,
      );
    }
    expect((await status(record.id, 200)).json()).toMatchObject({
      status: "protected",
      applications: [],
    });
    expect((await cash()).total).toBe(before.total);
    expect(
      (await resolve(record.id, "delivered", employee, key)).json(),
    ).toMatchObject({ status: "confirmed" });
    expect(
      (await resolve(record.id, "delivered", employee, key)).json(),
    ).toMatchObject({ status: "confirmed" });
    expect(
      (await cash(reader, "?kind=withdrawal")).items.filter(
        (item: { withdrawalId: string }) => item.withdrawalId === record.id,
      ),
    ).toHaveLength(1);
  });
});
