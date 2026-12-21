import { sql } from "kysely";
import type { DatabaseSchema } from "../../database/types.js";
import { businessDate } from "../f03/domain/rules.js";
import type { ReportDatabase } from "./report-snapshot.js";

export type InventoryFilters = {
  status?: DatabaseSchema["inventory_items"]["status"];
  categoryId?: string;
  subcategoryId?: string;
  segmentId?: string;
  age?: "unknown" | "upToTwoYears" | "overTwoYears";
};

export async function aggregateInventory(
  database: ReportDatabase,
  at: Date,
  filters: InventoryFilters,
) {
  const date = businessDate(at);
  const status = filters.status ?? null;
  const category = filters.categoryId ?? null;
  const subcategory = filters.subcategoryId ?? null;
  const segment = filters.segmentId ?? null;
  const age = filters.age ?? null;
  const { rows } = await sql<{
    dimension:
      | "total"
      | "status"
      | "category"
      | "subcategory"
      | "segment"
      | "age"
      | "availableAge";
    key: string | null;
    label: string | null;
    units: number;
  }>`
    WITH scoped AS (
      SELECT item.status, item.received_on, item.category_id, item.subcategory_id, item.segment_id,
        category.name AS category, subcategory.name AS subcategory, segment.name AS segment,
        CASE WHEN item.received_on IS NULL THEN 'unknown'
          WHEN item.received_on + interval '2 years' < ${date}::date THEN 'overTwoYears'
          ELSE 'upToTwoYears' END AS age
      FROM inventory_items item
      LEFT JOIN inventory_categories category ON category.id = item.category_id
      LEFT JOIN inventory_subcategories subcategory ON subcategory.id = item.subcategory_id
      LEFT JOIN inventory_segments segment ON segment.id = item.segment_id
      WHERE (${status}::text IS NULL OR item.status = ${status})
        AND (${category}::uuid IS NULL OR item.category_id = ${category}::uuid)
        AND (${subcategory}::uuid IS NULL OR item.subcategory_id = ${subcategory}::uuid)
        AND (${segment}::uuid IS NULL OR item.segment_id = ${segment}::uuid)
    ), filtered AS (
      SELECT scoped.*, CASE WHEN received_on IS NULL THEN 'unknown'
        WHEN received_on + interval '6 months' >= ${date}::date THEN 'sixMonths'
        WHEN received_on + interval '1 year' >= ${date}::date THEN 'oneYear'
        WHEN age = 'upToTwoYears' THEN 'twoYears'
        ELSE 'overTwoYears' END AS available_age
      FROM scoped WHERE (${age}::text IS NULL OR age = ${age})
    )
    SELECT CASE
        WHEN grouping(status) = 0 THEN 'status'
        WHEN grouping(category_id) = 0 THEN 'category'
        WHEN grouping(subcategory_id) = 0 THEN 'subcategory'
        WHEN grouping(segment_id) = 0 THEN 'segment'
        WHEN grouping(age) = 0 THEN 'age'
        ELSE 'total' END AS dimension,
      coalesce(status, category_id::text, subcategory_id::text, segment_id::text, age) AS key,
      CASE WHEN grouping(category_id) = 0 THEN max(category)
        WHEN grouping(subcategory_id) = 0 THEN max(subcategory)
        WHEN grouping(segment_id) = 0 THEN max(segment) END AS label,
      count(*)::int AS units
    FROM filtered
    GROUP BY GROUPING SETS ((), (status), (category_id), (subcategory_id), (segment_id), (age))
    UNION ALL
    SELECT 'availableAge', available_age, NULL, count(*)::int
    FROM filtered WHERE status = 'available' GROUP BY available_age
    ORDER BY dimension, units DESC, key
  `.execute(database);

  const groups = rows.filter(
    (row) => row.dimension !== "total" && row.dimension !== "availableAge",
  );
  return {
    filters,
    on: date,
    units: rows.find((row) => row.dimension === "total")!.units,
    availableUnits:
      groups.find(
        (row) => row.dimension === "status" && row.key === "available",
      )?.units ?? 0,
    groups,
    availableAge: rows
      .filter((row) => row.dimension === "availableAge")
      .map((row) => ({ key: row.key!, units: row.units })),
  };
}
