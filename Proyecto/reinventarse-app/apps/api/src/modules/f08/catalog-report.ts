import { sql } from "kysely";
import { DateTime } from "luxon";
import type { CatalogAnalytics } from "@reinventarse/contracts";
import { HttpError } from "../../http/errors.js";
import { zone } from "../f04/domain/time.js";
import type { CatalogAnalyticsReader } from "./google-analytics.js";
import type { ReportDatabase } from "./report-snapshot.js";

export async function readCatalogAnalytics(
  database: ReportDatabase,
  reader: CatalogAnalyticsReader | undefined,
  from: string,
  to: string,
  now: Date = new Date(),
  includeComparison = true,
): Promise<CatalogAnalytics> {
  const unavailable: CatalogAnalytics = {
    source: "google-analytics",
    from,
    to,
    status: "unconfigured",
    readAt: null,
    visits: null,
    views: null,
    previous: null,
    timeline: [],
    categories: [],
    items: [],
    itemsTruncated: false,
    availableFrom: reader?.availableFrom ?? null,
  };
  if (!reader || to < reader.availableFrom) return unavailable;

  const start = from < reader.availableFrom ? reader.availableFrom : from;
  const first = DateTime.fromISO(from, { zone });
  const end = DateTime.fromISO(to, { zone }).plus({ days: 1 });
  const previousStart = first
    .minus({ days: end.diff(first, "days").days })
    .toISODate()!;
  const previous =
    includeComparison &&
    previousStart >= reader.availableFrom &&
    end <= DateTime.fromJSDate(now, { zone }).minus({ hours: 48 })
      ? {
          startDate: previousStart,
          endDate: first.minus({ days: 1 }).toISODate()!,
        }
      : undefined;
  let result: Awaited<ReturnType<CatalogAnalyticsReader["read"]>>;
  try {
    result = await reader.read({ startDate: start, endDate: to }, previous);
  } catch {
    throw new HttpError(
      502,
      "ANALYTICS_UNAVAILABLE",
      "Google Analytics no pudo entregar el informe. Volvé a intentarlo más tarde.",
    );
  }

  const garmentIds = result.items.map(({ id }) => id);
  const garments = garmentIds.length
    ? await database
        .selectFrom("inventory_items as item")
        .leftJoin(
          "inventory_categories as category",
          "category.id",
          "item.category_id",
        )
        .select([
          "item.id",
          "item.product_name",
          "item.code",
          "item.status",
          "item.category_id",
          "category.name as category",
        ])
        .where("item.id", "=", sql<string>`any(${garmentIds}::uuid[])`)
        .execute()
    : [];
  const inventory = new Map(garments.map((item) => [item.id, item]));
  const categories = new Map<string, CatalogAnalytics["categories"][number]>();
  const items = result.items.map((item) => {
    const garment = inventory.get(item.id);
    const key =
      garment?.category_id ?? (garment ? "uncategorized" : "unlinked");
    const bucket = categories.get(key) ?? {
      id: garment?.category_id ?? null,
      label:
        garment?.category ??
        (garment ? "Sin categoría" : "Sin vínculo con inventario"),
      views: 0,
    };
    bucket.views += item.views;
    categories.set(key, bucket);
    return {
      ...item,
      label: garment
        ? `#${garment.code}${garment.product_name ? " · " + garment.product_name : ""}`
        : null,
      category: garment?.category ?? null,
      inventoryStatus: garment?.status ?? null,
    };
  });
  const otherViews =
    result.views - items.reduce((total, item) => total + item.views, 0);
  if (otherViews > 0)
    categories.set("unidentified", {
      id: null,
      label: "Sin ID de prenda",
      views: otherViews,
    });
  return {
    ...unavailable,
    ...result,
    from: start,
    status: "ready",
    readAt: new Date().toISOString(),
    items,
    categories: [...categories.values()].sort(
      (left, right) =>
        right.views - left.views ||
        left.label.localeCompare(right.label, "es-AR"),
    ),
  };
}
