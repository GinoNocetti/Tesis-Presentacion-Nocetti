import { sql } from "kysely";
import {
  decimalDifference,
  reportWindows,
  reportBucket,
  timelineGrain,
  type ReportDatabase,
  type ReportPeriod,
  type ReportPeriods,
} from "./report-snapshot.js";

export type SalesFilters = {
  category?: string | undefined;
  supplierId?: string | undefined;
  payment?: "cash" | "transfer" | "balance" | undefined;
};

function salesGrain(period: ReportPeriod): ReturnType<typeof timelineGrain> {
  const days =
    (Date.parse(period.to) - Date.parse(period.from)) / 86_400_000 + 1;
  return days <= 200 ? "day" : timelineGrain(period);
}

type SalesRow = {
  window: "first" | "second";
  dimension:
    "total" | "category" | "subcategory" | "segment" | "supplier" | "timeline";
  key: string | null;
  label: string | null;
  sales: number;
  units: number;
  sold: string;
  balanceUsed: string;
  benefit: string;
  cashAllocated: string;
  transferAllocated: string;
  commercialDifference: string;
};

function metrics(row: SalesRow) {
  return {
    sales: row.sales,
    units: row.units,
    sold: row.sold,
    balanceUsed: row.balanceUsed,
    benefit: row.benefit,
    cashAllocated: row.cashAllocated,
    transferAllocated: row.transferAllocated,
    commercialDifference: row.commercialDifference,
  };
}

export async function aggregateSales(
  database: ReportDatabase,
  periods: ReportPeriods,
  filters: SalesFilters,
) {
  const category = filters.category ?? null;
  const supplier = filters.supplierId ?? null;
  const payment = filters.payment ?? null;
  const bucket = reportBucket(sql`sale.registered_at`, periods, salesGrain);
  const { rows } = await sql<SalesRow>`
    WITH windows(window_key, starts_at, ends_at) AS (${reportWindows(periods)}),
    matched AS (
      SELECT w.window_key, sale.id AS sale_id, line.id AS line_id, line.active, line.final_price,
        line.supplier_id, supplier.name AS supplier_name, ${bucket} AS bucket,
        line.category_name, line.subcategory_name, line.segment_name,
        CASE WHEN line.subcategory_name IS NULL THEN 'unclassified'
          ELSE 'subcategory:' || jsonb_build_array(line.category_name, line.subcategory_name)::text END AS subcategory_key,
        coalesce('segment:' || line.segment_name, 'unclassified') AS segment_key,
        coalesce('category:' || line.category_name, 'unclassified') AS category_key,
        funding.external_method,
        complement.amount AS allocated
      FROM windows w
      JOIN economic_sales sale ON sale.registered_at >= w.starts_at AND sale.registered_at < w.ends_at
      JOIN economic_sale_lines line ON line.sale_id = sale.id
      JOIN suppliers supplier ON supplier.id = line.supplier_id
      JOIN economic_sale_funding funding ON funding.sale_id = sale.id
      JOIN economic_line_complements complement ON complement.line_id = line.id
      WHERE (${category}::text IS NULL OR ${category} = coalesce('category:' || line.category_name, 'unclassified'))
        AND (${supplier}::uuid IS NULL OR line.supplier_id = ${supplier}::uuid)
    ),
    relevant_lines AS (SELECT DISTINCT line_id FROM matched),
    applications AS (
      SELECT cell.line_id, sum(cell.debit) AS debit, sum(cell.benefit) AS benefit
      FROM relevant_lines
      JOIN economic_financing_cells cell USING (line_id)
      JOIN credit_applications source ON source.id = cell.application_id AND source.active
      GROUP BY cell.line_id
    ),
    exchanges AS (
      SELECT relevant_lines.line_id, sum((revision.after_state #>> '{data,retained}')::numeric) AS retained
      FROM economic_corrections revision
      JOIN relevant_lines ON revision.after_state #>> '{data,lineId}' = relevant_lines.line_id::text
      WHERE revision.kind = 'exchange'
      GROUP BY relevant_lines.line_id
    ),
    scoped AS (
      SELECT matched.*, coalesce(application.debit, 0) AS debit,
        coalesce(application.benefit, 0) AS benefit,
        coalesce(exchange.retained, 0) AS retained
      FROM matched
      LEFT JOIN applications application USING (line_id)
      LEFT JOIN exchanges exchange USING (line_id)
      WHERE (matched.active OR exchange.retained > 0)
        AND CASE ${payment}::text
          WHEN 'balance' THEN application.debit > 0 OR application.benefit > 0
          WHEN 'cash' THEN external_method = 'cash' AND allocated > 0
          WHEN 'transfer' THEN external_method = 'transfer' AND allocated > 0
          ELSE true END
    ),
    aggregates AS (
      SELECT w.window_key,
        CASE WHEN grouping(category_key) = 0 THEN 'category'
          WHEN grouping(subcategory_key) = 0 THEN 'subcategory'
          WHEN grouping(segment_key) = 0 THEN 'segment'
          WHEN grouping(supplier_id) = 0 THEN 'supplier' 
          WHEN grouping(bucket) = 0 THEN 'timeline' ELSE 'total' END AS dimension,
        coalesce(category_key, subcategory_key, segment_key, supplier_id::text, bucket::text) AS key,
        CASE WHEN grouping(category_key) = 0 THEN max(category_name)
          WHEN grouping(subcategory_key) = 0 THEN max(CASE WHEN subcategory_name IS NOT NULL THEN concat_ws(' · ', category_name, subcategory_name) END)
          WHEN grouping(segment_key) = 0 THEN max(segment_name)
          WHEN grouping(supplier_id) = 0 THEN max(supplier_name) END AS label,
        (count(DISTINCT sale_id) FILTER (WHERE active))::int AS sales,
        (count(*) FILTER (WHERE active))::int AS units,
        coalesce(sum(final_price) FILTER (WHERE active), 0)::numeric(38,2) AS sold,
        coalesce(sum(debit) FILTER (WHERE active), 0)::numeric(38,2) AS debit,
        coalesce(sum(benefit) FILTER (WHERE active), 0)::numeric(38,2) AS benefit,
        coalesce(sum(allocated) FILTER (WHERE active AND external_method = 'cash'), 0)::numeric(38,2) AS cash,
        coalesce(sum(allocated) FILTER (WHERE active AND external_method = 'transfer'), 0)::numeric(38,2) AS transfer,
        coalesce(sum(retained), 0)::numeric(38,2) AS retained
      FROM windows w
      LEFT JOIN scoped ON scoped.window_key = w.window_key
      GROUP BY GROUPING SETS ((w.window_key), (w.window_key, category_key), (w.window_key, subcategory_key), (w.window_key, segment_key), (w.window_key, supplier_id), (w.window_key, bucket))
    )
    SELECT window_key AS "window", dimension, key, label, sales, units, sold::text,
      debit::text AS "balanceUsed", benefit::text, cash::text AS "cashAllocated",
      transfer::text AS "transferAllocated", retained::text AS "commercialDifference"
    FROM aggregates
    WHERE dimension = 'total' OR key IS NOT NULL AND units > 0
    ORDER BY window_key, dimension, units DESC, key COLLATE "C"
  `.execute(database);

  function result(window: SalesRow["window"]) {
    const relevant = rows.filter((row) => row.window === window);
    const total = relevant.find((row) => row.dimension === "total");
    if (!total) throw new Error("Missing sales report total");
    const categories = relevant.filter((row) => row.dimension === "category");
    const period = window === "first" ? periods.first : periods.second!;
    const grain = salesGrain(period);
    return {
      ...(Number(period.to.slice(0, 4)) - Number(period.from.slice(0, 4)) <= 40
        ? {
            timeline: {
              grain,
              points: relevant
                .filter((row) => row.dimension === "timeline")
                .sort((a, b) => a.key!.localeCompare(b.key!))
                .map((row) => ({
                  on: row.key!,
                  sold: row.sold,
                  units: row.units,
                  sales: row.sales,
                })),
            },
          }
        : {}),
      total: metrics(total),
      categories: categories.map(({ key, label, units, sold }) => ({
        key: key!,
        label,
        units,
        sold,
      })),
      subcategories: relevant
        .filter((row) => row.dimension === "subcategory")
        .map(({ key, label, units, sold }) => ({
          key: key!,
          label,
          units,
          sold,
        })),
      segments: relevant
        .filter((row) => row.dimension === "segment")
        .map(({ key, label, units, sold }) => ({
          key: key!,
          label,
          units,
          sold,
        })),
      categoryKeysByAmount: categories
        .toSorted((left, right) => {
          const amount =
            BigInt(right.sold.replace(".", "")) -
            BigInt(left.sold.replace(".", ""));
          return amount === 0n ? 0 : amount > 0n ? 1 : -1;
        })
        .map(({ key }) => key!),
      suppliers: relevant
        .filter((row) => row.dimension === "supplier")
        .map(({ key, label, units, sold }) => ({
          id: key!,
          label: label!,
          units,
          sold,
        })),
    };
  }

  const first = result("first");
  const second = periods.second ? result("second") : null;
  return {
    filters,
    periods,
    first,
    second,
    difference: second
      ? {
          sold: decimalDifference(second.total.sold, first.total.sold),
          units: second.total.units - first.total.units,
          sales: second.total.sales - first.total.sales,
        }
      : null,
  };
}
