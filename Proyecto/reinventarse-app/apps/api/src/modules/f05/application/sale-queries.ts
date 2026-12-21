import { sql, type Kysely } from "kysely";
import type {
  CreditOriginKind,
  ManagementHome,
  SaleDetail,
  SaleHistoryQuery,
  SaleHistorySummary,
  SaleList,
} from "@reinventarse/contracts";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";

export const saleTotal = sql<string>`(SELECT coalesce(sum(final_price), 0)::numeric(38,2) FROM economic_sale_lines WHERE sale_id = sale.id AND active)`;
export const saleExternal = sql<string>`(SELECT coalesce(sum(complement.amount), 0)::numeric(38,2)::text FROM economic_line_complements complement
  JOIN economic_sale_lines line ON line.id = complement.line_id WHERE line.sale_id = sale.id AND line.active)`;
const exchangeOrigin = sql`
  FROM economic_corrections AS revision
  JOIN economic_sale_lines AS original ON original.id = revision.sale_line_id
  JOIN inventory_items AS item ON item.id = original.item_id
  JOIN suppliers AS supplier ON supplier.id = original.supplier_id
  WHERE revision.kind = 'exchange' AND revision.after_state #>> '{data,saleId}' = sale.id::text
`;
const saleEvents = sql<NonNullable<SaleDetail["events"]>>`ARRAY(
  SELECT DISTINCT revision.kind FROM economic_corrections revision
  JOIN economic_sale_lines line ON line.id = revision.sale_line_id
  WHERE line.sale_id = sale.id AND revision.kind IN ('void', 'price', 'exchange', 'blocked')
  UNION SELECT 'replacement' WHERE EXISTS (SELECT 1 ${exchangeOrigin})
)`;
const historicalCredit = sql<string | null>`CASE WHEN NOT line.active THEN (
  SELECT (revision.before_state #>> '{line,initial_amount}')::numeric(18,2)::text
  FROM economic_line_reversals reversal
  JOIN economic_corrections revision ON revision.id = reversal.correction_id
  WHERE reversal.line_id = line.id
) END`;

function saleScope(database: Kysely<DatabaseSchema>) {
  return database
    .selectFrom("economic_sales as sale")
    .innerJoin("economic_sale_funding as funding", "funding.sale_id", "sale.id")
    .innerJoin("staff_accounts as staff", "staff.id", "sale.actor_staff_id")
    .leftJoin("suppliers as buyer", "buyer.id", "sale.buyer_supplier_id");
}

function summaries(query: ReturnType<typeof saleScope>) {
  return query
    .select([
      "sale.id",
      "sale.registered_at",
      "sale.conditions_version",
      "funding.external_method as method",
      "sale.sale_ordinal",
    ])
    .select((eb) => [
      eb.fn
        .coalesce("sale.actor_name", "staff.display_name", "staff.role")
        .as("actor"),
      eb.fn.coalesce("sale.buyer_name", "buyer.name").as("buyer"),
      saleExternal.as("external"),
      sql<string>`${saleTotal}::text`.as("total"),
      saleEvents.as("events"),
      sql<string>`(SELECT coalesce(sum(debit), 0)::numeric(38,2)::text FROM credit_applications WHERE sale_id = sale.id AND active)`.as(
        "debit",
      ),
      sql<string>`(SELECT coalesce(sum(benefit), 0)::numeric(38,2)::text FROM credit_applications WHERE sale_id = sale.id AND active)`.as(
        "benefit",
      ),
    ]);
}

function summary(
  row: Awaited<
    ReturnType<ReturnType<typeof summaries>["executeTakeFirstOrThrow"]>
  >,
): SaleList["items"][number] {
  return {
    id: row.id,
    registeredAt: row.registered_at.toISOString(),
    actor: row.actor,
    buyer: row.buyer,
    method: row.method,
    external: row.external,
    total: row.total,
    debit: row.debit,
    benefit: row.benefit,
    events: row.events,
  };
}

export async function recentSales(database: Kysely<DatabaseSchema>) {
  type Recent = ManagementHome["recentSales"][number];
  const { rows } = await sql<Omit<Recent, "registeredAt"> & { at: Date }>`
    WITH recent AS (
      SELECT id, registered_at, sale_ordinal
      FROM economic_sales ORDER BY registered_at DESC, sale_ordinal DESC LIMIT 5
    )
    SELECT sale.id, sale.registered_at AS at, ${saleTotal}::text AS total,
      CASE WHEN EXISTS (SELECT 1 FROM digital_orders WHERE sale_id = sale.id)
        THEN 'order' ELSE 'in-person' END AS origin,
      lines.garments AS "garmentCount", lines.suppliers AS "supplierCount",
      featured.item
    FROM recent sale
    CROSS JOIN LATERAL (
      SELECT coalesce(nullif(count(*) FILTER (WHERE active), 0), count(*))::int AS garments,
        coalesce(nullif(count(DISTINCT supplier_id) FILTER (WHERE active), 0),
          count(DISTINCT supplier_id))::int AS suppliers
      FROM economic_sale_lines WHERE sale_id = sale.id
    ) lines
    LEFT JOIN LATERAL (
      SELECT jsonb_build_object(
        'name', coalesce(line.product_name, item.product_name, line.subcategory_name, 'Prenda'),
        'size', item.size, 'supplier', coalesce(line.supplier_name, supplier.name),
        'itemId', item.id, 'photoId', (
          SELECT photo.id FROM inventory_photos photo WHERE photo.inventory_item_id = item.id
          ORDER BY photo.position, photo.id LIMIT 1
        )
      ) AS item
      FROM economic_sale_lines line
      JOIN inventory_items item ON item.id = line.item_id
      JOIN suppliers supplier ON supplier.id = line.supplier_id
      WHERE line.sale_id = sale.id
      ORDER BY line.active DESC, line.ordinal
      LIMIT 1
    ) featured ON true
    ORDER BY sale.registered_at DESC, sale.sale_ordinal DESC
  `.execute(database);
  return rows.map(({ at, ...sale }) => ({ ...sale, registeredAt: at.toISOString() }));
}

export async function listSales(
  database: Kysely<DatabaseSchema>,
  filters: SaleHistoryQuery = {},
): Promise<SaleList> {
  return database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute((transaction) => filteredSales(transaction, filters));
}

function filteredScope(
  database: Kysely<DatabaseSchema>,
  filters: SaleHistoryQuery,
) {
  const {
    from,
    to,
    minimumAmount,
    maximumAmount,
    amount,
    amountOperator,
    method,
    status,
    event,
  } = filters;
  const search = filters.q
    ?.trim()
    .toLowerCase()
    .replace(/^#(?=\d)/, "");
  if (
    (from && to && from > to) ||
    (minimumAmount &&
      maximumAmount &&
      BigInt(minimumAmount.replace(".", "")) >
        BigInt(maximumAmount.replace(".", "")))
  )
    throw new HttpError(
      400,
      "SALE_FILTER_RANGE_INVALID",
      "Revisá el rango de fechas o importes.",
    );
  let query = saleScope(database);
  if (search)
    query = query.where((eb) =>
      eb.or([
        sql<boolean>`starts_with(sale.id::text, ${search})`,
        sql<boolean>`strpos(lower(coalesce(sale.buyer_name, buyer.name, '')), ${search}) > 0`,
        eb.exists(
          eb
            .selectFrom("economic_sale_lines as line")
            .innerJoin("inventory_items as item", "item.id", "line.item_id")
            .innerJoin(
              "suppliers as supplier",
              "supplier.id",
              "line.supplier_id",
            )
            .select("line.id")
            .whereRef("line.sale_id", "=", "sale.id")
            .where(sql<boolean>`(coalesce(line.item_code, item.code::text) = ${search}
              OR strpos(lower(coalesce(line.product_name, item.product_name, '')), ${search}) > 0
              OR strpos(lower(coalesce(line.supplier_name, supplier.name)), ${search}) > 0)`),
        ),
      ]),
    );
  if (from)
    query = query.where(
      sql<boolean>`sale.registered_at >= (${from}::date::timestamp AT TIME ZONE 'America/Argentina/Cordoba')`,
    );
  if (to)
    query = query.where(
      sql<boolean>`sale.registered_at < ((${to}::date + 1)::timestamp AT TIME ZONE 'America/Argentina/Cordoba')`,
    );
  if (minimumAmount)
    query = query.where(
      sql<boolean>`${saleTotal} >= ${minimumAmount}::numeric`,
    );
  if (maximumAmount)
    query = query.where(
      sql<boolean>`${saleTotal} <= ${maximumAmount}::numeric`,
    );
  if (amount !== undefined) {
    const operators = { gt: ">", lt: "<", eq: "=" } as const;
    query = query.where(
      saleTotal,
      operators[amountOperator ?? "gt"],
      sql<string>`${amount}::numeric`,
    );
  }
  if (method)
    query = query.where(
      "funding.external_method",
      "is not distinct from",
      method === "balance" ? null : method,
    );
  if (status)
    query = query.where(
      sql<boolean>`EXISTS (SELECT 1 FROM economic_sale_lines WHERE sale_id = sale.id AND active) = ${status === "active"}`,
    );
  if (event) query = query.where(sql<boolean>`${event} = ANY(${saleEvents})`);
  return query;
}

async function filteredSales(
  database: Kysely<DatabaseSchema>,
  filters: SaleHistoryQuery,
): Promise<SaleList> {
  const { after: cursor, pageSize: requestedPageSize } = filters;
  const pageSize = Number(requestedPageSize ?? 25);
  const scope = filteredScope(database, filters);
  const count = scope.select((eb) => eb.fn.countAll<string>().as("total"));
  const query = summaries(scope);
  const page = cursor
    ? query.where(
        "sale.sale_ordinal",
        "<",
        database
          .selectFrom("economic_sales")
          .select("sale_ordinal")
          .where("id", "=", cursor),
      )
    : query;
  const { total } = await count.executeTakeFirstOrThrow();
  const rows = await page
    .orderBy("sale.sale_ordinal", "desc")
    .limit(pageSize + 1)
    .execute();
  return {
    items: rows.slice(0, pageSize).map(summary),
    next: rows.length > pageSize ? (rows[pageSize - 1]?.id ?? null) : null,
    total: Number(total),
  };
}

export async function summarizeSales(
  database: Kysely<DatabaseSchema>,
  filters: SaleHistoryQuery,
): Promise<SaleHistorySummary> {
  const scope = filteredScope(database, filters).select([
    "sale.id",
    "funding.external_method",
  ]);
  const { rows: [result] } = await sql<SaleHistorySummary>`
    WITH matched AS (${scope}),
    amounts AS (
      SELECT matched.id, external_method, count(line.id) AS garments,
        coalesce(sum(line.final_price), 0) AS price,
        coalesce(sum(complement.amount), 0) > 0 AS has_external
      FROM matched
      LEFT JOIN economic_sale_lines line ON line.sale_id = matched.id AND line.active
      LEFT JOIN economic_line_complements complement ON complement.line_id = line.id
      GROUP BY matched.id, external_method
    ),
    payments AS (
      SELECT amounts.*, EXISTS (
        SELECT 1 FROM credit_applications application
        WHERE application.sale_id = amounts.id AND application.active
          AND (application.debit > 0 OR application.benefit > 0)
      ) AS has_balance
      FROM amounts
    )
    SELECT count(*)::int AS sales, coalesce(sum(garments), 0)::int AS garments,
      coalesce(sum(price), 0)::numeric(38,2)::text AS amount,
      (count(*) FILTER (WHERE garments > 0 AND has_external AND NOT has_balance AND external_method = 'cash'))::int AS cash,
      (count(*) FILTER (WHERE garments > 0 AND has_external AND NOT has_balance AND external_method = 'transfer'))::int AS transfer,
      (count(*) FILTER (WHERE garments > 0 AND has_balance AND NOT has_external))::int AS balance,
      (count(*) FILTER (WHERE garments > 0 AND has_balance AND has_external))::int AS mixed
    FROM payments
  `.execute(database);
  if (!result) throw new Error("Sale history summary did not return totals");
  return result;
}

export async function readSale(
  database: Kysely<DatabaseSchema>,
  id: string,
): Promise<SaleDetail> {
  const row = await summaries(saleScope(database))
    .select(
      sql<SaleDetail["exchangeOrigin"] | null>`(
      SELECT json_build_object('saleId', original.sale_id, 'code', coalesce(original.item_code, item.code::text),
        'product', coalesce(original.product_name, item.product_name), 'supplier', coalesce(original.supplier_name, supplier.name),
        'newCash', (SELECT coalesce(sum(amount), 0)::numeric(18,2)::text FROM economic_cash_movements WHERE sale_id = sale.id AND active))
      ${exchangeOrigin}
      LIMIT 1
    )`.as("exchange_origin"),
    )
    .where("sale.id", "=", id)
    .executeTakeFirst();
  if (!row)
    throw new HttpError(404, "SALE_NOT_FOUND", "No encontramos esa venta.");
  const lines = await database
    .selectFrom("economic_sale_lines as line")
    .innerJoin("inventory_items as item", "item.id", "line.item_id")
    .innerJoin("suppliers as supplier", "supplier.id", "line.supplier_id")
    .innerJoin("credit_origins as origin", "origin.sale_line_id", "line.id")
    .innerJoin(
      "economic_line_complements as complement",
      "complement.line_id",
      "line.id",
    )
    .select([
      "line.id",
      "line.item_id",
      "line.item_code",
      "item.code",
      "line.product_name",
      "line.supplier_name",
      "supplier.name",
      "line.category_name",
      "line.base_price",
      "line.discount_bps",
      "line.campaign_name",
      "line.final_price",
      "line.active",
      "origin.initial_amount",
      "origin.id as creditId",
      "origin.supplier_id as creditSupplierId",
      "complement.amount",
    ])
    .select([
      historicalCredit.as("historical_credit"),
      sql<string>`(line.final_price - coalesce((${historicalCredit})::numeric, origin.initial_amount))::numeric(18,2)::text`.as(
        "business",
      ),
    ])
    .where("line.sale_id", "=", id)
    .orderBy("line.ordinal")
    .execute();
  const cells = await database
    .selectFrom("economic_financing_cells as cell")
    .innerJoin(
      "credit_applications as application",
      "application.id",
      "cell.application_id",
    )
    .innerJoin("credit_origins as origin", "origin.id", "application.origin_id")
    .select([
      "cell.line_id",
      "application.origin_id",
      "origin.supplier_id",
      "origin.sale_line_id",
      "cell.debit",
      "cell.benefit",
    ])
    .where("cell.sale_id", "=", id)
    .orderBy("origin.fifo_ordinal")
    .execute();
  const balanceApplications = await database
    .selectFrom("credit_applications as application")
    .innerJoin("credit_origins as origin", "origin.id", "application.origin_id")
    .select([
      "application.origin_id as originId",
      "origin.supplier_id as supplierId",
      "application.debit",
      "application.benefit",
      sql<CreditOriginKind>`CASE WHEN origin.sale_line_id IS NULL THEN 'opening' ELSE 'sale' END`.as(
        "originKind",
      ),
    ])
    .where("application.sale_id", "=", id)
    .where("application.active", "=", true)
    .orderBy("origin.fifo_ordinal")
    .execute();
  return {
    ...summary(row),
    conditionsVersion: row.conditions_version,
    balanceApplications,
    ...(row.exchange_origin ? { exchangeOrigin: row.exchange_origin } : {}),
    lines: lines.map((line) => ({
      id: line.id,
      credit: {
        originId: line.creditId,
        supplierId: line.creditSupplierId,
        originKind: "sale",
      },
      itemId: line.item_id,
      code: line.item_code ?? line.code,
      product: line.product_name,
      supplier: line.supplier_name ?? line.name,
      category: line.category_name,
      base: line.base_price,
      discountBps: line.discount_bps,
      campaign: line.campaign_name,
      price: line.final_price,
      credited: line.initial_amount,
      ...(line.historical_credit
        ? { historicalCredit: line.historical_credit }
        : {}),
      business: line.business,
      external: line.amount,
      active: line.active,
      applications: cells
        .filter((cell) => cell.line_id === line.id)
        .map((cell) => ({
          originId: cell.origin_id,
          supplierId: cell.supplier_id,
          originKind: cell.sale_line_id ? "sale" : "opening",
          debit: cell.debit,
          benefit: cell.benefit,
        })),
    })),
  };
}
