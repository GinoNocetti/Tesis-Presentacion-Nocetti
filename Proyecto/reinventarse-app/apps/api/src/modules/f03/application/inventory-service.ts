import { randomUUID } from "node:crypto";
import { sql, type Kysely, type Transaction } from "kysely";
import type {
  CreateInventoryItemRequest,
  CreateInventoryBatchRequest,
  InventoryDetail,
  InventoryItem,
  InventoryList,
  InventorySummary,
  RecentInventoryItem,
  UpdateInventoryItemRequest,
} from "@reinventarse/contracts";
import { withCoordinatedTransaction } from "../../../database/connection.js";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";
import { createMediaCleanupMessage } from "./media-cleanup.js";
import {
  businessDate,
  escapeLike,
  hashRequest,
  isOlderThanTwoYears,
  normalizeText,
} from "../domain/rules.js";
import type { PrivateMediaStore } from "../infrastructure/media-store.js";

import { sanitizeInventoryPhoto } from "./inventory-photo-image.js";
import { MaxInventoryPhotos } from "@reinventarse/contracts";

const MEDIA_URL_LIFETIME_MS = 5 * 60 * 1_000;

function keepPublishedPhoto(published: boolean, remaining: number) {
  if (published && remaining === 0)
    throw new HttpError(
      409,
      "CATALOG_LAST_PHOTO_REQUIRED",
      "Agregá otra foto o despublicá la prenda antes de eliminar la última.",
    );
}

function normalizeProductName(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.normalize("NFC").trim().replace(/\s+/gu, " ");
  return normalized || null;
}

interface ItemPageInput {
  readonly recentFirst?: boolean;
  readonly page: number;
  readonly pageSize: number;
  readonly q?: string;
  readonly status?: "available" | "returned" | "donated" | "sold" | "all";
  readonly supplierId?: string;
  readonly categoryId?: string;
  readonly subcategoryId?: string;
  readonly segmentId?: string;
  readonly tariffLabel?: string;
  readonly withoutTariff?: boolean;
  readonly codes?: readonly string[];
  readonly donationEligible?: boolean;
  readonly publication?: "published" | "unpublished";
  readonly inventoryPhotos?: "with" | "without";
}

function donationEligibleSince(now: Date) {
  return sql<boolean>`inventory_items.received_on < ${businessDate(now)}::date - interval '2 years'`;
}

function donationEligible(now: Date) {
  return sql<boolean>`inventory_items.status = 'available'
    AND suppliers.donation_consent = 'yes'
    AND ${donationEligibleSince(now)}`;
}

const missingTariff = sql<boolean>`inventory_items.status = 'available' AND NOT EXISTS (
  SELECT 1 FROM price_tariffs tariff
  WHERE tariff.label_normalized = lower(inventory_items.tariff_label)
)`;

interface ItemRow {
  id: string;
  code: string | bigint;
  supplier_id: string;
  supplier_name: string;
  donation_consent: "yes" | "no" | "unknown";
  category_id: string | null;
  category_name: string | null;
  subcategory_id: string | null;
  subcategory_name: string | null;
  segment_id: string | null;
  segment_name: string | null;
  product_name: string | null;
  tariff_label: string;
  color: string | null;
  size: string | null;
  brand: string | null;
  received_on: string | null;
  status: "available" | "returned" | "donated" | "sold";
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
}

function toItem(row: ItemRow): InventoryItem {
  return {
    id: row.id,
    code: String(row.code),
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    donationConsent: row.donation_consent,
    categoryId: row.category_id,
    categoryName: row.category_name,
    subcategoryId: row.subcategory_id,
    subcategoryName: row.subcategory_name,
    segmentId: row.segment_id,
    segmentName: row.segment_name,
    productName: row.product_name,
    tariffLabel: row.tariff_label,
    color: row.color,
    size: row.size,
    brand: row.brand,
    receivedOn: row.received_on,
    status: row.status,
    version: row.version,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function itemProjection() {
  return [
    "inventory_items.id as id",
    "inventory_items.code as code",
    "inventory_items.supplier_id as supplier_id",
    "suppliers.name as supplier_name",
    "suppliers.donation_consent as donation_consent",
    "inventory_items.category_id as category_id",
    "inventory_categories.name as category_name",
    "inventory_items.subcategory_id as subcategory_id",
    "inventory_subcategories.name as subcategory_name",
    "inventory_items.segment_id as segment_id",
    "inventory_segments.name as segment_name",
    "inventory_items.product_name as product_name",
    "inventory_items.tariff_label as tariff_label",
    "inventory_items.color as color",
    "inventory_items.size as size",
    "inventory_items.brand as brand",
    sql<string | null>`inventory_items.received_on::text`.as("received_on"),
    "inventory_items.status as status",
    "inventory_items.version as version",
    "inventory_items.created_at as created_at",
    "inventory_items.updated_at as updated_at",
  ] as const;
}

async function idempotent<Result extends object>(
  transaction: Transaction<DatabaseSchema>,
  actorStaffId: string,
  scope: string,
  idempotencyKey: string,
  request: unknown,
  operation: () => Promise<Result>,
  now: Date,
): Promise<Result> {
  const requestHash = hashRequest(request);
  const previous = await transaction
    .selectFrom("f03_request_deduplication")
    .select(["request_hash", "response_body", "expires_at"])
    .where("actor_staff_id", "=", actorStaffId)
    .where("scope", "=", scope)
    .where("idempotency_key", "=", idempotencyKey)
    .forUpdate()
    .executeTakeFirst();
  if (previous && new Date(previous.expires_at).getTime() > now.getTime()) {
    if (previous.request_hash !== requestHash) {
      throw new HttpError(
        409,
        "IDEMPOTENCY_KEY_REUSED",
        "La clave de repetición ya se usó con otros datos.",
      );
    }
    return previous.response_body as Result;
  }
  if (previous) {
    await transaction
      .deleteFrom("f03_request_deduplication")
      .where("actor_staff_id", "=", actorStaffId)
      .where("scope", "=", scope)
      .where("idempotency_key", "=", idempotencyKey)
      .execute();
  }
  const result = await operation();
  await transaction
    .insertInto("f03_request_deduplication")
    .values({
      id: randomUUID(),
      actor_staff_id: actorStaffId,
      scope,
      idempotency_key: idempotencyKey,
      request_hash: requestHash,
      response_body: result as Record<string, unknown>,
      created_at: now,
      expires_at: new Date(now.getTime() + 24 * 60 * 60 * 1_000),
    })
    .execute();
  return result;
}

export type ClassificationKind = "category" | "subcategory" | "segment";

export interface ClassificationDto {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly isActive: boolean;
}

export class InventoryService {
  constructor(
    private readonly database: Kysely<DatabaseSchema>,
    private readonly mediaStore: PrivateMediaStore | null,
    private readonly requireCompleteClassification = false,
  ) {}

  async listClassifications(
    kind: ClassificationKind,
    parentId?: string,
  ): Promise<ClassificationDto[]> {
    if (kind === "subcategory") {
      let query = this.database
        .selectFrom("inventory_subcategories")
        .select(["id", "name", "category_id", "is_active"]);
      if (parentId) query = query.where("category_id", "=", parentId);
      const rows = await query.orderBy("name_normalized").limit(500).execute();
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        parentId: row.category_id,
        isActive: row.is_active,
      }));
    }
    const table =
      kind === "category" ? "inventory_categories" : "inventory_segments";
    const rows = await this.database
      .selectFrom(table)
      .select(["id", "name", "is_active"])
      .orderBy("name_normalized")
      .limit(500)
      .execute();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      parentId: null,
      isActive: row.is_active,
    }));
  }

  async createClassification(
    kind: ClassificationKind,
    nameInput: string,
    parentId: string | undefined,
    now = new Date(),
  ): Promise<ClassificationDto> {
    const name = normalizeText(nameInput);
    const id = randomUUID();
    return withCoordinatedTransaction(this.database, async (transaction) => {
      if (kind === "subcategory") {
        if (!parentId)
          throw new HttpError(
            400,
            "CATEGORY_REQUIRED",
            "Seleccioná una categoría para la subcategoría.",
          );
        const parent = await transaction
          .selectFrom("inventory_categories")
          .select("id")
          .where("id", "=", parentId)
          .where("is_active", "=", true)
          .executeTakeFirst();
        if (!parent)
          throw new HttpError(
            400,
            "CATEGORY_NOT_FOUND",
            "La categoría seleccionada no está disponible.",
          );
        await transaction
          .insertInto("inventory_subcategories")
          .values({
            id,
            category_id: parentId,
            name,
            name_normalized: name.toLowerCase(),
            is_active: true,
            created_at: now,
            updated_at: now,
          })
          .execute();
        return { id, name, parentId, isActive: true };
      }
      const table =
        kind === "category" ? "inventory_categories" : "inventory_segments";
      await transaction
        .insertInto(table)
        .values({
          id,
          name,
          name_normalized: name.toLowerCase(),
          is_active: true,
          created_at: now,
          updated_at: now,
        })
        .execute();
      return { id, name, parentId: null, isActive: true };
    });
  }

  async renameClassification(
    kind: ClassificationKind,
    id: string,
    nameInput: string,
    expectedName: string,
    now = new Date(),
  ): Promise<ClassificationDto> {
    const name = normalizeText(nameInput);
    return withCoordinatedTransaction(this.database, async (transaction) => {
      if (kind === "subcategory") {
        const current = await transaction
          .selectFrom("inventory_subcategories")
          .select(["id", "name", "category_id", "is_active"])
          .where("id", "=", id)
          .forUpdate()
          .executeTakeFirst();
        if (!current)
          throw new HttpError(
            404,
            "CLASSIFICATION_NOT_FOUND",
            "No encontramos esa subcategoría.",
          );
        if (current.name !== expectedName)
          throw new HttpError(
            409,
            "CLASSIFICATION_CHANGED",
            "La clasificación cambió desde que la abriste. Actualizá la lista e intentá de nuevo.",
          );
        await transaction
          .updateTable("inventory_subcategories")
          .set({ name, name_normalized: name.toLowerCase(), updated_at: now })
          .where("id", "=", id)
          .execute();
        return {
          id,
          name,
          parentId: current.category_id,
          isActive: current.is_active,
        };
      }
      const table =
        kind === "category" ? "inventory_categories" : "inventory_segments";
      const current = await transaction
        .selectFrom(table)
        .select(["id", "name", "is_active"])
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (!current)
        throw new HttpError(
          404,
          "CLASSIFICATION_NOT_FOUND",
          "No encontramos esa clasificación.",
        );
      if (current.name !== expectedName)
        throw new HttpError(
          409,
          "CLASSIFICATION_CHANGED",
          "La clasificación cambió desde que la abriste. Actualizá la lista e intentá de nuevo.",
        );
      await transaction
        .updateTable(table)
        .set({ name, name_normalized: name.toLowerCase(), updated_at: now })
        .where("id", "=", id)
        .execute();
      return { id, name, parentId: null, isActive: current.is_active };
    });
  }

  async deleteClassifications(
    kind: ClassificationKind,
    ids: readonly string[],
  ) {
    const tables = {
      category: "inventory_categories",
      subcategory: "inventory_subcategories",
      segment: "inventory_segments",
    } as const;
    try {
      return await withCoordinatedTransaction(
        this.database,
        async (transaction) => {
          const removed = await transaction
            .deleteFrom(tables[kind])
            .where("id", "in", ids)
            .returning("id")
            .execute();
          if (removed.length !== ids.length)
            throw new HttpError(
              409,
              "CLASSIFICATION_SELECTION_CHANGED",
              "La lista cambió. Actualizala antes de volver a eliminar.",
            );
          return { deletedCount: removed.length };
        },
      );
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23503"
      )
        throw new HttpError(
          409,
          "CLASSIFICATION_IN_USE",
          "La selección incluye clasificaciones vinculadas a prendas, promociones o subcategorías. Elegí solo clasificaciones sin vínculos.",
        );
      throw error;
    }
  }

  async summary(now = new Date()): Promise<InventorySummary> {
    const { rows: [result] } = await sql<InventorySummary>`
      SELECT count(*)::int AS total,
        (count(*) FILTER (WHERE status = 'available'))::int AS available,
        (count(*) FILTER (WHERE status = 'sold'))::int AS sold,
        (count(*) FILTER (WHERE status = 'returned'))::int AS returned,
        (count(*) FILTER (WHERE status = 'donated'))::int AS donated,
        (count(*) FILTER (WHERE ${missingTariff}))::int AS "withoutTariff",
        (count(*) FILTER (WHERE ${donationEligible(now)}))::int AS "eligibleForDonation"
      FROM inventory_items
      JOIN suppliers ON suppliers.id = inventory_items.supplier_id
    `.execute(this.database);
    if (!result) throw new Error("Inventory summary did not return totals");
    return result;
  }

  async list(input: ItemPageInput, now = new Date()): Promise<InventoryList> {
    const q = input.q ? normalizeText(input.q) : undefined;
    const makeBase = () =>
      this.database
        .selectFrom("inventory_items")
        .innerJoin("suppliers", "suppliers.id", "inventory_items.supplier_id")
        .leftJoin(
          "inventory_categories",
          "inventory_categories.id",
          "inventory_items.category_id",
        )
        .leftJoin(
          "inventory_subcategories",
          "inventory_subcategories.id",
          "inventory_items.subcategory_id",
        )
        .leftJoin(
          "inventory_segments",
          "inventory_segments.id",
          "inventory_items.segment_id",
        );
    let query = makeBase();
    let countQuery = makeBase().select((expression) =>
      expression.fn.countAll<number>().as("count"),
    );
    if (input.status && input.status !== "all") {
      query = query.where("inventory_items.status", "=", input.status);
      countQuery = countQuery.where(
        "inventory_items.status",
        "=",
        input.status,
      );
    }
    if (input.publication) {
      const published = input.publication === "published";
      query = query.where("inventory_items.catalog_published", "=", published);
      countQuery = countQuery.where(
        "inventory_items.catalog_published",
        "=",
        published,
      );
    }
    if (input.inventoryPhotos) {
      const hasPhotos = sql<boolean>`exists (
        select 1 from inventory_photos
        where inventory_photos.inventory_item_id = inventory_items.id
      )`;
      const matches =
        input.inventoryPhotos === "with"
          ? hasPhotos
          : sql<boolean>`not (${hasPhotos})`;
      query = query.where(matches);
      countQuery = countQuery.where(matches);
    }
    if (input.supplierId) {
      query = query.where("inventory_items.supplier_id", "=", input.supplierId);
      countQuery = countQuery.where(
        "inventory_items.supplier_id",
        "=",
        input.supplierId,
      );
    }
    if (input.categoryId) {
      query = query.where("inventory_items.category_id", "=", input.categoryId);
      countQuery = countQuery.where(
        "inventory_items.category_id",
        "=",
        input.categoryId,
      );
    }
    if (input.subcategoryId) {
      query = query.where(
        "inventory_items.subcategory_id",
        "=",
        input.subcategoryId,
      );
      countQuery = countQuery.where(
        "inventory_items.subcategory_id",
        "=",
        input.subcategoryId,
      );
    }
    if (input.segmentId) {
      query = query.where("inventory_items.segment_id", "=", input.segmentId);
      countQuery = countQuery.where(
        "inventory_items.segment_id",
        "=",
        input.segmentId,
      );
    }
    if (input.tariffLabel) {
      query = query.where(
        "inventory_items.tariff_label",
        "ilike",
        input.tariffLabel,
      );
      countQuery = countQuery.where(
        "inventory_items.tariff_label",
        "ilike",
        input.tariffLabel,
      );
    }
    if (input.codes?.length) {
      query = query.where("inventory_items.code", "in", input.codes);
      countQuery = countQuery.where("inventory_items.code", "in", input.codes);
    }
    if (input.donationEligible) {
      const eligible = donationEligible(now);
      query = query.where(eligible);
      countQuery = countQuery.where(eligible);
    }
    if (input.withoutTariff) {
      query = query.where(missingTariff);
      countQuery = countQuery.where(missingTariff);
    }
    if (q) {
      const pattern = `%${escapeLike(q)}%`;
      const search = /^\d{1,19}$/.test(q)
        ? sql<boolean>`inventory_items.code::text = ${q}`
        : /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
              q,
            )
          ? sql<boolean>`suppliers.id::text = ${q.toLowerCase()}`
          : sql<boolean>`(suppliers.name ilike ${pattern} OR inventory_categories.name ilike ${pattern} OR inventory_subcategories.name ilike ${pattern} OR inventory_segments.name ilike ${pattern} OR inventory_items.product_name ilike ${pattern} OR inventory_items.tariff_label ilike ${pattern} OR inventory_items.color ilike ${pattern} OR inventory_items.size ilike ${pattern} OR inventory_items.brand ilike ${pattern})`;
      query = query.where(search);
      countQuery = countQuery.where(search);
    }
    const items = query.select(itemProjection());
    const ordered = input.recentFirst
      ? items.orderBy("inventory_items.created_at", "desc")
      : items;
    const [rows, count] = await Promise.all([
      ordered
        .orderBy("inventory_items.code", "desc")
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize)
        .execute() as Promise<ItemRow[]>,
      countQuery.executeTakeFirstOrThrow(),
    ]);
    return {
      data: rows.map(toItem),
      page: input.page,
      pageSize: input.pageSize,
      total: Number(count.count),
    };
  }

  async recent(
    limit = 10,
    status?: InventoryItem["status"],
  ): Promise<InventoryItem[]> {
    const query = this.#itemQuery();
    const recent = status
      ? query.where("inventory_items.status", "=", status)
      : query;
    const rows = (await recent
      .orderBy("inventory_items.created_at", "desc")
      .orderBy("inventory_items.id", "desc")
      .limit(Math.min(Math.max(limit, 1), 10))
      .execute()) as ItemRow[];
    return rows.map(toItem);
  }

  async recentWithThumbnails(now = new Date()): Promise<RecentInventoryItem[]> {
    const items = await this.recent();
    const mediaStore = this.mediaStore;
    if (items.length === 0 || !mediaStore) return items;

    const covers = await this.database
      .selectFrom("inventory_photos")
      .select(["inventory_item_id", "object_key"])
      .distinctOn("inventory_item_id")
      .where(
        "inventory_item_id",
        "in",
        items.map(({ id }) => id),
      )
      .orderBy("inventory_item_id")
      .orderBy("position")
      .execute();
    const coverKeys = new Map(
      covers.map((cover) => [cover.inventory_item_id, cover.object_key]),
    );
    const expiresAt = new Date(now.getTime() + MEDIA_URL_LIFETIME_MS);

    return Promise.all(
      items.map(async (item) => {
        const key = coverKeys.get(item.id);
        if (!key) return item;
        try {
          const thumbnailUrl = await mediaStore.createReadUrl(key, expiresAt);
          return { ...item, thumbnailUrl };
        } catch {
          // The garment list stays usable if a private thumbnail is unavailable.
          return item;
        }
      }),
    );
  }

  async get(id: string, now = new Date()): Promise<InventoryDetail> {
    const row = (await this.#itemQuery()
      .where("inventory_items.id", "=", id)
      .executeTakeFirst()) as ItemRow | undefined;
    if (!row)
      throw new HttpError(
        404,
        "INVENTORY_ITEM_NOT_FOUND",
        "No encontramos esa prenda.",
      );
    const photos = await this.database
      .selectFrom("inventory_photos")
      .selectAll()
      .where("inventory_item_id", "=", id)
      .orderBy("position", "asc")
      .execute();
    if (photos.length > 0 && !this.mediaStore) {
      throw new HttpError(
        503,
        "PRIVATE_MEDIA_UNAVAILABLE",
        "Las fotos privadas no están disponibles en este entorno.",
      );
    }
    const history = await this.database
      .selectFrom("inventory_item_history")
      .selectAll()
      .where("inventory_item_id", "=", id)
      .orderBy("created_at", "desc")
      .limit(500)
      .execute();
    return {
      item: toItem(row),
      photos: await Promise.all(
        photos.map(async (photo, index) => ({
          id: photo.id,
          position: index + 1,
          url: await this.mediaStore!.createReadUrl(
            photo.object_key,
            new Date(now.getTime() + MEDIA_URL_LIFETIME_MS),
          ),
          contentType: "image/jpeg" as const,
          byteSize: photo.byte_size,
          width: photo.width,
          height: photo.height,
          createdAt: new Date(photo.created_at).toISOString(),
        })),
      ),
      history: history.map((event) => ({
        id: event.id,
        action: event.action,
        reason: event.reason,
        beforeState: event.before_state,
        afterState: event.after_state,
        actorStaffId: event.actor_staff_id,
        createdAt: new Date(event.created_at).toISOString(),
      })),
    };
  }

  async create(
    input: CreateInventoryItemRequest,
    actorStaffId: string,
    idempotencyKey: string,
    now = new Date(),
  ): Promise<InventoryItem> {
    return withCoordinatedTransaction(this.database, async (transaction) =>
      idempotent(
        transaction,
        actorStaffId,
        "inventory.receive",
        idempotencyKey,
        input,
        () => this.#createOne(transaction, input, actorStaffId, now),
        now,
      ),
    );
  }

  async createBatch(
    input: CreateInventoryBatchRequest,
    actorStaffId: string,
    idempotencyKey: string,
    now = new Date(),
  ): Promise<InventoryItem[]> {
    return withCoordinatedTransaction(this.database, async (transaction) => {
      const requestHash = hashRequest(input);
      // El bloqueo del coordinador serializa los lotes. El comprobante se escribe una sola vez.
      const previous = await transaction
        .selectFrom("inventory_receipt_commands")
        .select(["request_hash", "result_item_ids"])
        .where("actor_staff_id", "=", actorStaffId)
        .where("idempotency_key", "=", idempotencyKey)
        .executeTakeFirst();
      if (previous) {
        if (previous.request_hash !== requestHash)
          throw new HttpError(
            409,
            "IDEMPOTENCY_KEY_REUSED",
            "La clave de repetición ya se usó con otras prendas.",
          );
        const replayed: InventoryItem[] = [];
        for (const id of previous.result_item_ids) {
          const row = (await this.#itemQuery(transaction)
            .where("inventory_items.id", "=", id)
            .executeTakeFirst()) as ItemRow | undefined;
          if (!row)
            throw new HttpError(
              409,
              "RECEIPT_RESULT_UNAVAILABLE",
              "La recepción ya se registró, pero alguna ficha ya no está disponible. Consultá el inventario antes de reintentar.",
            );
          replayed.push(toItem(row));
        }
        return replayed;
      }

      const created: InventoryItem[] = [];
      for (const item of input.items)
        created.push(
          await this.#createOne(
            transaction,
            { ...item, supplierId: input.supplierId },
            actorStaffId,
            now,
          ),
        );

      await transaction
        .insertInto("inventory_receipt_commands")
        .values({
          id: randomUUID(),
          actor_staff_id: actorStaffId,
          idempotency_key: idempotencyKey,
          request_hash: requestHash,
          result_item_ids: created.map((item) => item.id),
          created_at: now,
        })
        .execute();
      return created;
    });
  }

  async #createOne(
    transaction: Transaction<DatabaseSchema>,
    input: CreateInventoryItemRequest,
    actorStaffId: string,
    now: Date,
  ): Promise<InventoryItem> {
    if (this.requireCompleteClassification && (!input.categoryId || !input.subcategoryId || !input.segmentId))
      throw new HttpError(400, "INTAKE_CLASSIFICATION_REQUIRED", "Elegí la categoría, la subcategoría y el segmento de la prenda.");
    const supplier = await transaction
      .selectFrom("suppliers")
      .select(["id", "archived_at"])
      .where("id", "=", input.supplierId)
      .forUpdate()
      .executeTakeFirst();
    if (!supplier || supplier.archived_at)
      throw new HttpError(
        400,
        "ACTIVE_SUPPLIER_REQUIRED",
        "Seleccioná una proveedora activa.",
      );

    await this.#validateClassification(
      transaction,
      input.categoryId ?? null,
      input.subcategoryId ?? null,
      input.segmentId ?? null,
    );
    const tariffLabel = normalizeText(input.tariffLabel);
    const tariff = await transaction
      .selectFrom("price_tariffs")
      .select("label")
      .where("label_normalized", "=", tariffLabel.toLowerCase())
      .executeTakeFirst();
    if (!tariff)
      throw new HttpError(
        409,
        "TARIFF_NOT_FOUND",
        "Elegí una tarifa existente antes de recibir la prenda.",
      );

    const receivedOn = Object.hasOwn(input, "receivedOn")
      ? (input.receivedOn ?? null)
      : businessDate(now);
    const id = randomUUID();
    const created = await transaction
      .insertInto("inventory_items")
      .values({
        id,
        supplier_id: input.supplierId,
        category_id: input.categoryId ?? null,
        subcategory_id: input.subcategoryId ?? null,
        segment_id: input.segmentId ?? null,
        product_name: normalizeProductName(input.productName),
        tariff_label: tariffLabel,
        color: input.color?.trim() || null,
        size: input.size?.trim() || null,
        brand: input.brand?.trim() || null,
        received_on: receivedOn,
        status: "available",
        created_at: now,
        updated_at: now,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    await this.#recordHistory(
      transaction,
      created.id,
      actorStaffId,
      "received",
      null,
      {
        ...input,
        productName: normalizeProductName(input.productName),
        receivedOn,
        status: "available",
      },
      null,
      now,
    );
    const row = (await this.#itemQuery(transaction)
      .where("inventory_items.id", "=", created.id)
      .executeTakeFirstOrThrow()) as ItemRow;
    return toItem(row);
  }

  async update(
    id: string,
    input: UpdateInventoryItemRequest,
    actorStaffId: string,
    now = new Date(),
  ): Promise<InventoryItem> {
    return withCoordinatedTransaction(this.database, async (transaction) => {
      const before = await transaction
        .selectFrom("inventory_items")
        .selectAll()
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (!before)
        throw new HttpError(
          404,
          "INVENTORY_ITEM_NOT_FOUND",
          "No encontramos esa prenda.",
        );
      if (before.version !== input.expectedVersion)
        throw new HttpError(
          409,
          "ITEM_VERSION_CONFLICT",
          "La prenda cambió. Actualizá la ficha antes de guardar.",
        );
      if (before.status !== "available")
        throw new HttpError(
          409,
          "ITEM_NOT_EDITABLE",
          "La ficha está cerrada porque la prenda ya tuvo una salida.",
        );
      const categoryId =
        input.categoryId === undefined ? before.category_id : input.categoryId;
      const subcategoryId =
        input.subcategoryId === undefined
          ? before.subcategory_id
          : input.subcategoryId;
      const segmentId =
        input.segmentId === undefined ? before.segment_id : input.segmentId;
      if (this.requireCompleteClassification && (!categoryId || !subcategoryId || !segmentId)) {
        throw new HttpError(
          400,
          "ITEM_CLASSIFICATION_REQUIRED",
          "Elegí la categoría, la subcategoría y el segmento de la prenda antes de guardar.",
        );
      }
      await this.#validateClassification(
        transaction,
        categoryId ?? null,
        subcategoryId ?? null,
        segmentId ?? null,
      );
      const tariffLabel =
        input.tariffLabel === undefined
          ? before.tariff_label
          : normalizeText(input.tariffLabel);
      if (this.requireCompleteClassification || tariffLabel.toLowerCase() !== before.tariff_label.toLowerCase()) {
        const tariff = await transaction
          .selectFrom("price_tariffs")
          .select("label")
          .where("label_normalized", "=", tariffLabel.toLowerCase())
          .executeTakeFirst();
        if (!tariff)
          throw new HttpError(
            409,
            "TARIFF_NOT_FOUND",
            "Elegí una tarifa existente antes de guardar la prenda.",
          );
      }
      const row = await transaction
        .updateTable("inventory_items")
        .set({
          category_id: categoryId,
          subcategory_id: subcategoryId,
          segment_id: segmentId,
          ...(input.productName !== undefined
            ? { product_name: normalizeProductName(input.productName) }
            : {}),
          ...(input.tariffLabel !== undefined
            ? { tariff_label: tariffLabel }
            : {}),
          ...(input.color !== undefined
            ? { color: input.color?.trim() || null }
            : {}),
          ...(input.size !== undefined
            ? { size: input.size?.trim() || null }
            : {}),
          ...(input.brand !== undefined
            ? { brand: input.brand?.trim() || null }
            : {}),
          version: before.version + 1,
          updated_at: now,
        })
        .where("id", "=", id)
        .returning(["id"])
        .executeTakeFirstOrThrow();
      const after = await transaction
        .selectFrom("inventory_items")
        .selectAll()
        .where("id", "=", row.id)
        .executeTakeFirstOrThrow();
      await this.#recordHistory(
        transaction,
        id,
        actorStaffId,
        "updated",
        before,
        after,
        null,
        now,
      );
      if (
        before.tariff_label !== after.tariff_label ||
        before.category_id !== after.category_id ||
        before.segment_id !== after.segment_id
      )
        await this.#bumpPricingRevision(transaction, now);
      const mapped = (await this.#itemQuery(transaction)
        .where("inventory_items.id", "=", id)
        .executeTakeFirstOrThrow()) as ItemRow;
      return toItem(mapped);
    });
  }

  async eligibleForDonation(
    page = 1,
    pageSize = 100,
    now = new Date(),
  ): Promise<InventoryList> {
    const eligible = donationEligible(now);
    const query = this.#itemQuery().where(eligible);
    const countQuery = this.database
      .selectFrom("inventory_items")
      .innerJoin("suppliers", "suppliers.id", "inventory_items.supplier_id")
      .select((expression) => expression.fn.countAll<number>().as("count"))
      .where(eligible);
    const [rows, count] = await Promise.all([
      query
        .orderBy("inventory_items.code", "asc")
        .limit(pageSize)
        .offset((page - 1) * pageSize)
        .execute() as Promise<ItemRow[]>,
      countQuery.executeTakeFirstOrThrow(),
    ]);
    return {
      data: rows.map(toItem),
      page,
      pageSize,
      total: Number(count.count),
    };
  }

  async transition(
    id: string,
    status: "returned" | "donated",
    reasonInput: string,
    actorStaffId: string,
    idempotencyKey: string,
    now = new Date(),
  ): Promise<InventoryItem> {
    const reason = normalizeText(reasonInput);
    if (!reason)
      throw new HttpError(
        400,
        "REASON_REQUIRED",
        "Indicá el motivo de la salida.",
      );
    const result = await withCoordinatedTransaction(
      this.database,
      async (transaction) =>
        idempotent(
          transaction,
          actorStaffId,
          `inventory.${status}`,
          idempotencyKey,
          { id, reason },
          async () => {
            const before = await transaction
              .selectFrom("inventory_items")
              .innerJoin(
                "suppliers",
                "suppliers.id",
                "inventory_items.supplier_id",
              )
              .select([
                "inventory_items.id as id",
                "inventory_items.supplier_id as supplierId",
                sql<string | null>`inventory_items.received_on::text`.as(
                  "receivedOn",
                ),
                "inventory_items.status as status",
                "inventory_items.version as version",
                "suppliers.donation_consent as donationConsent",
              ])
              .where("inventory_items.id", "=", id)
              .forUpdate()
              .executeTakeFirst();
            if (!before)
              throw new HttpError(
                404,
                "INVENTORY_ITEM_NOT_FOUND",
                "No encontramos esa prenda.",
              );
            if (before.status !== "available")
              throw new HttpError(
                409,
                "ITEM_ALREADY_CLOSED",
                "La prenda ya tuvo una salida.",
              );
            if (status === "donated") {
              if (before.donationConsent !== "yes")
                throw new HttpError(
                  409,
                  "DONATION_CONSENT_REQUIRED",
                  "La proveedora no tiene un consentimiento vigente para donar.",
                );
              if (!isOlderThanTwoYears(before.receivedOn, now))
                throw new HttpError(
                  409,
                  "DONATION_AGE_REQUIREMENT_NOT_MET",
                  "La prenda todavía no supera los dos años desde su ingreso conocido.",
                );
            }
            const updated = await transaction
              .updateTable("inventory_items")
              .set({ status, version: before.version + 1, updated_at: now })
              .where("id", "=", id)
              .where("status", "=", "available")
              .returningAll()
              .executeTakeFirst();
            if (!updated)
              throw new HttpError(
                409,
                "ITEM_TRANSITION_CONFLICT",
                "La prenda tuvo otro cambio. Actualizá la ficha.",
              );
            await this.#recordHistory(
              transaction,
              id,
              actorStaffId,
              status,
              before,
              { ...updated, reason },
              reason,
              now,
            );
            const mapped = (await this.#itemQuery(transaction)
              .where("inventory_items.id", "=", id)
              .executeTakeFirstOrThrow()) as ItemRow;
            return toItem(mapped);
          },
          now,
        ),
    );
    return result;
  }

  async recordIndividualPriceException(
    itemId: string,
    attemptedPriceCents: number,
    reasonInput: string,
    actorStaffId: string,
    idempotencyKey: string,
    now = new Date(),
  ): Promise<never> {
    const reason = normalizeText(reasonInput);
    if (!reason)
      throw new HttpError(
        400,
        "REASON_REQUIRED",
        "Indicá el motivo de la solicitud de revisión.",
      );
    const result = await withCoordinatedTransaction(
      this.database,
      (transaction) =>
        idempotent(
          transaction,
          actorStaffId,
          "inventory.price_override_attempt",
          idempotencyKey,
          { itemId, attemptedPriceCents, reason },
          async () => {
            const item = await transaction
              .selectFrom("inventory_items")
              .select(["id", "tariff_label"])
              .where("id", "=", itemId)
              .forUpdate()
              .executeTakeFirst();
            if (!item)
              throw new HttpError(
                404,
                "INVENTORY_ITEM_NOT_FOUND",
                "No encontramos esa prenda.",
              );
            const reviewReferenceId = randomUUID();
            await this.#recordHistory(
              transaction,
              itemId,
              actorStaffId,
              "price_override_blocked",
              null,
              {
                reviewReferenceId,
                attemptedPriceCents,
                tariffLabel: item.tariff_label,
              },
              reason,
              now,
              reviewReferenceId,
            );
            return { reviewReferenceId };
          },
          now,
        ),
    );
    throw new HttpError(
      409,
      "INDIVIDUAL_PRICE_EXCEPTION_BLOCKED",
      `El precio individual no tiene una política aprobada. No se modificó el tarifario ni la cotización. Referencia para revisión: ${result.reviewReferenceId}.`,
    );
  }

  async addPhoto(
    itemId: string,
    inputBytes: Buffer,
    contentType: string,
    actorStaffId: string,
    now = new Date(),
  ): Promise<InventoryDetail> {
    if (!this.mediaStore)
      throw new HttpError(
        503,
        "PRIVATE_MEDIA_UNAVAILABLE",
        "La configuración de fotos privadas no está disponible.",
      );
    const sanitized = await sanitizeInventoryPhoto(inputBytes, contentType);
    const photoId = randomUUID();
    const intentId = randomUUID();
    const objectKey = `inventory/${itemId}/${photoId}.jpg`;
    await withCoordinatedTransaction(this.database, async (transaction) => {
      const item = await transaction
        .selectFrom("inventory_items")
        .select(["id", "status"])
        .where("id", "=", itemId)
        .executeTakeFirst();
      if (!item)
        throw new HttpError(
          404,
          "INVENTORY_ITEM_NOT_FOUND",
          "No encontramos esa prenda.",
        );
      if (item.status !== "available")
        throw new HttpError(
          409,
          "ITEM_NOT_EDITABLE",
          "La ficha está cerrada porque la prenda ya tuvo una salida.",
        );
      await transaction
        .insertInto("inventory_media_upload_intents")
        .values({
          id: intentId,
          inventory_item_id: itemId,
          actor_staff_id: actorStaffId,
          object_key: objectKey,
          status: "pending",
          created_at: now,
          updated_at: now,
        })
        .execute();
    });
    let stored: { generation: string | null };
    try {
      stored = await this.mediaStore.upload(objectKey, sanitized.bytes);
    } catch {
      await this.#markIntentForCleanup(intentId, now);
      throw new HttpError(
        503,
        "MEDIA_UPLOAD_FAILED",
        "No pudimos guardar la foto privada. Intentá nuevamente.",
      );
    }
    try {
      await withCoordinatedTransaction(this.database, async (transaction) => {
        const item = await transaction
          .selectFrom("inventory_items")
          .select(["id", "status"])
          .where("id", "=", itemId)
          .forUpdate()
          .executeTakeFirst();
        if (!item || item.status !== "available")
          throw new HttpError(
            409,
            "ITEM_NOT_EDITABLE",
            "La prenda cambió mientras se procesaba la foto.",
          );
        const position = await transaction
          .selectFrom("inventory_photos")
          .select((expression) => [
            expression.fn.max<number>("position").as("position"),
            expression.fn.countAll<string>().as("count"),
          ])
          .where("inventory_item_id", "=", itemId)
          .executeTakeFirstOrThrow();
        if (Number(position.count) >= MaxInventoryPhotos)
          throw new HttpError(
            409,
            "PHOTO_LIMIT",
            "Cada prenda admite hasta 10 fotografías.",
          );
        await transaction
          .insertInto("inventory_photos")
          .values({
            id: photoId,
            inventory_item_id: itemId,
            object_key: objectKey,
            position: Number(position.position ?? 0) + 10,
            content_type: "image/jpeg",
            byte_size: sanitized.bytes.byteLength,
            width: sanitized.width,
            height: sanitized.height,
            generation: stored.generation,
            created_at: now,
          })
          .execute();
        await this.#recordHistory(
          transaction,
          itemId,
          actorStaffId,
          "photo_added",
          null,
          { photoId, width: sanitized.width, height: sanitized.height },
          null,
          now,
        );
        await transaction
          .updateTable("inventory_media_upload_intents")
          .set({ status: "associated", updated_at: now })
          .where("id", "=", intentId)
          .where("status", "=", "pending")
          .returning("id")
          .executeTakeFirstOrThrow(
            () =>
              new HttpError(
                409,
                "PHOTO_UPLOAD_EXPIRED",
                "La carga venció. Volvé a seleccionar la fotografía.",
              ),
          );
      });
    } catch (error) {
      await this.#markIntentForCleanup(intentId, new Date());
      try {
        await this.mediaStore.delete(objectKey);
        await this.#markIntentCleaned(intentId, new Date());
      } catch {
        // The durable intent remains queued for cleanup.
      }
      throw error;
    }
    return this.get(itemId, now);
  }

  async replacePhoto(
    itemId: string,
    photoId: string,
    inputBytes: Buffer,
    contentType: string,
    actorStaffId: string,
    now = new Date(),
  ): Promise<InventoryDetail> {
    if (!this.mediaStore)
      throw new HttpError(
        503,
        "PRIVATE_MEDIA_UNAVAILABLE",
        "La configuración de fotos privadas no está disponible.",
      );
    const sanitized = await sanitizeInventoryPhoto(inputBytes, contentType);
    const intentId = randomUUID();
    const objectKey = `inventory/${itemId}/${randomUUID()}.jpg`;
    await withCoordinatedTransaction(this.database, async (transaction) => {
      const item = await transaction
        .selectFrom("inventory_items")
        .select(["id", "status"])
        .where("id", "=", itemId)
        .executeTakeFirst();
      if (!item)
        throw new HttpError(
          404,
          "INVENTORY_ITEM_NOT_FOUND",
          "No encontramos esa prenda.",
        );
      if (item.status !== "available")
        throw new HttpError(
          409,
          "ITEM_NOT_EDITABLE",
          "La ficha está cerrada porque la prenda ya tuvo una salida.",
        );
      await transaction
        .insertInto("inventory_media_upload_intents")
        .values({
          id: intentId,
          inventory_item_id: itemId,
          actor_staff_id: actorStaffId,
          object_key: objectKey,
          status: "pending",
          created_at: now,
          updated_at: now,
        })
        .execute();
    });
    let stored: { generation: string | null };
    try {
      stored = await this.mediaStore.upload(objectKey, sanitized.bytes);
    } catch {
      await this.#markIntentForCleanup(intentId, now);
      throw new HttpError(
        503,
        "MEDIA_UPLOAD_FAILED",
        "No pudimos guardar la foto privada. La foto anterior sigue disponible.",
      );
    }
    try {
      await withCoordinatedTransaction(this.database, async (transaction) => {
        await transaction
          .selectFrom("inventory_items")
          .select("id")
          .where("id", "=", itemId)
          .where("status", "=", "available")
          .forUpdate()
          .executeTakeFirstOrThrow(
            () =>
              new HttpError(
                409,
                "ITEM_NOT_EDITABLE",
                "La prenda cambió mientras se procesaba la foto.",
              ),
          );
        const oldPhoto = await transaction
          .selectFrom("inventory_photos")
          .selectAll()
          .where("id", "=", photoId)
          .where("inventory_item_id", "=", itemId)
          .forUpdate()
          .executeTakeFirst();
        if (!oldPhoto)
          throw new HttpError(
            404,
            "PHOTO_NOT_FOUND",
            "No encontramos esa foto.",
          );
        await transaction
          .updateTable("inventory_photos")
          .set({
            object_key: objectKey,
            byte_size: sanitized.bytes.byteLength,
            width: sanitized.width,
            height: sanitized.height,
            generation: stored.generation,
            created_at: now,
          })
          .where("id", "=", photoId)
          .execute();
        await transaction
          .updateTable("inventory_media_upload_intents")
          .set({ status: "associated", updated_at: now })
          .where("id", "=", intentId)
          .where("status", "=", "pending")
          .returning("id")
          .executeTakeFirstOrThrow(
            () =>
              new HttpError(
                409,
                "PHOTO_UPLOAD_EXPIRED",
                "La carga venció. Volvé a seleccionar la fotografía.",
              ),
          );
        await transaction
          .insertInto("outbox_messages")
          .values(createMediaCleanupMessage(oldPhoto.object_key, now))
          .execute();
        await this.#recordHistory(
          transaction,
          itemId,
          actorStaffId,
          "photo_replaced",
          { photoId, byteSize: oldPhoto.byte_size },
          { photoId, byteSize: sanitized.bytes.byteLength },
          null,
          now,
        );
      });
    } catch (error) {
      await this.#markIntentForCleanup(intentId, new Date());
      try {
        await this.mediaStore.delete(objectKey);
        await this.#markIntentCleaned(intentId, new Date());
      } catch {
        /* Durable intent remains pending. */
      }
      throw error;
    }
    return this.get(itemId, now);
  }

  async removePhoto(
    itemId: string,
    photoId: string,
    actorStaffId: string,
    now = new Date(),
  ): Promise<InventoryDetail> {
    await withCoordinatedTransaction(this.database, async (transaction) => {
      const item = await transaction
        .selectFrom("inventory_items")
        .select(["id", "status", "catalog_published"])
        .where("id", "=", itemId)
        .forUpdate()
        .executeTakeFirst();
      if (!item)
        throw new HttpError(
          404,
          "INVENTORY_ITEM_NOT_FOUND",
          "No encontramos esa prenda.",
        );
      if (item.status !== "available")
        throw new HttpError(
          409,
          "ITEM_NOT_EDITABLE",
          "La ficha está cerrada porque la prenda ya tuvo una salida.",
        );
      const photo = await transaction
        .selectFrom("inventory_photos")
        .selectAll()
        .where("id", "=", photoId)
        .where("inventory_item_id", "=", itemId)
        .forUpdate()
        .executeTakeFirst();
      if (!photo)
        throw new HttpError(404, "PHOTO_NOT_FOUND", "No encontramos esa foto.");
      if (item.catalog_published) {
        const other = await transaction
          .selectFrom("inventory_photos")
          .select("id")
          .where("inventory_item_id", "=", itemId)
          .where("id", "!=", photoId)
          .executeTakeFirst();
        keepPublishedPhoto(true, other ? 1 : 0);
      }
      await transaction
        .deleteFrom("inventory_photos")
        .where("id", "=", photoId)
        .execute();
      await transaction
        .insertInto("outbox_messages")
        .values(createMediaCleanupMessage(photo.object_key, now))
        .execute();
      await this.#recordHistory(
        transaction,
        itemId,
        actorStaffId,
        "photo_removed",
        { photoId, byteSize: photo.byte_size },
        { photoId, removed: true },
        null,
        now,
      );
    });
    return this.get(itemId, now);
  }

  async applyPhotoChanges(
    itemId: string,
    photoIds: readonly string[],
    deletePhotoIds: readonly string[],
    actorStaffId: string,
    now = new Date(),
  ): Promise<InventoryDetail> {
    await withCoordinatedTransaction(this.database, async (transaction) => {
      const item = await transaction
        .selectFrom("inventory_items")
        .select(["id", "status", "catalog_published"])
        .where("id", "=", itemId)
        .forUpdate()
        .executeTakeFirst();
      if (!item)
        throw new HttpError(
          404,
          "INVENTORY_ITEM_NOT_FOUND",
          "No encontramos esa prenda.",
        );
      if (item.status !== "available")
        throw new HttpError(
          409,
          "ITEM_NOT_EDITABLE",
          "La ficha está cerrada porque la prenda ya tuvo una salida.",
        );

      const current = await transaction
        .selectFrom("inventory_photos")
        .selectAll()
        .where("inventory_item_id", "=", itemId)
        .orderBy("position", "asc")
        .forUpdate()
        .execute();
      const allRequestedIds = [...photoIds, ...deletePhotoIds];
      if (
        new Set(photoIds).size !== photoIds.length ||
        new Set(deletePhotoIds).size !== deletePhotoIds.length ||
        new Set(allRequestedIds).size !== allRequestedIds.length ||
        allRequestedIds.length !== current.length ||
        allRequestedIds.some((id) => !current.some((photo) => photo.id === id))
      ) {
        throw new HttpError(
          409,
          "PHOTO_CHANGES_CONFLICT",
          "La lista de fotos cambió. Actualizá la ficha antes de guardar.",
        );
      }

      keepPublishedPhoto(item.catalog_published, photoIds.length);
      const survivingCurrentIds = current
        .filter((photo) => !deletePhotoIds.includes(photo.id))
        .map((photo) => photo.id);
      for (const photo of current) {
        if (!deletePhotoIds.includes(photo.id)) continue;
        await transaction
          .deleteFrom("inventory_photos")
          .where("id", "=", photo.id)
          .execute();
        await transaction
          .insertInto("outbox_messages")
          .values(createMediaCleanupMessage(photo.object_key, now))
          .execute();
        await this.#recordHistory(
          transaction,
          itemId,
          actorStaffId,
          "photo_removed",
          { photoId: photo.id, byteSize: photo.byte_size },
          { photoId: photo.id, removed: true },
          null,
          now,
        );
      }

      if (
        photoIds.length !== survivingCurrentIds.length ||
        photoIds.some((id, index) => id !== survivingCurrentIds[index])
      ) {
        await transaction
          .updateTable("inventory_photos")
          .set({ position: sql`position + 100000` })
          .where("inventory_item_id", "=", itemId)
          .execute();
        for (const [index, id] of photoIds.entries()) {
          await transaction
            .updateTable("inventory_photos")
            .set({ position: (index + 1) * 10 })
            .where("id", "=", id)
            .execute();
        }
        await this.#recordHistory(
          transaction,
          itemId,
          actorStaffId,
          "photos_reordered",
          { photoIds: survivingCurrentIds },
          { photoIds: [...photoIds] },
          null,
          now,
        );
      }
    });
    return this.get(itemId, now);
  }

  async reorderPhotos(
    itemId: string,
    photoIds: readonly string[],
    actorStaffId: string,
    now = new Date(),
  ): Promise<InventoryDetail> {
    await withCoordinatedTransaction(this.database, async (transaction) => {
      const item = await transaction
        .selectFrom("inventory_items")
        .select(["id", "status"])
        .where("id", "=", itemId)
        .forUpdate()
        .executeTakeFirst();
      if (!item)
        throw new HttpError(
          404,
          "INVENTORY_ITEM_NOT_FOUND",
          "No encontramos esa prenda.",
        );
      if (item.status !== "available")
        throw new HttpError(
          409,
          "ITEM_NOT_EDITABLE",
          "La ficha está cerrada porque la prenda ya tuvo una salida.",
        );
      const rows = await transaction
        .selectFrom("inventory_photos")
        .select("id")
        .where("inventory_item_id", "=", itemId)
        .forUpdate()
        .execute();
      if (
        rows.length !== photoIds.length ||
        new Set(photoIds).size !== photoIds.length ||
        photoIds.some((id) => !rows.some((row) => row.id === id))
      ) {
        throw new HttpError(
          409,
          "PHOTO_ORDER_CONFLICT",
          "La lista de fotos cambió. Actualizá la ficha.",
        );
      }
      const current = await transaction
        .selectFrom("inventory_photos")
        .select(["id", "position"])
        .where("inventory_item_id", "=", itemId)
        .orderBy("position", "asc")
        .execute();
      await transaction
        .updateTable("inventory_photos")
        .set({ position: sql`position + 100000` })
        .where("inventory_item_id", "=", itemId)
        .execute();
      for (const [index, id] of photoIds.entries()) {
        await transaction
          .updateTable("inventory_photos")
          .set({ position: (index + 1) * 10 })
          .where("id", "=", id)
          .execute();
      }
      await this.#recordHistory(
        transaction,
        itemId,
        actorStaffId,
        "photos_reordered",
        { photoIds: current.map((photo) => photo.id) },
        { photoIds: [...photoIds] },
        null,
        now,
      );
    });
    return this.get(itemId);
  }

  async processExpiredUploadIntents(now = new Date()): Promise<number> {
    if (!this.mediaStore) return 0;
    const threshold = new Date(now.getTime() - 15 * 60 * 1_000);
    const intents = await this.database
      .selectFrom("inventory_media_upload_intents")
      .select(["id", "object_key"])
      .where("status", "in", ["pending", "cleanup_pending"])
      .where("created_at", "<", threshold)
      .orderBy("created_at", "asc")
      .limit(100)
      .execute();
    let cleaned = 0;
    for (const intent of intents) {
      const claimed = await this.database
        .updateTable("inventory_media_upload_intents")
        .set({ status: "cleanup_pending", updated_at: now })
        .where("id", "=", intent.id)
        .where("status", "in", ["pending", "cleanup_pending"])
        .returning("id")
        .executeTakeFirst();
      if (!claimed) continue;
      await this.mediaStore.delete(intent.object_key);
      await this.#markIntentCleaned(intent.id, now);
      cleaned += 1;
    }
    return cleaned;
  }

  async #markIntentForCleanup(id: string, now: Date): Promise<void> {
    await this.database
      .updateTable("inventory_media_upload_intents")
      .set({ status: "cleanup_pending", updated_at: now })
      .where("id", "=", id)
      .where("status", "=", "pending")
      .execute();
  }

  async #markIntentCleaned(id: string, now: Date): Promise<void> {
    await this.database
      .updateTable("inventory_media_upload_intents")
      .set({ status: "cleaned", updated_at: now })
      .where("id", "=", id)
      .where("status", "in", ["pending", "cleanup_pending"])
      .execute();
  }

  async #validateClassification(
    transaction: Transaction<DatabaseSchema>,
    categoryId: string | null,
    subcategoryId: string | null,
    segmentId: string | null,
  ): Promise<void> {
    if (subcategoryId && !categoryId)
      throw new HttpError(
        400,
        "CATEGORY_REQUIRED",
        "Seleccioná una categoría para la subcategoría.",
      );
    if (categoryId) {
      const category = await transaction
        .selectFrom("inventory_categories")
        .select("id")
        .where("id", "=", categoryId)
        .where("is_active", "=", true)
        .executeTakeFirst();
      if (!category)
        throw new HttpError(
          400,
          "CATEGORY_NOT_FOUND",
          "La categoría seleccionada no está disponible.",
        );
    }
    if (subcategoryId) {
      const subcategory = await transaction
        .selectFrom("inventory_subcategories")
        .select(["id", "category_id"])
        .where("id", "=", subcategoryId)
        .where("is_active", "=", true)
        .executeTakeFirst();
      if (!subcategory || subcategory.category_id !== categoryId)
        throw new HttpError(
          400,
          "SUBCATEGORY_MISMATCH",
          "La subcategoría no corresponde a la categoría seleccionada.",
        );
    }
    if (segmentId) {
      const segment = await transaction
        .selectFrom("inventory_segments")
        .select("id")
        .where("id", "=", segmentId)
        .where("is_active", "=", true)
        .executeTakeFirst();
      if (!segment)
        throw new HttpError(
          400,
          "SEGMENT_NOT_FOUND",
          "El segmento seleccionado no está disponible.",
        );
    }
  }

  async #recordHistory(
    transaction: Transaction<DatabaseSchema>,
    itemId: string,
    actorStaffId: string,
    action:
      | "received"
      | "updated"
      | "returned"
      | "donated"
      | "photo_added"
      | "photo_replaced"
      | "photo_removed"
      | "photos_reordered"
      | "price_override_blocked",
    beforeState: unknown,
    afterState: unknown,
    reason: string | null,
    now: Date,
    eventId = randomUUID(),
  ): Promise<void> {
    await transaction
      .insertInto("inventory_item_history")
      .values({
        id: eventId,
        inventory_item_id: itemId,
        actor_staff_id: actorStaffId,
        action,
        reason,
        before_state: beforeState as Record<string, unknown> | null,
        after_state: afterState as Record<string, unknown>,
        created_at: now,
      })
      .execute();
  }

  #itemQuery(
    database: Kysely<DatabaseSchema> | Transaction<DatabaseSchema> = this
      .database,
  ) {
    return database
      .selectFrom("inventory_items")
      .innerJoin("suppliers", "suppliers.id", "inventory_items.supplier_id")
      .leftJoin(
        "inventory_categories",
        "inventory_categories.id",
        "inventory_items.category_id",
      )
      .leftJoin(
        "inventory_subcategories",
        "inventory_subcategories.id",
        "inventory_items.subcategory_id",
      )
      .leftJoin(
        "inventory_segments",
        "inventory_segments.id",
        "inventory_items.segment_id",
      )
      .select(itemProjection());
  }

  async #bumpPricingRevision(
    transaction: Transaction<DatabaseSchema>,
    now: Date,
  ): Promise<void> {
    await transaction
      .updateTable("system_write_coordinator")
      .set((expression) => ({
        revision: expression("revision", "+", 1),
        updated_at: now,
      }))
      .where("singleton_id", "=", 1)
      .execute();
  }
}
