import { sql, type Kysely } from "kysely";
import type {
  CatalogCard,
  CatalogDetail,
  CatalogFacets,
  CatalogHome,
  CatalogPage,
  CatalogQuery,
} from "@reinventarse/contracts";
import type { DatabaseSchema } from "../../database/types.js";
import { HttpError } from "../../http/errors.js";
import { currentCampaign } from "../f03/application/current-campaign.js";
import { escapeLike } from "../f03/domain/rules.js";

const pageSize = 50;
const pathname = "/api/v1/catalog";
const codePattern = /^[1-9][0-9]{0,18}$/u;
const normal = (s: string) =>
  s.trim().normalize("NFC").toLocaleLowerCase("es-AR");

export function unavailable() {
  return new HttpError(
    404,
    "CATALOG_ITEM_UNAVAILABLE",
    "Esta prenda ya no está disponible en la tienda.",
  );
}

function publicOffer(now: Date) {
  // Integer half-up in cents, equivalent to F03 discountInCents. Cast before multiplication.
  return sql`(
    select i.id, i.code, to_char(i.first_published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as published,
      i.category_id, i.subcategory_id, i.segment_id, i.color, i.size, i.brand,
      coalesce(i.product_name, sub.name, cat.name, 'Prenda') as name,
      cat.name as category_name, sub.name as subcategory_name, seg.name as segment_name,
      tariff.price_cents as base, coalesce(promo.percent_basis_points, 0) as discount, promo.name as promotion_name, promo.id as promotion_id,
      (tariff.price_cents - ((tariff.price_cents::bigint * coalesce(promo.percent_basis_points, 0) + 5000) / 10000))::integer as price,
      cover.id as photo_id, cover.width, cover.height
    from inventory_items i
    join price_tariffs tariff on tariff.label_normalized = lower(i.tariff_label)
    left join inventory_categories cat on cat.id = i.category_id
    left join inventory_subcategories sub on sub.id = i.subcategory_id
    left join inventory_segments seg on seg.id = i.segment_id
    join lateral (select id, width, height from inventory_photos where inventory_item_id = i.id order by position, id limit 1) cover on true
    left join lateral ${currentCampaign("i.category_id", "i.segment_id", now)} promo on true
    where i.catalog_published and i.status = 'available'
  )`;
}

interface OfferRow {
  code: string;
  published: string;
  name: string;
  category_id: string | null;
  category_name: string | null;
  subcategory_id: string | null;
  subcategory_name: string | null;
  segment_id: string | null;
  segment_name: string | null;
  color: string | null;
  size: string | null;
  brand: string | null;
  base: number;
  price: number;
  discount: number;
  promotion_name: string | null;
  photo_id: string;
  width: number;
  height: number;
}

function choice(id: string | null, name: string | null) {
  return id && name ? { id, name } : null;
}

function photo(code: string, id: string, width: number, height: number) {
  const url = `${pathname}/items/${code}/photos/${id}`;
  return { url, thumbnail: `${url}?size=small`, width, height };
}

function item(row: OfferRow): Omit<CatalogCard, "photo"> {
  return {
    code: row.code,
    name: row.name,
    category: choice(row.category_id, row.category_name),
    subcategory: choice(row.subcategory_id, row.subcategory_name),
    segment: choice(row.segment_id, row.segment_name),
    color: row.color,
    size: row.size,
    brand: row.brand,
    basePriceCents: row.base,
    finalPriceCents: row.price,
    discountBasisPoints: row.discount,
  };
}

function card(row: OfferRow): CatalogCard {
  return {
    ...item(row),
    photo: photo(row.code, row.photo_id, row.width, row.height),
  };
}

const searchText = sql`translate(lower(concat_ws(' ', name, code, category_name, subcategory_name, segment_name, color, size, brand)), 'áéíóúü', 'aeiouu')`;
const datePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u;
const cursorError = () =>
  new HttpError(
    400,
    "CATALOG_CURSOR_INVALID",
    "Volvé a cargar el catálogo para continuar.",
  );

function after(query: CatalogQuery) {
  if (!query.after) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(query.after, "base64url").toString("utf8"));
  } catch {
    throw cursorError();
  }
  if (!Array.isArray(value) || value.length !== 3) throw cursorError();
  const [published, code, price] = value as unknown[];
  if (
    typeof published !== "string" ||
    !datePattern.test(published) ||
    !Number.isFinite(Date.parse(published)) ||
    typeof code !== "string" ||
    !codePattern.test(code) ||
    typeof price !== "number" ||
    !Number.isInteger(price) ||
    price < 0 ||
    price > 2147483647
  )
    throw cursorError();
  return { published, code, price };
}

export class CatalogService {
  constructor(
    private readonly db: Kysely<DatabaseSchema>,
    private readonly clock = () => new Date(),
  ) {}

  async list(query: CatalogQuery): Promise<CatalogPage> {
    const min = query.min === undefined ? undefined : Number(query.min);
    const max = query.max === undefined ? undefined : Number(query.max);
    if (
      (min ?? 0) > 2147483647 ||
      (max ?? 0) > 2147483647 ||
      (min !== undefined && max !== undefined && min > max)
    )
      throw new HttpError(
        400,
        "CATALOG_PRICE_RANGE_INVALID",
        "El precio máximo debe ser igual o mayor al mínimo.",
      );
    const filters = [];
    const keyword = normal(query.q ?? "");
    if (codePattern.test(keyword))
      filters.push(sql`code = ${keyword}::numeric`);
    else
      for (const term of keyword
        .replace(/[áéíóúü]/gu, (c) => c.normalize("NFD")[0]!)
        .split(/\s+/u)
        .filter(Boolean)) {
        filters.push(
          sql`${searchText} like ${`%${escapeLike(term)}%`} escape '\\'`,
        );
      }
    if (query.category) filters.push(sql`category_id = ${query.category}`);
    if (query.subcategory)
      filters.push(sql`subcategory_id = ${query.subcategory}`);
    if (query.segment) filters.push(sql`segment_id = ${query.segment}`);
    if (query.color) filters.push(sql`lower(color) = ${normal(query.color)}`);
    if (query.size) filters.push(sql`lower(size) = ${normal(query.size)}`);
    if (min !== undefined) filters.push(sql`price >= ${min}`);
    if (max !== undefined) filters.push(sql`price <= ${max}`);
    if (query.offers) filters.push(sql`discount > 0`);
    const matching = filters.length ? sql.join(filters, sql` and `) : sql`true`;
    const boundary = [];
    const cursor = after(query);
    const sort = query.sort ?? "new";
    if (cursor) {
      const older = sql`(published, code) < (${cursor.published}, ${cursor.code}::numeric)`;
      if (sort === "new") boundary.push(older);
      else {
        const priceBefore =
          sort === "price-asc"
            ? sql`price > ${cursor.price}`
            : sql`price < ${cursor.price}`;
        boundary.push(
          sql`(${priceBefore} or (price = ${cursor.price} and ${older}))`,
        );
      }
    }
    const orders = {
      new: sql``,
      "price-asc": sql`price asc,`,
      "price-desc": sql`price desc,`,
    };
    const {
      rows: [result],
    } = await sql<{ items: OfferRow[]; total: number }>`
      with matching as (
        select * from ${publicOffer(this.clock())} offer where ${matching}
      ), page as (
        select * from matching where ${boundary[0] ?? sql`true`}
        order by ${orders[sort]} published desc, code desc limit ${pageSize + 1}
      )
      select (select count(*)::int from matching) as total,
        coalesce(jsonb_agg(to_jsonb(page) || jsonb_build_object('code', page.code::text)
          order by ${orders[sort]} published desc, code desc), '[]'::jsonb) as items
      from page
    `.execute(this.db);
    const rows = result?.items ?? [];
    const last = rows[pageSize - 1];
    return {
      items: rows.slice(0, pageSize).map(card),
      total: result?.total ?? 0,
      next:
        rows.length > pageSize && last
          ? Buffer.from(
              JSON.stringify([last.published, last.code, last.price]),
            ).toString("base64url")
          : null,
    };
  }

  async home(): Promise<CatalogHome> {
    const { rows } = await sql<
      OfferRow & {
        section: string;
        group_rank: number;
        group_subcategory: string | null;
      }
    >`
      with offer as materialized (select * from ${publicOffer(this.clock())} source),
      groups as (
        select category_id,
          case when count(distinct subcategory_id) = 1 and count(subcategory_id) = count(*)
            then min(subcategory_id::text)::uuid end as subcategory_id,
          row_number() over (order by count(*) desc, min(category_name), category_id) as rank
        from offer where category_id is not null group by category_id order by rank limit 4
      )
      (select *, 'latest' as section, 0 as group_rank, null::uuid as group_subcategory from offer order by published desc, code desc limit 6)
      union all
      (select *, 'offers', 0, null::uuid from offer where discount > 0 order by published desc, code desc limit 10)
      union all
      select entries.*, 'group', groups.rank::integer, groups.subcategory_id from groups
      cross join lateral (
        select * from offer where offer.category_id = groups.category_id
        order by published desc, code desc limit 10
      ) entries
      order by section, group_rank, published desc, code desc
    `.execute(this.db);
    const latest: CatalogCard[] = [];
    const offers: CatalogCard[] = [];
    const sections = new Map<number, CatalogHome["sections"][number]>();
    for (const row of rows) {
      if (row.section === "latest") latest.push(card(row));
      else if (row.section === "offers") offers.push(card(row));
      else {
        const category = choice(row.category_id, row.category_name);
        if (!category) continue;
        const section = sections.get(row.group_rank) ?? {
          category,
          subcategory: choice(row.group_subcategory, row.subcategory_name),
          items: [],
        };
        section.items.push(card(row));
        sections.set(row.group_rank, section);
      }
    }
    return { latest, offers, sections: [...sections.values()] };
  }

  async facets(): Promise<CatalogFacets> {
    const { rows } = await sql<
      Pick<
        OfferRow,
        | "category_id"
        | "category_name"
        | "subcategory_id"
        | "subcategory_name"
        | "segment_id"
        | "segment_name"
        | "color"
        | "size"
      >
    >`
      select distinct category_id, category_name, subcategory_id, subcategory_name, segment_id, segment_name, color, size
      from ${publicOffer(this.clock())} offer
    `.execute(this.db);
    const categories = new Map<string, CatalogFacets["categories"][number]>();
    const segments = new Map<string, CatalogFacets["segments"][number]>();
    const colors = new Map<string, string>();
    const sizes = new Map<string, string>();
    for (const row of rows) {
      const category = choice(row.category_id, row.category_name);
      const subcategory = choice(row.subcategory_id, row.subcategory_name);
      const segment = choice(row.segment_id, row.segment_name);
      if (category) {
        const group = categories.get(category.id) ?? {
          ...category,
          subcategories: [],
        };
        if (
          subcategory &&
          !group.subcategories.some((sub) => sub.id === subcategory.id)
        )
          group.subcategories.push(subcategory);
        categories.set(group.id, group);
      }
      if (segment) segments.set(segment.id, segment);
      if (row.color) colors.set(normal(row.color), row.color);
      if (row.size) sizes.set(normal(row.size), row.size);
    }
    const byName = (a: { name: string }, b: { name: string }) =>
      a.name.localeCompare(b.name, "es-AR");
    const byLabel = (a: string, b: string) => a.localeCompare(b, "es-AR");
    return {
      categories: [...categories.values()].sort(byName).map((group) => ({
        ...group,
        subcategories: group.subcategories.sort(byName),
      })),
      segments: [...segments.values()].sort(byName),
      colors: [...colors.values()].sort(byLabel),
      sizes: [...sizes.values()].sort(byLabel),
    };
  }

  async favorites(codes: string[]): Promise<CatalogCard[]> {
    const selected = await this.selectOffer(codes);
    return selected.map(({ item }) => item);
  }

  async selectOffer(codes: readonly string[]) {
    const { rows } = await sql<OfferRow & { id: string; promotion_id: string | null }>`
      select * from ${publicOffer(this.clock())} offer where code::text = any(${codes}::text[])
    `.execute(this.db);
    const found = new Map(rows.map((row) => [row.code, row]));
    return codes.flatMap((code) => {
      const row = found.get(code);
      return row ? [{ id: row.id, promotionId: row.promotion_id, promotionName: row.promotion_name, item: card(row) }] : [];
    });
  }

  async detail(code: string): Promise<CatalogDetail> {
    const now = this.clock();
    type DetailRow = OfferRow & {
      photos: { id: string; width: number; height: number }[];
    };
    const {
      rows: [row],
    } = await sql<DetailRow>`
      select offer.*, (
        select json_agg(json_build_object('id', p.id, 'width', p.width, 'height', p.height) order by p.position, p.id)
        from inventory_photos p where p.inventory_item_id = offer.id
      ) as photos from ${publicOffer(now)} offer where code = ${code}::numeric
    `.execute(this.db);
    if (!row) throw unavailable();
    const { rows: related } = await sql<OfferRow>`
      select * from ${publicOffer(now)} offer
      where code <> ${code}::numeric and (
        subcategory_id = ${row.subcategory_id} or category_id = ${row.category_id} or segment_id = ${row.segment_id}
      )
      order by case when subcategory_id = ${row.subcategory_id} then 1
        when category_id = ${row.category_id} then 2 else 3 end,
        published desc, code desc
      limit 10
    `.execute(this.db);
    return {
      ...item(row),
      promotionName: row.promotion_name,
      photos: row.photos.map((p) => photo(code, p.id, p.width, p.height)),
      related: related.map(card),
    };
  }

  async mediaKey(code: string, id: string) {
    const {
      rows: [row],
    } = await sql<{ object_key: string }>`
      select p.object_key from inventory_items i
      join price_tariffs tariff on tariff.label_normalized = lower(i.tariff_label)
      join inventory_photos p on p.inventory_item_id = i.id
      where i.code = ${code}::numeric and i.catalog_published and i.status = 'available' and p.id = ${id}
    `.execute(this.db);
    if (!row) throw unavailable();
    return row.object_key;
  }

  async analyticsItemId(code: string) {
    const {
      rows: [row],
    } = await sql<{ id: string }>`
      select id from ${publicOffer(this.clock())} offer where code = ${code}::numeric
    `.execute(this.db);
    if (!row) throw unavailable();
    return row.id;
  }
}
