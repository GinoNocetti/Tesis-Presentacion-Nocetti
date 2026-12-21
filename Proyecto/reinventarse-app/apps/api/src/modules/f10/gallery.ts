import { createHash, randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { MaxInventoryPhotos } from "@reinventarse/contracts";
import { withCoordinatedTransaction } from "../../database/connection.js";
import type { DatabaseSchema } from "../../database/types.js";
import { HttpError } from "../../http/errors.js";
import { sanitizeInventoryPhoto } from "../f03/application/inventory-photo-image.js";
import { createMediaCleanupMessage } from "../f03/application/media-cleanup.js";
import type { PrivateMediaStore } from "../f03/infrastructure/media-store.js";

const draftLifetime = 15 * 60_000;
const changed = () =>
  new HttpError(
    409,
    "PHOTO_CHANGES_CONFLICT",
    "La galería guardada cambió. Volvé a cargarla antes de guardar.",
  );
const expired = () =>
  new HttpError(
    409,
    "PHOTO_DRAFT_EXPIRED",
    "La preparación de una foto venció. Volvé a guardar el borrador.",
  );

export function galleryRevision(
  photos: readonly { id: string; object_key: string }[],
) {
  return createHash("sha256")
    .update(
      JSON.stringify(photos.map(({ id, object_key }) => [id, object_key])),
    )
    .digest("hex");
}

export interface GallerySlot {
  photoId?: string;
  draftId?: string;
}

export class CatalogGallery {
  constructor(
    private readonly db: Kysely<DatabaseSchema>,
    private readonly mediaStore: PrivateMediaStore | null,
  ) {}

  async stage(
    itemId: string,
    actor: string,
    bytes: Buffer,
    contentType: string,
  ) {
    const store = this.mediaStore;
    if (!store)
      throw new HttpError(
        503,
        "PRIVATE_MEDIA_UNAVAILABLE",
        "Las fotos privadas no están disponibles.",
      );
    const image = await sanitizeInventoryPhoto(bytes, contentType);
    const id = randomUUID();
    const key = `inventory/${itemId}/${id}.jpg`;
    const now = new Date();
    await withCoordinatedTransaction(this.db, async (trx) => {
      const item = await trx
        .selectFrom("inventory_items")
        .select("status")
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
      const pending = await trx
        .selectFrom("inventory_media_upload_intents")
        .select((eb) => eb.fn.countAll<string>().as("count"))
        .where("inventory_item_id", "=", itemId)
        .where("actor_staff_id", "=", actor)
        .where("status", "=", "pending")
        .where("created_at", ">", new Date(+now - draftLifetime))
        .executeTakeFirstOrThrow();
      if (Number(pending.count) >= MaxInventoryPhotos)
        throw new HttpError(
          409,
          "PHOTO_DRAFT_LIMIT",
          "Hay cargas pendientes. Esperá su limpieza antes de reintentar.",
        );
      await trx
        .insertInto("inventory_media_upload_intents")
        .values({
          id,
          inventory_item_id: itemId,
          actor_staff_id: actor,
          object_key: key,
          status: "pending",
          created_at: now,
          updated_at: now,
        })
        .execute();
    });
    try {
      const { generation } = await store.upload(key, image.bytes);
      const ready = await this.db
        .updateTable("inventory_media_upload_intents")
        .set({
          draft_metadata: {
            byteSize: image.bytes.byteLength,
            width: image.width,
            height: image.height,
            generation,
          },
          updated_at: new Date(),
        })
        .where("id", "=", id)
        .where("status", "=", "pending")
        .returning("id")
        .executeTakeFirst();
      if (!ready) {
        await store.delete(key);
        throw expired();
      }
      return ready;
    } catch {
      await this.cleanup(itemId, actor, [id], false).catch(() => undefined);
      throw new HttpError(
        503,
        "MEDIA_UPLOAD_FAILED",
        "No pudimos preparar la foto. La galería guardada sigue disponible.",
      );
    }
  }

  async cleanup(
    itemId: string,
    actor: string,
    ids: string[],
    onlyDrafts = true,
  ) {
    if (!ids.length) return;
    const claimed = await this.db
      .updateTable("inventory_media_upload_intents")
      .set({ status: "cleanup_pending", updated_at: new Date() })
      .where("inventory_item_id", "=", itemId)
      .where("actor_staff_id", "=", actor)
      .where("id", "in", ids)
      .where("status", "=", "pending")
      .$if(onlyDrafts, (query) => query.where("draft_metadata", "is not", null))
      .returning(["id", "object_key"])
      .execute();
    if (!this.mediaStore) return;
    for (const { id, object_key } of claimed) {
      try {
        await this.mediaStore.delete(object_key);
        await this.db
          .updateTable("inventory_media_upload_intents")
          .set({ status: "cleaned", updated_at: new Date() })
          .where("id", "=", id)
          .execute();
      } catch {
        // The existing media recovery job retries objects marked for cleanup.
      }
    }
  }

  async save(
    itemId: string,
    actor: string,
    expected: string,
    slots: GallerySlot[],
  ) {
    if (slots.length > MaxInventoryPhotos)
      throw new HttpError(
        409,
        "PHOTO_LIMIT",
        "Cada prenda admite hasta 10 fotografías.",
      );
    const retained = slots.flatMap(({ photoId }) => (photoId ? [photoId] : []));
    const draftIds = slots.flatMap(({ draftId }) => (draftId ? [draftId] : []));
    if (
      new Set(retained).size !== retained.length ||
      new Set(draftIds).size !== draftIds.length ||
      slots.some(({ photoId, draftId }) => !photoId && !draftId)
    )
      throw new HttpError(
        400,
        "PHOTO_GALLERY_INVALID",
        "La galería incluye referencias duplicadas o incompletas.",
      );
    await withCoordinatedTransaction(this.db, async (trx) => {
      const now = new Date();
      const item = await trx
        .selectFrom("inventory_items")
        .select(["status", "catalog_published"])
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
      if (item.catalog_published && !slots.length)
        throw new HttpError(
          409,
          "CATALOG_LAST_PHOTO_REQUIRED",
          "Agregá otra foto o despublicá la prenda antes de eliminar la última.",
        );
      const photos = await trx
        .selectFrom("inventory_photos")
        .selectAll()
        .where("inventory_item_id", "=", itemId)
        .orderBy("position")
        .orderBy("id")
        .forUpdate()
        .execute();
      const byId = new Map(photos.map((photo) => [photo.id, photo]));
      if (
        galleryRevision(photos) !== expected ||
        retained.some((id) => !byId.has(id))
      )
        throw changed();
      const drafts = draftIds.length
        ? await trx
            .selectFrom("inventory_media_upload_intents")
            .selectAll()
            .where("inventory_item_id", "=", itemId)
            .where("actor_staff_id", "=", actor)
            .where("id", "in", draftIds)
            .where("status", "=", "pending")
            .where("draft_metadata", "is not", null)
            .where("created_at", ">", new Date(+now - draftLifetime))
            .forUpdate()
            .execute()
        : [];
      if (drafts.length !== draftIds.length) throw expired();
      const byDraft = new Map(drafts.map((draft) => [draft.id, draft]));
      const removed = photos.filter((photo) => !retained.includes(photo.id));
      if (removed.length)
        await trx
          .deleteFrom("inventory_photos")
          .where(
            "id",
            "in",
            removed.map(({ id }) => id),
          )
          .execute();
      await trx
        .updateTable("inventory_photos")
        .set({ position: sql`position + 100000` })
        .where("inventory_item_id", "=", itemId)
        .execute();
      const obsolete = removed.map(({ object_key }) => object_key);
      for (const [index, { photoId, draftId }] of slots.entries()) {
        const original = photoId ? byId.get(photoId) : undefined;
        const draft = draftId ? byDraft.get(draftId) : undefined;
        const position = (index + 1) * 10;
        if (draft?.draft_metadata) {
          const { width, height, byteSize, generation } = draft.draft_metadata;
          const fields = {
            object_key: draft.object_key,
            byte_size: byteSize,
            width,
            height,
            generation,
            position,
            created_at: now,
          };
          if (original) {
            await trx
              .updateTable("inventory_photos")
              .set(fields)
              .where("id", "=", original.id)
              .execute();
            obsolete.push(original.object_key);
          } else
            await trx
              .insertInto("inventory_photos")
              .values({
                ...fields,
                id: draft.id,
                inventory_item_id: itemId,
                content_type: "image/jpeg",
              })
              .execute();
        } else if (original)
          await trx
            .updateTable("inventory_photos")
            .set({ position })
            .where("id", "=", original.id)
            .execute();
      }
      if (draftIds.length)
        await trx
          .updateTable("inventory_media_upload_intents")
          .set({ status: "associated", draft_metadata: null, updated_at: now })
          .where("id", "in", draftIds)
          .execute();
      if (obsolete.length)
        await trx
          .insertInto("outbox_messages")
          .values(obsolete.map((key) => createMediaCleanupMessage(key, now)))
          .execute();
      await trx
        .insertInto("inventory_item_history")
        .values({
          id: randomUUID(),
          inventory_item_id: itemId,
          actor_staff_id: actor,
          action: "photos_reordered",
          before_state: { photoIds: photos.map(({ id }) => id) },
          after_state: {
            photoIds: slots.map(({ photoId, draftId }) => photoId ?? draftId),
            replaced: slots.flatMap(({ photoId, draftId }) =>
              photoId && draftId ? [photoId] : [],
            ),
          },
          reason: "Guardado de galería de Catálogo público",
          created_at: now,
        })
        .execute();
    });
  }
}
