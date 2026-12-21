import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StaffCapability } from "@reinventarse/contracts";
import { buildApp } from "../../app/build-app.js";
import { parseConfig } from "../../config.js";
import { createDatabase } from "../../database/connection.js";
import { runMigrations } from "../../database/migrate.js";
import { initialBenefit, share, sumMoney } from "../f04/domain/money.js";
import { boundaries } from "../f04/domain/time.js";
import { readCash } from "../f05/application/account-queries.js";
import { AdminSessionService } from "../security/application/admin-session-service.js";
import { readReportSnapshot } from "./report-snapshot.js";
import { aggregateInventory } from "./inventory-report.js";

const testUrl = process.env.F08_TEST_DATABASE_URL;
const fixedNow = "2026-11-30T15:00:00Z";
const origin = "http://127.0.0.1:43123";
const secret = "f08-isolated-integration-session-secret";
const identity = {
  verifyGoogleIdToken: async () => {
    throw new Error("Synthetic sessions only");
  },
  getUserByUid: async () => null,
  findGoogleUserByVerifiedEmail: async () => null,
};

describe.skipIf(!testUrl)("F08 reportes con PostgreSQL restringido", () => {
  const url = new URL(
    testUrl ?? "postgresql://reinventarse@127.0.0.1/reinventarse_f08_test",
  );
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hostname !== "127.0.0.1" ||
    url.pathname !== "/reinventarse_f08_test" ||
    url.username !== "reinventarse" ||
    url.search ||
    url.hash
  ) {
    throw new Error("F08 requiere una base local descartable dedicada.");
  }
  const connect = (url: URL) =>
    createDatabase(
      parseConfig({
        NODE_ENV: "test",
        DATABASE_URL: url.toString(),
        DATABASE_SSL_MODE: "disable",
      }),
    );
  const owner = connect(url);
  const db = owner.database;
  const appUrl = new URL(url);
  appUrl.username = "f02_app";
  appUrl.password = "f08-restricted-test";
  const runtime = connect(appUrl);
  const sessions = new AdminSessionService(db, identity, secret);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let clock = new Date(fixedNow);
  let staffId: string;
  let socia: string;
  let employee: string;
  let limited: string;
  let sellerA: string;
  let sellerB: string;
  let changesSeller: string;
  let eligibilitySeller: string;
  let category1: string;
  let category2: string;
  let renamedFirst: string;
  let client = 0;
  let analyticsFails = false;
  let analyticsHasData = true;

  async function staff(
    role: "socia" | "empleada",
    capabilities: StaffCapability[],
  ) {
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
        capabilities,
        is_enabled: true,
      })
      .execute();
    const session = await sessions.create(
      {
        uid: id,
        email,
        displayName: null,
        authTime: new Date(),
      },
      new Date(),
    );
    return { id, token: session.token };
  }

  async function supplier(name: string, archived = false) {
    const id = randomUUID();
    await db
      .insertInto("suppliers")
      .values({
        id,
        name,
        name_normalized: name.toLowerCase(),
        donation_consent: "unknown",
        archived_at: archived ? new Date(fixedNow) : null,
        email: "contacto@synthetic.invalid",
      })
      .execute();
    return id;
  }

  async function category(name: string) {
    const id = randomUUID();
    await db
      .insertInto("inventory_categories")
      .values({
        id,
        name,
        name_normalized: name.toLowerCase(),
        is_active: true,
        created_at: new Date(fixedNow),
        updated_at: new Date(fixedNow),
      })
      .execute();
    return id;
  }

  async function item(
    supplierId: string,
    options: {
      categoryId?: string | null;
      status?: "available" | "sold" | "donated";
      receivedOn?: string | null;
    } = {},
  ) {
    const id = randomUUID();
    await db
      .insertInto("inventory_items")
      .values({
        id,
        supplier_id: supplierId,
        tariff_label: "Prueba",
        category_id: options.categoryId ?? null,
        received_on: options.receivedOn ?? null,
        status: options.status ?? "available",
      })
      .execute();
    return id;
  }

  async function opening(supplierId: string, amount: string | null) {
    const batch = randomUUID();
    const entry = randomUUID();
    const id = randomUUID();
    await db
      .insertInto("opening_balance_batches")
      .values({
        id: batch,
        source_key: batch,
        actor_staff_id: staffId,
        recorded_at: new Date(fixedNow),
      })
      .execute();
    await db
      .insertInto("opening_balance_entries")
      .values({
        id: entry,
        batch_id: batch,
        supplier_id: supplierId,
        source_reference: "SINTETICO",
        amount,
      })
      .execute();
    if (amount !== null && amount !== "0.00") {
      await db
        .insertInto("credit_origins")
        .values({
          id,
          supplier_id: supplierId,
          opening_entry_id: entry,
          sale_line_id: null,
          factor_numerator: 1,
          factor_denominator: 1,
          initial_amount: amount,
          remaining_amount: amount,
          benefit_budget: "0.00",
          withdrawal_at: null,
        })
        .execute();
    }
    return id;
  }

  async function sale(
    at: string,
    lines: {
      supplierId: string;
      price: string;
      categoryName?: "C1" | "C2";
      base?: string;
      active?: boolean;
    }[],
    options: {
      method?: "cash" | "transfer";
      funding?: {
        buyer: string;
        originId: string;
        debit: string;
        benefit: string;
        allocated: string;
      };
      actual?: string;
    } = {},
  ) {
    const id = randomUUID();
    const date = new Date(at);
    const method = options.method ?? "cash";
    const funding = options.funding;
    const allocated =
      funding?.allocated ?? sumMoney(lines.map(({ price }) => price));
    await db
      .insertInto("economic_sales")
      .values({
        id,
        actor_staff_id: staffId,
        registered_at: date,
        conditions_version: 1,
        buyer_supplier_id: funding?.buyer ?? null,
      })
      .execute();
    await db
      .insertInto("economic_sale_funding")
      .values({
        sale_id: id,
        algorithm: "f00-budget-v2",
        external_amount: allocated,
        external_method: allocated === "0.00" ? null : method,
      })
      .execute();
    const records = [];
    for (const [index, line] of lines.entries()) {
      const lineId = randomUUID();
      const originId = randomUUID();
      const active = line.active ?? true;
      const itemId = await item(line.supplierId, {
        status: active ? "sold" : "available",
        categoryId:
          line.categoryName === "C1"
            ? category1
            : line.categoryName === "C2"
              ? category2
              : null,
      });
      await db
        .insertInto("economic_sale_lines")
        .values({
          id: lineId,
          sale_id: id,
          ordinal: index + 1,
          item_id: itemId,
          supplier_id: line.supplierId,
          base_price: line.base ?? line.price,
          discount_bps: 0,
          campaign_id: null,
          final_price: line.price,
          active,
          category_name: line.categoryName ?? null,
        })
        .execute();
      await db
        .insertInto("economic_line_complements")
        .values({
          line_id: lineId,
          sale_id: id,
          amount: funding?.allocated ?? line.price,
        })
        .execute();
      if (active) {
        const amount = share(line.price).owner;
        await db
          .insertInto("credit_origins")
          .values({
            id: originId,
            supplier_id: line.supplierId,
            sale_line_id: lineId,
            opening_entry_id: null,
            factor_numerator: 6000,
            factor_denominator: 5000,
            initial_amount: amount,
            remaining_amount: amount,
            benefit_budget: initialBenefit(amount, "6000", "5000"),
            withdrawal_at: new Date(boundaries(date.toISOString()).withdrawal!),
          })
          .execute();
      }
      records.push({ lineId, originId });
    }
    if (funding) {
      const applicationId = randomUUID();
      await db
        .insertInto("credit_applications")
        .values({
          id: applicationId,
          sale_id: id,
          origin_id: funding.originId,
          withdrawal_id: null,
          debit: funding.debit,
          benefit: funding.benefit,
          benefit_removed: "0.00",
        })
        .execute();
      await db
        .insertInto("economic_financing_cells")
        .values({
          application_id: applicationId,
          sale_id: id,
          line_id: records[0]!.lineId,
          debit: funding.debit,
          benefit: funding.benefit,
        })
        .execute();
      await db
        .updateTable("credit_origins")
        .set({
          remaining_amount: "0.00",
          purchased_amount: funding.debit,
          benefit_applied: funding.benefit,
        })
        .where("id", "=", funding.originId)
        .execute();
    }
    const actual = options.actual ?? allocated;
    if (actual !== "0.00") {
      await db
        .insertInto("economic_cash_movements")
        .values({
          id: randomUUID(),
          sale_id: id,
          withdrawal_id: null,
          amount: actual,
          method,
          recorded_at: date,
          actor_staff_id: staffId,
          direct_kind: null,
          destination_method: null,
          concept: null,
          partner_staff_id: null,
          partner_name: null,
        })
        .execute();
    }
    return { id, ...records[0]! };
  }

  async function correction(
    lineId: string,
    kind: "void" | "price" | "exchange",
    data: Record<string, unknown>,
  ) {
    const id = randomUUID();
    await db
      .insertInto("economic_corrections")
      .values({
        id,
        sale_line_id: lineId,
        withdrawal_id: null,
        opening_entry_id: null,
        kind,
        supersedes_id: null,
        reason: "Caso sintético",
        before_state: {},
        after_state: { data },
        recorded_at: new Date(fixedNow),
        actor_staff_id: staffId,
      })
      .execute();
    if (kind !== "price")
      await db
        .insertInto("economic_line_reversals")
        .values({ line_id: lineId, correction_id: id })
        .execute();
  }

  async function withdraw(originId: string) {
    const withdrawalId = randomUUID();
    const at = new Date("2026-11-20T18:00:00Z");
    await db
      .insertInto("withdrawal_intents")
      .values({
        id: withdrawalId,
        supplier_id: sellerA,
        actor_staff_id: staffId,
        amount: "1000.00",
        method: "cash",
        status: "confirmed",
        prepared_at: at,
        resolved_at: at,
        resolved_by_staff_id: staffId,
      })
      .execute();
    await db
      .insertInto("credit_applications")
      .values({
        id: randomUUID(),
        origin_id: originId,
        sale_id: null,
        withdrawal_id: withdrawalId,
        debit: "1000.00",
        benefit: "0.00",
        benefit_removed: "0.00",
      })
      .execute();
    await db
      .updateTable("credit_origins")
      .set({
        withdrawn_amount: "1000.00",
        remaining_amount: "4000.00",
      })
      .where("id", "=", originId)
      .execute();
    await db
      .insertInto("economic_cash_movements")
      .values({
        id: randomUUID(),
        sale_id: null,
        withdrawal_id: withdrawalId,
        amount: "1000.00",
        method: "cash",
        recorded_at: at,
        actor_staff_id: staffId,
        direct_kind: null,
        destination_method: null,
        concept: null,
        partner_staff_id: null,
        partner_name: null,
      })
      .execute();
  }

  async function direct(
    kind: "expense" | "contribution" | "partner-payout" | "internal-transfer",
    amount: string,
  ) {
    const partner = kind === "contribution" || kind === "partner-payout";
    await db
      .insertInto("economic_cash_movements")
      .values({
        id: randomUUID(),
        sale_id: null,
        withdrawal_id: null,
        amount,
        method: "cash",
        recorded_at: new Date("2026-11-20T18:00:00Z"),
        actor_staff_id: staffId,
        direct_kind: kind,
        destination_method: kind === "internal-transfer" ? "transfer" : null,
        concept: kind === "expense" ? "Concepto sintético" : null,
        partner_staff_id: partner ? staffId : null,
        partner_name: partner ? "Socia sintética" : null,
      })
      .execute();
  }

  beforeAll(async () => {
    const {
      rows: [state],
    } = await sql<{ existing: boolean }>`
      SELECT to_regclass('public.schema_migrations') IS NOT NULL AS existing
    `.execute(db);
    if (state?.existing)
      throw new Error(
        "F08 requiere una base sintética vacía para este ensayo.",
      );
    await sql`CREATE ROLE f02_app LOGIN PASSWORD 'f08-restricted-test'`.execute(
      db,
    );
    await runMigrations(owner);
    await sql`GRANT SELECT, INSERT, UPDATE ON admin_sessions, staff_accounts TO f02_app`.execute(
      db,
    );

    const admin = await staff("socia", []);
    staffId = admin.id;
    socia = admin.token;
    employee = (
      await staff("empleada", ["cash.read", "inventory.manage", "sales.manage"])
    ).token;
    limited = (await staff("empleada", [])).token;
    sellerA = await supplier("A sintética", true);
    sellerB = await supplier("B sintética");
    changesSeller = await supplier("Cambios sintéticos");
    eligibilitySeller = await supplier("Plazos sintéticos");
    category1 = await category("C1");
    category2 = await category("C2");
    await db
      .insertInto("opening_fund")
      .values({
        singleton_id: 1,
        cash: "10000.00",
        transfer: "0.00",
        recorded_at: new Date("2025-01-01T03:00:00Z"),
        actor_staff_id: staffId,
      })
      .execute();
    const openingId = await opening(sellerA, "5000.00");
    const { originId } = await sale("2025-10-01T15:00:00Z", [
      { supplierId: sellerA, price: "5000.00" },
    ]);
    await sale("2025-11-01T21:00:00Z", [
      { supplierId: eligibilitySeller, price: "10000.00" },
    ]);
    await sale("2026-11-11T02:59:59Z", [
      { supplierId: sellerA, price: "1000.00", categoryName: "C1" },
      { supplierId: sellerB, price: "1000.00", categoryName: "C1" },
    ]);
    await sale(
      "2026-11-11T03:00:00Z",
      [{ supplierId: sellerB, price: "5000.00", categoryName: "C2" }],
      {
        method: "transfer",
        funding: {
          buyer: sellerA,
          originId,
          debit: "2500.00",
          benefit: "500.00",
          allocated: "2000.00",
        },
      },
    );
    const voided = await sale(
      "2026-11-12T15:00:00Z",
      [
        {
          supplierId: sellerB,
          price: "9000.00",
          categoryName: "C2",
          active: false,
        },
      ],
      { actual: "0.00" },
    );
    await correction(voided.lineId, "void", { active: false });
    const corrected = await sale("2026-11-17T15:00:00Z", [
      {
        supplierId: sellerA,
        price: "1500.00",
        base: "2000.00",
        categoryName: "C1",
      },
    ]);
    await correction(corrected.lineId, "price", {
      amount: "1500.00",
      cashAmount: "1500.00",
    });
    await sale("2026-11-18T15:00:00Z", [
      { supplierId: sellerB, price: "6000.00", categoryName: "C2" },
    ]);
    await sale("2026-12-15T15:00:00Z", [
      { supplierId: sellerA, price: "2500.00" },
    ]);
    await sale("2027-11-16T15:00:00Z", [
      { supplierId: sellerA, price: "3000.00", categoryName: "C1" },
    ]);
    const original = await sale("2024-11-04T15:00:00Z", [
      { supplierId: changesSeller, price: "2500.00", active: false },
    ]);
    const replacement = await sale(
      "2024-11-07T15:00:00Z",
      [{ supplierId: changesSeller, price: "2000.00" }],
      { actual: "0.00" },
    );
    await correction(original.lineId, "exchange", {
      saleId: replacement.id,
      lineId: replacement.lineId,
      retained: "500.00",
    });

    renamedFirst = "C1 renombrada";
    await db
      .updateTable("inventory_categories")
      .set({ name: renamedFirst, name_normalized: "c1 renombrada" })
      .where("id", "=", category1)
      .execute();
    for (const receivedOn of ["2024-11-29", "2024-11-30", null]) {
      await item(sellerB, { categoryId: category1, receivedOn });
    }
    await item(sellerB, { status: "donated" });
    await withdraw(openingId);
    await direct("contribution", "2000.00");
    await direct("expense", "500.00");
    await direct("partner-payout", "1000.00");
    await direct("internal-transfer", "800.00");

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
        firebaseWebApiKey: "synthetic",
        firebaseWebAppId: "synthetic",
      },
      cashOperations: {
        database: runtime.database,
        appOrigin: origin,
        clock: () => clock,
      },
      f03: { database: runtime.database, appOrigin: origin, mediaStore: null },
      sales: { database: runtime.database, appOrigin: origin },
      orders: { database: runtime.database, appOrigin: origin, accepting: false, linkSecret: secret },
      catalogAnalytics: {
        availableFrom: "2026-11-01",
        read: async (_range, comparison) => {
          if (analyticsFails)
            throw new Error("Analytics fixture temporarily unavailable");
          return analyticsHasData
            ? {
                visits: 12,
                views: 31,
                previous: comparison
                  ? { from: comparison.startDate, to: comparison.endDate, visits: 2, views: 3 }
                  : null,
                timeline: [],
                items: [{ id: sellerA, views: 9 }],
                itemsTruncated: false,
              }
            : { visits: 0, views: 0, previous: null, timeline: [], items: [], itemsTruncated: false };
        },
      },
    });
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all([owner.close(), runtime.close()]);
  });

  async function request(path: string, token?: string, accept?: string) {
    return app.inject({
      url: "/api/v1/reports/" + path,
      remoteAddress: `127.0.0.${2 + (client++ % 200)}`,
      headers: {
        ...(token ? { cookie: "rv_session=" + token } : {}),
        ...(accept ? { accept } : {}),
      },
    });
  }
  async function report(path: string, token = socia) {
    const reply = await request(path, token);
    expect(reply.statusCode, reply.body).toBe(200);
    return reply.json();
  }

  it("protects Inicio and reconciles each sales window with Reportes", async () => {
    const requestHome = (token?: string) => app.inject({
      url: "/api/v1/management/home",
      headers: token ? { cookie: "rv_session=" + token } : {},
    });
    expect((await requestHome()).statusCode).toBe(401);
    expect((await requestHome(employee)).statusCode).toBe(403);
    expect((await requestHome(limited)).statusCode).toBe(403);
    const response = await requestHome(socia);
    expect(response.statusCode, response.body).toBe(200);
    const dashboard = response.json<import("@reinventarse/contracts").ManagementHome>();
    expect(dashboard.salesByDay).toHaveLength(30);
    expect(dashboard.salesByDay[0]?.day).toBe("2026-11-01");
    expect(dashboard.salesByDay.at(-1)?.day).toBe("2026-11-30");
    expect(dashboard.salesByDay).toContainEqual({ day: "2026-11-01", amount: "0.00", count: 0 });
    expect(dashboard.recentSales).toHaveLength(5);
    expect(new Set(dashboard.recentSales.map(({ id }) => id)).size).toBe(5);
    const recentDates = dashboard.recentSales.map(({ registeredAt }) => registeredAt);
    expect(recentDates).toEqual([...recentDates].sort().reverse());
    for (const days of [7, 15, 30]) {
      const points = dashboard.salesByDay.slice(-days);
      const { data } = await report(`sales?unit=custom&from=${points[0]!.day}&to=${dashboard.today}`);
      expect(points.reduce((sum, point) => sum + point.count, 0)).toBe(data.first.total.sales);
      expect(points.reduce((sum, point) => sum + BigInt(point.amount.replace(".", "")), 0n))
        .toBe(BigInt(data.first.total.sold.replace(".", "")));
    }
  });

  it.each([
    [
      "day&from=2026-11-10&compareFrom=2026-11-11",
      "2000.00",
      2,
      "5000.00",
      1,
      "3000.00",
      -1,
    ],
    [
      "week&from=2026-11-10&compareFrom=2026-11-17",
      "7000.00",
      3,
      "7500.00",
      2,
      "500.00",
      -1,
    ],
    [
      "month&from=2026-11-01&compareFrom=2026-12-01",
      "14500.00",
      5,
      "2500.00",
      1,
      "-12000.00",
      -4,
    ],
    [
      "year&from=2026-01-01&compareFrom=2027-01-01",
      "17000.00",
      6,
      "3000.00",
      1,
      "-14000.00",
      -5,
    ],
    [
      "custom&from=2026-11-09&to=2026-11-13&compareFrom=2026-11-16&compareTo=2026-12-16",
      "7000.00",
      3,
      "10000.00",
      3,
      "3000.00",
      0,
    ],
  ])(
    "compara ventas por %s",
    async (
      query,
      first,
      firstUnits,
      second,
      secondUnits,
      delta,
      deltaUnits,
    ) => {
      const { data, snapshot } = await report("sales?unit=" + query);
      expect(data).toMatchObject({
        first: { total: { sold: first, units: firstUnits } },
        second: { total: { sold: second, units: secondUnits } },
        difference: { sold: delta, units: deltaUnits },
      });
      expect(snapshot).toMatchObject({
        currency: "ARS",
        source: "postgresql",
        zone: "America/Argentina/Cordoba",
      });
      expect(snapshot.revision).toContain(":");
    },
  );

  it("mantiene la clasificación histórica, distintos rankings, atribución por línea y financiación mixta", async () => {
    const month = "sales?unit=month&from=2026-11-01";
    const {
      data: { first },
    } = await report(month);
    expect(first.total).toMatchObject({
      sales: 4,
      units: 5,
      sold: "14500.00",
      balanceUsed: "2500.00",
      benefit: "500.00",
      cashAllocated: "9500.00",
      transferAllocated: "2000.00",
    });
    expect(first.categories).toEqual([
      { key: "category:C1", label: "C1", units: 3, sold: "3500.00" },
      { key: "category:C2", label: "C2", units: 2, sold: "11000.00" },
    ]);
    expect(first.categoryKeysByAmount).toEqual(["category:C2", "category:C1"]);
    expect(first.suppliers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: sellerA, units: 2, sold: "2500.00" }),
        expect.objectContaining({ id: sellerB, units: 3, sold: "12000.00" }),
      ]),
    );
    const filtered = await report(
      month + "&category=category%3AC1&supplierId=" + sellerB,
    );
    expect(filtered.data.first.total).toMatchObject({
      sold: "1000.00",
      units: 1,
      sales: 1,
    });
    const mixed = await report(month + "&payment=balance");
    expect(mixed.data.first.total).toMatchObject({
      sold: "5000.00",
      units: 1,
      transferAllocated: "2000.00",
    });
    const empty = await report("sales?unit=month&from=2026-01-01");
    expect(empty.data.first.total).toMatchObject({ sold: "0.00", units: 0 });
  });

  it("separa la diferencia comercial retenida y el cobro efectivo en un cambio", async () => {
    const sales = await report("sales?unit=month&from=2024-11-01");
    const cash = await report("cash?unit=month&from=2024-11-01");
    expect(sales.data.first.total).toMatchObject({
      sold: "2000.00",
      units: 1,
      commercialDifference: "500.00",
    });
    expect(cash.data.first).toMatchObject({
      incoming: "2500.00",
      outgoing: "0.00",
    });
  });

  it("clasifica inventario, fecha desconocida y el borde de dos años", async () => {
    const { data } = await report(
      "inventory?status=available&categoryId=" + category1,
      employee,
    );
    expect(data).toMatchObject({
      on: "2026-11-30",
      units: 3,
      availableUnits: 3,
    });
    expect(data.groups).toEqual(
      expect.arrayContaining([
        { dimension: "age", key: "overTwoYears", label: null, units: 1 },
        { dimension: "age", key: "upToTwoYears", label: null, units: 1 },
        { dimension: "age", key: "unknown", label: null, units: 1 },
        {
          dimension: "category",
          key: category1,
          label: renamedFirst,
          units: 3,
        },
      ]),
    );
    const donated = await report("inventory?status=donated", employee);
    expect(donated.data.groups).toContainEqual({
      dimension: "category",
      key: null,
      label: null,
      units: 1,
    });
  });

  it("concilia Caja con el circuito vigente y entrega todos los flujos a Empleada autorizada", async () => {
    const query = "cash?unit=month&from=2026-11-01&compareFrom=2026-01-01";
    const ownerReport = await report(query);
    const employeeReport = await report(query, employee);
    expect(employeeReport.data).toEqual(ownerReport.data);
    expect(employeeReport.data.first).toMatchObject({
      incoming: "13500.00",
      outgoing: "2500.00",
      net: "11000.00",
      transferredIn: "800.00",
      transferredOut: "800.00",
    });
    expect(employeeReport.data.first.groups).toContainEqual(
      expect.objectContaining({
        kind: "partner-payout",
        method: "cash",
        outgoing: "1000.00",
      }),
    );
    expect(employeeReport.data.difference).toEqual({
      incoming: "-13500.00",
      outgoing: "-2500.00",
      net: "-11000.00",
    });
    expect((await report(query + "&method=transfer")).data.first.net).toBe(
      "2800.00",
    );
    const existing = await readCash(runtime.database, undefined, {});
    expect(ownerReport.data.position).toMatchObject({
      registered: existing.total,
      afterObligations: existing.afterObligations,
      cash: existing.cash,
      transfer: existing.transfer,
      knownObligations: existing.obligations,
    });
    expect(employeeReport.data.position).not.toHaveProperty("accounts");
  });

  it("conciliación de obligaciones y poder de compra separados, con titular archivada", async () => {
    const { data } = await report("obligations");
    const { data: cash } = await report("cash?unit=month&from=2026-11-01");
    expect(data.total.knownObligations).toBe(cash.position.knownObligations);
    expect(data.accounts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: sellerA,
          archived: true,
          eligible: "4000.00",
        }),
      ]),
    );
    expect(JSON.stringify(data)).not.toContain("@synthetic.invalid");
    try {
      clock = new Date("2025-12-01T02:59:59Z");
      const before = await report(
        "obligations?supplierId=" + eligibilitySeller,
      );
      expect(before.data.total).toMatchObject({
        knownObligations: "5000.00",
        eligible: "0.00",
        waiting: "5000.00",
        buyingPower: "6000.00",
      });
      clock = new Date("2025-12-01T03:00:00Z");
      const after = await report("obligations?supplierId=" + eligibilitySeller);
      expect(after.data.total).toMatchObject({
        knownObligations: "5000.00",
        eligible: "5000.00",
        waiting: "0.00",
        buyingPower: "6000.00",
      });
    } finally {
      clock = new Date(fixedNow);
    }
  });

  it("informa arrastre desconocido y omite el remanente hasta confirmar la carga", async () => {
    const pending = await supplier("Arrastre no confirmado");
    await opening(pending, null);
    const { data: cash } = await report(
      "cash?unit=month&from=2026-11-01",
      employee,
    );
    const { data: obligations } = await report(
      "obligations?supplierId=" + pending,
    );
    expect(cash.position).toMatchObject({
      pendingAccounts: 1,
      afterObligations: null,
    });
    expect(obligations.accounts[0]).toMatchObject({
      id: pending,
      openingPending: true,
    });
    await opening(pending, "0.00");
    const confirmed = await report("cash?unit=month&from=2026-11-01", employee);
    expect(confirmed.data.position.pendingAccounts).toBe(0);
    expect(confirmed.data.position.afterObligations).not.toBeNull();
  });

  it("cuenta una persona que retira y reinvierte una sola vez y conserva la base vacía", async () => {
    const { data } = await report(
      "balance-uses?unit=month&from=2026-11-01&compareFrom=2026-01-01",
    );
    expect(data.first).toMatchObject({
      withdrawn: "1000.00",
      reinvested: "2500.00",
      benefit: "500.00",
      purchaseCovered: "3000.00",
      participants: 1,
      withdrawalOnly: 0,
      purchaseOnly: 0,
      both: 1,
    });
    expect(data.first.withdrawalsByMethod).toEqual([
      { method: "cash", amount: "1000.00", count: 1 },
    ]);
    expect(data.first.reinvestingSuppliers).toEqual([
      { label: expect.any(String), amount: "2500.00" },
    ]);
    expect(
      data.first.timeline.points.reduce(
        (total: number, point: { benefit: string }) =>
          total + Number(point.benefit),
        0,
      ),
    ).toBe(500);
    expect(data.second).toMatchObject({
      withdrawn: "0.00",
      participants: 0,
      reinvestingSuppliers: [],
    });
  });

  it("aplica permisos efectivos, valida filtros y protege las respuestas de caché", async () => {
    const sales = "sales?unit=month&from=2026-11-01";
    expect((await request(sales)).statusCode).toBe(401);
    for (const path of [
      sales,
      "obligations",
      "balance-uses?unit=month&from=2026-11-01",
    ])
      expect((await request(path, employee)).statusCode).toBe(403);
    expect((await request("inventory", limited)).statusCode).toBe(403);
    expect(
      (await request("cash?unit=month&from=2026-11-01", limited)).statusCode,
    ).toBe(403);
    expect((await request(sales + "&pageSize=1", socia)).statusCode).toBe(400);
    expect(
      (await request("sales?from=2026-11-30&to=2026-11-01", socia)).statusCode,
    ).toBe(400);
    expect((await request(sales, socia)).headers["cache-control"]).toBe(
      "no-store",
    );
  });

  it("mantiene una revisión entre lecturas aunque se confirme una escritura concurrente", async () => {
    const isolatedCategory = await category("Categoría de concurrencia");
    const filters = { categoryId: isolatedCategory };
    const stable = await readReportSnapshot(
      runtime.database,
      async (tx, at) => {
        const first = await aggregateInventory(tx, at, filters);
        await item(sellerB, filters);
        const second = await aggregateInventory(tx, at, filters);
        return [first.units, second.units];
      },
    );
    expect(stable.data).toEqual([0, 0]);
    const next = await report("inventory?categoryId=" + isolatedCategory);
    expect(next.data.availableUnits).toBe(1);
    expect(next.snapshot.revision).not.toBe(stable.snapshot.revision);
  });

  it("rechaza escrituras dentro de la lectura y propaga un fallo de la fuente", async () => {
    await expect(
      readReportSnapshot(runtime.database, (tx) =>
        sql`UPDATE suppliers SET name = name WHERE false`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: "25006" });
  });

  it("agrega 40.000 prendas sintéticas por el conjunto filtrado", async () => {
    const largeCategory = await category("Categoría de volumen");
    await sql`
      INSERT INTO inventory_items (id, supplier_id, category_id, tariff_label, status)
      SELECT gen_random_uuid(), ${sellerB}::uuid, ${largeCategory}::uuid, 'Prueba', 'available'
      FROM generate_series(1, 40000)
    `.execute(db);
    const inventory = await report("inventory?categoryId=" + largeCategory);
    expect(inventory.data.units).toBe(40000);
    expect(inventory.data.availableUnits).toBe(40000);
  });

  it("agrega más prendas que el máximo de una página de ventas", async () => {
    const date = new Date("2028-07-25T18:00:00Z");
    const id = randomUUID();
    const stock = await category("Lote sintético de ventas");
    await db
      .insertInto("economic_sales")
      .values({
        id,
        actor_staff_id: staffId,
        registered_at: date,
        conditions_version: 1,
        buyer_supplier_id: null,
      })
      .execute();
    await db
      .insertInto("economic_sale_funding")
      .values({
        sale_id: id,
        algorithm: "f00-budget-v2",
        external_amount: "125.00",
        external_method: "cash",
      })
      .execute();
    await sql`
      WITH garments AS (
        INSERT INTO inventory_items (id, supplier_id, category_id, tariff_label, status)
        SELECT gen_random_uuid(), ${sellerB}::uuid, ${stock}::uuid, 'Prueba', 'sold'
        FROM generate_series(1, 125)
        RETURNING id
      ), lines AS (
        INSERT INTO economic_sale_lines (id, sale_id, ordinal, item_id, supplier_id, base_price, discount_bps, final_price, category_name)
        SELECT gen_random_uuid(), ${id}::uuid, row_number() OVER (ORDER BY id), id, ${sellerB}::uuid,
          1, 0, 1, 'Lote sintético de ventas'
        FROM garments RETURNING id, sale_id, supplier_id
      ), complements AS (
        INSERT INTO economic_line_complements (line_id, sale_id, amount)
        SELECT id, sale_id, 1 FROM lines
      )
      INSERT INTO credit_origins (id, supplier_id, sale_line_id, factor_numerator, factor_denominator,
        initial_amount, remaining_amount, benefit_budget, withdrawal_at)
      SELECT gen_random_uuid(), supplier_id, id, 6000, 5000, 0.50, 0.50, 0.10, ${boundaries(date.toISOString()).withdrawal}::timestamptz
      FROM lines
    `.execute(db);
    await db
      .insertInto("economic_cash_movements")
      .values({
        id: randomUUID(),
        sale_id: id,
        withdrawal_id: null,
        method: "cash",
        amount: "125.00",
        actor_staff_id: staffId,
        recorded_at: date,
        direct_kind: null,
        destination_method: null,
        concept: null,
        partner_staff_id: null,
        partner_name: null,
      })
      .execute();
    const { data } = await report("sales?unit=day&from=2028-07-25");
    expect(data.first.total).toMatchObject({
      sales: 1,
      units: 125,
      sold: "125.00",
    });
    const exported = await request(
      "sales/export?unit=day&from=2028-07-25",
      socia,
    );
    expect(exported.statusCode).toBe(200);
    expect(exported.headers["content-type"]).toContain("text/csv");
    expect(exported.body).toContain('"25/07/2028";"125,00";"125";"1"');
  });

  it("reserva CSV a Socia y conserva filtros, rangos y decimales de Caja", async () => {
    const query =
      "cash/export?unit=month&from=2026-11-01&compareFrom=2026-01-01&method=transfer";
    expect((await request(query)).statusCode).toBe(401);
    expect((await request(query, employee)).statusCode).toBe(403);
    const allowed = await request(query, socia);
    expect(allowed.statusCode).toBe(200);
    expect(allowed.headers["content-disposition"]).toContain(
      "reinventarse-cash.csv",
    );
    expect(allowed.body).toContain('"Medio del movimiento";"Transferencia"');
    expect(allowed.body).toMatch(
      /"01\/11\/2026 al 30\/11\/2026";[^\r\n]*;"2800,00"/,
    );
    expect(allowed.body).toMatch(
      /"Comparación menos principal";[^\r\n]*;"-2800,00"/,
    );
    expect(allowed.body).toContain(
      '"Comparación";"Mes";"01/01/2026";"31/01/2026"',
    );
    expect((await request(query + "&unknown=1", socia)).statusCode).toBe(400);
  });

  it("comparte filtros y permisos del CSV al exportar XLSX", async () => {
    const format =
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const path = "cash/export?unit=month&from=2026-11-01&method=transfer";
    expect((await request(path, undefined, format)).statusCode).toBe(401);
    expect((await request(path, employee, format)).statusCode).toBe(403);
    const sheet = await request(path, socia, format);
    expect(sheet.statusCode, sheet.body.slice(0, 160)).toBe(200);
    expect(sheet.headers["content-type"]).toBe(format);
    expect(sheet.rawPayload.subarray(0, 4).toString("hex")).toBe("504b0304");
  });

  it("concilia las series nuevas con los totales y separa el saldo en espera", async () => {
    const sum = (rows: Record<string, string>[], field: string) =>
      rows.reduce(
        (total, row) => total + BigInt(row[field]!.replace(".", "")),
        0n,
      );
    const sales = (await report("sales?unit=month&from=2026-11-01")).data.first;
    expect(sales.timeline.grain).toBe("day");
    expect(sales.timeline.points.length).toBeGreaterThan(1);
    expect(sum(sales.timeline.points, "sold")).toBe(
      BigInt(sales.total.sold.replace(".", "")),
    );
    const cash = (await report("cash?unit=month&from=2026-11-01")).data.first;
    expect(sum(cash.timeline.points, "incoming")).toBe(
      BigInt(cash.incoming.replace(".", "")),
    );
    expect(sum(cash.timeline.points, "outgoing")).toBe(
      BigInt(cash.outgoing.replace(".", "")),
    );
    const inventory = (await report("inventory")).data;
    expect(
      inventory.availableAge.reduce(
        (total: number, row: { units: number }) => total + row.units,
        0,
      ),
    ).toBe(inventory.availableUnits);
    const obligations = (await report("obligations")).data;
    expect(sum(obligations.origins, "amount")).toBe(
      BigInt(obligations.total.knownObligations.replace(".", "")),
    );
    expect(sum(obligations.releases, "amount")).toBeLessThanOrEqual(
      BigInt(obligations.total.waiting.replace(".", "")),
    );
  });

  it("autoriza solo la analítica operativa y distingue cero, período sin medición y fallo externo", async () => {
    const query = "analytics?from=2026-10-01&to=2026-11-08";
    expect((await request(query)).statusCode).toBe(401);
    expect((await request(query, limited)).statusCode).toBe(403);
    const exportQuery = query.replace("analytics?", "analytics/export?");
    expect((await request(exportQuery)).statusCode).toBe(401);
    expect((await request(exportQuery, employee)).statusCode).toBe(403);
    const workbook = await request(exportQuery, socia);
    expect(workbook.statusCode).toBe(200);
    expect(workbook.headers["content-disposition"]).toContain("analitica-catalogo.xlsx");
    expect((await request(exportQuery, employee, "text/csv")).statusCode).toBe(403);
    const csv = await request(exportQuery, socia, "text/csv");
    expect(csv.statusCode).toBe(200);
    expect(csv.headers["content-disposition"]).toContain("analitica-catalogo.csv");
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body).toContain('"Vistas de prendas";"31"');
    expect(csv.body).toContain('"Prendas más consultadas"');
    const ready = await report(query, employee);
    expect(ready).toMatchObject({
      status: "ready",
      visits: 12,
      views: 31,
      previous: null,
      availableFrom: "2026-11-01",
      from: "2026-11-01",
    });
    expect(await report("analytics?from=2026-11-22&to=2026-11-23", employee))
      .toMatchObject({ previous: { from: "2026-11-20", to: "2026-11-21", visits: 2, views: 3 } });
    const historical = await report(
      "analytics?from=2026-09-01&to=2026-10-31",
      employee,
    );
    expect(historical).toMatchObject({
      status: "unconfigured",
      visits: null,
      views: null,
    });
    try {
      analyticsHasData = false;
      expect(await report(query, employee)).toMatchObject({
        status: "ready",
        visits: 0,
        views: 0,
      });
      analyticsFails = true;
      expect((await request(query, employee)).statusCode).toBe(502);
      expect(
        (await report("sales?unit=month&from=2026-11-01")).data.first.total
          .sold,
      ).toBe("14500.00");
    } finally {
      analyticsFails = false;
      analyticsHasData = true;
    }
  });
});
