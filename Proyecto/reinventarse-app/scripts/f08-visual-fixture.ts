import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import type { SaleQuoteRequest } from "@reinventarse/contracts";
import { parseConfig } from "../apps/api/src/config.js";
import { createDatabase } from "../apps/api/src/database/connection.js";
import { runMigrations } from "../apps/api/src/database/migrate.js";
import { EconomicService } from "../apps/api/src/modules/f04/application/economic-service.js";
import { SalesService } from "../apps/api/src/modules/f05/application/sales-service.js";
import { CashOperations } from "../apps/api/src/modules/f06/application/operations.js";
import { AdminSessionService } from "../apps/api/src/modules/security/application/admin-session-service.js";

const labels = [
  ["Remeras", "Manga larga", "Básica", "Estampada"],
  ["Pantalones", "Jean recto", "Gabardina", "Jogger"],
  ["Abrigos", "Campera liviana", "Tapado", "Blazer"],
  ["Vestidos", "Corto", "Midi", "Camiseros"],
  ["Camisas", "Lino", "Denim", "Algodón"],
  ["Tejidos", "Cardigan", "Pulóver", "Chaleco"],
  ["Calzado", "Zapatillas", "Botas", "Sandalias"],
  ["Accesorios", "Cartera", "Cinturón", "Pañuelo"],
] as const;
const segments = ["Mujer", "Varón", "Infantil", "Unisex"];
const colors = [
  "azul",
  "verde oliva",
  "terracota",
  "gris",
  "borgoña",
  "negro",
  "beige",
];
const monthlySales = [45, 82, 58, 91, 70, 104];
const seriesStart = new Date("2026-06-01T13:00:00Z");
const day = 86_400_000;

function generator() {
  let state = 0x520261;
  return (max: number) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % max;
  };
}

async function main() {
  const url = URL.parse(process.env.F08_VISUAL_DATABASE_URL ?? "");
  if (
    process.env.F08_VISUAL_CONFIRM !== "isolated-empty-visual-only" ||
    !url ||
    url.protocol !== "postgresql:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.username !== "reinventarse" ||
    url.pathname !== "/reinventarse_f08_visual" ||
    url.search ||
    url.hash
  ) {
    throw new Error("Usá el lanzador del escenario visual descartable.");
  }
  const runtime = createDatabase(
    parseConfig({
      NODE_ENV: "test",
      DATABASE_URL: url.href,
      DATABASE_SSL_MODE: "disable",
    }),
  );
  const database = runtime.database;
  const random = generator();
  let now = seriesStart;
  const clock = () => now;
  try {
    const empty = await sql<{ empty: boolean }>`SELECT NOT EXISTS (
      SELECT 1 FROM information_schema.tables WHERE table_schema = 'public'
    ) AS empty`.execute(database);
    if (!empty.rows[0]?.empty)
      throw new Error("La base visual ya tiene contenido.");
    await sql`CREATE ROLE f02_app LOGIN PASSWORD 'f08-restricted-test'`.execute(
      database,
    );
    await runMigrations(runtime);
    await sql`GRANT SELECT ON staff_accounts TO f02_app;
      GRANT SELECT, UPDATE ON admin_sessions TO f02_app`.execute(database);
    const actorId = randomUUID();
    const identity = {
      uid: "f08-visual-seed",
      email: "seed@synthetic.invalid",
      displayName: "Socia generadora de escenario",
      authTime: now,
    };
    await database
      .insertInto("staff_accounts")
      .values({
        id: actorId,
        firebase_uid: identity.uid,
        email: identity.email,
        email_normalized: identity.email,
        display_name: identity.displayName,
        role: "socia",
        capabilities: [],
        is_enabled: true,
      })
      .execute();
    const sessions = new AdminSessionService(
      database,
      {
        verifyGoogleIdToken: async () => {
          throw new Error("Identidad exclusivamente local.");
        },
        getUserByUid: async () => null,
        findGoogleUserByVerifiedEmail: async () => null,
      },
      "f08-local-visual-sessions-synthetic",
    );
    const actor = async () =>
      (await sessions.create({ ...identity, authTime: now }, now)).session
        .actor;
    await new EconomicService(database, clock).recordOpeningFund(
      await actor(),
      randomUUID(),
      { cash: "180000.00", transfer: "240000.00" },
    );
    const sales = new SalesService(database, clock);
    const cash = new CashOperations(database, clock);

    const stores = [
      "Ceibo",
      "Alerce",
      "Estación",
      "Taller Sur",
      "Luna",
      "Calandria",
      "Jacarandá",
      "Parque",
      "Río",
      "Tierra",
    ];
    const supplierRows = Array.from({ length: 60 }, (_, index) => {
      const name =
        stores[index % stores.length] +
        " · Lote " +
        String(index + 1).padStart(2, "0");
      return {
        id: "b4612b2a-4452-4a3a-a2c1-" + String(index + 1).padStart(12, "0"),
        name,
        name_normalized: name.toLowerCase(),
        donation_consent: "unknown" as const,
        email: null,
        phone: null,
        created_at: seriesStart,
        updated_at: seriesStart,
      };
    });
    await database.insertInto("suppliers").values(supplierRows).execute();
    const timestamps = {
      is_active: true,
      created_at: seriesStart,
      updated_at: seriesStart,
    };
    const groups = labels.map(([name, ...subgroups]) => ({
      id: randomUUID(),
      name,
      name_normalized: name.toLowerCase(),
      subgroups: subgroups.map((name) => ({
        id: randomUUID(),
        name,
        name_normalized: name.toLowerCase(),
      })),
    }));
    await database
      .insertInto("inventory_categories")
      .values(
        groups.map(({ id, name, name_normalized }) => ({
          id,
          name,
          name_normalized,
          ...timestamps,
        })),
      )
      .execute();
    await database
      .insertInto("inventory_subcategories")
      .values(
        groups.flatMap((group) =>
          group.subgroups.map((subgroup) => ({
            ...subgroup,
            category_id: group.id,
            ...timestamps,
          })),
        ),
      )
      .execute();
    const segmentRows = segments.map((name) => ({
      id: randomUUID(),
      name,
      name_normalized: name.toLowerCase(),
      ...timestamps,
    }));
    await database
      .insertInto("inventory_segments")
      .values(segmentRows)
      .execute();
    const prices = [
      4500, 5900, 7200, 8500, 9800, 11800, 14500, 17600, 21900, 26500, 32900,
      41500,
    ];
    const tariffs = prices.map((price, index) => ({
      label: "V" + (index + 1),
      label_normalized: "v" + (index + 1),
      price_cents: price * 100 + (index === 3 ? 50 : 0),
      updated_at: seriesStart,
    }));
    await database.insertInto("price_tariffs").values(tariffs).execute();

    // Activity grows and contracts by month. Days and baskets use the fixed seed.
    const days = monthlySales
      .flatMap((count, month) =>
        Array.from(
          { length: count },
          () =>
            new Date(
              Date.UTC(
                2026,
                5 + month,
                1 + random(month === 5 ? 26 : 30),
                13 + random(8),
                random(60),
              ),
            ),
        ),
      )
      .sort((a, b) => a.getTime() - b.getTime());
    const doubles = new Set<number>();
    while (doubles.size < 200) doubles.add(random(days.length));
    const saleDates = days.flatMap((date, index) =>
      doubles.has(index) ? [date, date] : [date],
    );
    const stock = Array.from({ length: 2000 }, (_, index) => {
      const group = groups[random(groups.length)]!;
      const subgroup = group.subgroups[random(group.subgroups.length)]!;
      const segment = segmentRows[random(segmentRows.length)]!;
      const supplier = supplierRows[random(supplierRows.length)]!;
      const soldAt = saleDates[index];
      const receivedAt = soldAt
        ? new Date(soldAt.getTime() - (4 + random(95)) * day)
        : new Date(seriesStart.getTime() + (random(440) - 290) * day);
      const color = colors[random(colors.length)]!;
      const priceTier = Math.min(
        tariffs.length - 1,
        Math.floor((groups.indexOf(group) < 2 ? 0 : 2) + random(10)),
      );
      return {
        id: randomUUID(),
        supplier_id: supplier.id,
        category_id: group.id,
        subcategory_id: subgroup.id,
        segment_id: segment.id,
        product_name: group.name + " · " + subgroup.name + " " + color,
        tariff_label: tariffs[priceTier]!.label,
        color,
        size: ["XS", "S", "M", "L", "XL"][random(5)]!,
        received_on:
          !soldAt && index % 101 === 0
            ? null
            : receivedAt.toISOString().slice(0, 10),
        status: "available" as const,
        created_at: receivedAt,
        updated_at: receivedAt,
      };
    });
    const codes = new Map<string, string>();
    for (let offset = 0; offset < stock.length; offset += 200) {
      const batch = await database
        .insertInto("inventory_items")
        .values(stock.slice(offset, offset + 200))
        .returning(["id", "code"])
        .execute();
      for (const item of batch) codes.set(item.id, item.code);
    }

    let indexOfPiece = 0;
    let withdrawals = 0;
    let reinvestments = 0;
    let directMoves = 0;
    for (const [index, date] of days.entries()) {
      now = date;
      const signed = await actor();
      const basket = stock.slice(
        indexOfPiece,
        indexOfPiece + (doubles.has(index) ? 2 : 1),
      );
      indexOfPiece += basket.length;
      const codeList = basket.map((item) => codes.get(item.id)!);
      const buyer =
        index > 10 && index % 9 === 0
          ? await database
              .selectFrom("credit_origins")
              .select("supplier_id")
              .where("remaining_amount", ">=", "1800.00")
              .orderBy("supplier_id")
              .executeTakeFirst()
          : undefined;
      const funding: SaleQuoteRequest["funding"] = buyer
        ? { kind: "balance", supplierId: buyer.supplier_id, amount: "1250.00" }
        : { kind: "external" };
      const quote = await sales.quote(signed, { codes: codeList, funding });
      const method = index % 5 < 2 ? "cash" : "transfer";
      await sales.confirm(signed, randomUUID(), {
        codes: codeList,
        funding,
        revision: quote.revision,
        external: {
          amount: quote.external,
          method: quote.external === "0.00" ? null : method,
        },
      });
      if (buyer) reinvestments++;
      if (index > 60 && index % 13 === 0) {
        const account = await database
          .selectFrom("credit_origins")
          .select("supplier_id")
          .where("withdrawal_at", "<=", now)
          .where("remaining_amount", ">=", "6500.00")
          .orderBy("remaining_amount", "desc")
          .orderBy("supplier_id")
          .executeTakeFirst();
        if (account) {
          const intent = await cash.prepare(
            signed,
            account.supplier_id,
            randomUUID(),
            { method, amount: "5500.00" },
          );
          await cash.resolve(signed, intent.id, randomUUID(), {
            decision: "delivered",
          });
          withdrawals++;
        }
      }
      if (index % 31 === 0) {
        await cash.registerDirect(signed, randomUUID(), {
          kind: "expense",
          method,
          amount: index % 2 ? "7800.00" : "4200.50",
          concept:
            index % 2 ? "Insumos de embalaje" : "Mantenimiento del local",
        });
        directMoves++;
      }
      if (index % 77 === 0) {
        await cash.registerDirect(signed, randomUUID(), {
          kind: "internal-transfer",
          method: "transfer",
          destination: "cash",
          amount: "18000.00",
        });
        directMoves++;
      }
    }
    const {
      rows: [summary],
    } = await sql`SELECT
      (SELECT count(*)::int FROM suppliers) AS proveedoras,
      (SELECT count(*)::int FROM inventory_items) AS prendas,
      (SELECT count(*)::int FROM inventory_items WHERE status='sold') AS vendidas,
      (SELECT count(*)::int FROM economic_sales) AS ventas`.execute(database);
    console.log(
      JSON.stringify({ ...summary, reinvestments, withdrawals, directMoves }),
    );
  } finally {
    await runtime.close();
  }
}

await main().catch((error: unknown) => {
  console.error(
    error instanceof Error
      ? error.message
      : "Falló la preparación del escenario.",
  );
  process.exitCode = 1;
});
