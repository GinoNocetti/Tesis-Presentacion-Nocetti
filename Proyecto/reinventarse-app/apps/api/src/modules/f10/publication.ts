import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { withCoordinatedTransaction } from "../../database/connection.js";
import type { DatabaseSchema } from "../../database/types.js";
import { HttpError } from "../../http/errors.js";
import { escapeLike } from "../f03/domain/rules.js";
import { currentCampaign } from "../f03/application/current-campaign.js";

export interface PublicationFilters {
  q?: string;
  status?: "published" | "unpublished" | "available" | "sold" | "returned" | "donated";
  photos?: "with" | "missing";
  category?: string;
  subcategory?: string;
  segment?: string;
  promotion?: "with" | "without";
}

function inventory(db: Kysely<DatabaseSchema>) {
  return db
    .selectFrom("inventory_items as i")
    .leftJoin("inventory_categories as cat", "cat.id", "i.category_id")
    .leftJoin("inventory_subcategories as sub", "sub.id", "i.subcategory_id")
    .leftJoin("inventory_segments as seg", "seg.id", "i.segment_id")
    .select([
      "i.id",
      "i.code",
      "i.status",
      "i.version",
      "i.catalog_published as published",
      "cat.name as category",
      "sub.name as subcategory",
      "seg.name as segment",
      sql<
        string | null
      >`(select p.id from inventory_photos p where p.inventory_item_id = i.id order by p.position, p.id limit 1)`.as(
        "photoId",
      ),
      sql<string>`coalesce(i.product_name, sub.name, cat.name, 'Prenda')`.as(
        "name",
      ),
      sql<number>`(select count(*)::integer from inventory_photos p where p.inventory_item_id = i.id)`.as(
        "photoCount",
      ),
      sql<boolean>`exists (select 1 from price_tariffs t where t.label_normalized = lower(i.tariff_label))`.as(
        "hasPrice",
      ),
    ]);
}

export async function publicationInventory(
  db: Kysely<DatabaseSchema>,
  filters: PublicationFilters,
  page: number,
  size: number,
  now: Date,
) {
  const term = `%${escapeLike(filters.q?.trim() ?? "")}%`;
  const wanted = inventory(db).$if(term !== "%%", (query) =>
    query.where(
      sql<boolean>`concat_ws(' ', i.code, i.product_name, cat.name, sub.name, seg.name, i.color, i.size, i.brand) ilike ${term}`,
    ),
  );
  const available = sql`status = 'available'`;
  const published = sql`${available} and published and "photoCount" > 0 and "hasPrice"`;
  const promotion = sql`exists (select 1 from ${currentCampaign("listing.category_id", "listing.segment_id", now)} campaign where campaign.percent_basis_points > 0)`;
  const publicPromotion = sql`${published} and ${promotion}`;
  const outlets = {
    published,
    unpublished: sql`${available} and not published`,
    available,
    sold: sql`status = 'sold'`,
    returned: sql`status = 'returned'`,
    donated: sql`status = 'donated'`,
  };
  type Row = Awaited<ReturnType<typeof publicationItem>>;
  type Counts = {
    published: number;
    unpublished: number;
    promoted: number;
    missingPhotos: number;
  };
  const {
    rows: [result],
  } = await sql<{ items: Row[]; total: number; counts: Counts }>`
    with source as (
      ${wanted.select(["i.category_id", "i.subcategory_id", "i.segment_id"])}
    ), filtered as (
      select * from source as listing
      where ${filters.status ? outlets[filters.status] : sql`true`}
        and ${filters.photos ? (filters.photos === "with" ? sql`"photoCount" > 0` : sql`"photoCount" = 0`) : sql`true`}
        and ${filters.category ? sql`category_id = ${filters.category}` : sql`true`}
        and ${filters.subcategory ? sql`subcategory_id = ${filters.subcategory}` : sql`true`}
        and ${filters.segment ? sql`segment_id = ${filters.segment}` : sql`true`}
        and ${filters.promotion ? (filters.promotion === "with" ? sql`(${publicPromotion})` : sql`not (${publicPromotion})`) : sql`true`}
    ), page as (
      select id, code, status, version, published, name, category, subcategory, segment, "photoId", "photoCount", "hasPrice"
      from filtered order by code desc limit ${size} offset ${(page - 1) * size}
    ), universe as (
      ${inventory(db).select(["i.category_id", "i.segment_id"])}
    )
    select (select count(*)::int from filtered) as total,
      (select jsonb_build_object(
        'published', count(*) filter (where ${published}),
        'unpublished', count(*) filter (where ${outlets.unpublished}),
        'promoted', count(*) filter (where ${publicPromotion}),
        'missingPhotos', count(*) filter (where ${available} and "photoCount" = 0)
      ) from universe as listing) as counts,
      coalesce(jsonb_agg(to_jsonb(page) || jsonb_build_object('code', page.code::text) order by code desc), '[]'::jsonb) as items
    from page
  `.execute(db);
  if (!result)
    throw new Error("No se obtuvo el resultado del catálogo administrativo.");
  return { ...result, hasMore: page * size < result.total };
}

export async function publicationItem(db: Kysely<DatabaseSchema>, id: string) {
  return inventory(db)
    .select(["i.size", "i.color", "i.brand", "i.tariff_label as tariffLabel"])
    .where("i.id", "=", id)
    .executeTakeFirstOrThrow(
      () =>
        new HttpError(
          404,
          "INVENTORY_ITEM_NOT_FOUND",
          "No encontramos esa prenda.",
        ),
    );
}

export async function setPublication(
  db: Kysely<DatabaseSchema>,
  id: string,
  published: boolean,
  version: number,
  actor: string,
  now: Date,
) {
  return withCoordinatedTransaction(db, async (trx) => {
    const current = await publicationItem(trx, id);
    if (current.published === published) return current;
    if (current.version !== version)
      throw new HttpError(
        409,
        "INVENTORY_VERSION_CONFLICT",
        "La prenda cambió. Actualizá su estado antes de continuar.",
      );
    if (published && current.status !== "available")
      throw new HttpError(
        409,
        "CATALOG_ITEM_NOT_AVAILABLE",
        "Solo se pueden publicar prendas disponibles.",
      );
    if (published && current.photoCount === 0)
      throw new HttpError(
        409,
        "CATALOG_PHOTO_REQUIRED",
        "Agregá al menos una foto antes de publicar.",
      );
    if (published && !current.hasPrice)
      throw new HttpError(
        409,
        "TARIFF_NOT_CONFIGURED",
        "Configurá un precio para la etiqueta antes de publicar.",
      );

    await trx
      .updateTable("inventory_items")
      .set({
        catalog_published: published,
        ...(published
          ? {
              first_published_at: sql<Date>`coalesce(first_published_at, ${now})`,
            }
          : {}),
        version: current.version + 1,
        updated_at: now,
      })
      .where("id", "=", id)
      .execute();
    await trx
      .insertInto("inventory_item_history")
      .values({
        id: randomUUID(),
        inventory_item_id: id,
        actor_staff_id: actor,
        action: "updated",
        before_state: { catalogPublished: current.published },
        after_state: { catalogPublished: published },
        reason: published ? "Publicación en catálogo" : "Retiro de publicación",
        created_at: now,
      })
      .execute();
    return publicationItem(trx, id);
  });
}
