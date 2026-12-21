import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import type { DatabaseSchema } from "../../../database/types.js";
import type { PrivateMediaStore } from "../infrastructure/media-store.js";

const LEASE_MS = 60_000;
const MAX_ATTEMPTS = 8;
const MAX_BATCH = 50;

function objectKeyFromPayload(payload: Record<string, unknown>): string | null {
  const value = payload.objectKey;
  return typeof value === "string" &&
    /^inventory\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/i.test(value)
    ? value
    : null;
}

async function claimNext(database: Kysely<DatabaseSchema>, now: Date) {
  return database.transaction().execute(async (transaction) => {
    const message = await transaction
      .selectFrom("outbox_messages")
      .selectAll()
      .where("message_type", "=", "f03.media.delete_object")
      .where((expression) =>
        expression.or([
          expression.and([
            expression("status", "=", "pending"),
            expression("available_at", "<=", now),
          ]),
          expression.and([
            expression("status", "=", "leased"),
            expression("lease_until", "<=", now),
          ]),
        ]),
      )
      .orderBy("available_at", "asc")
      .forUpdate()
      .skipLocked()
      .executeTakeFirst();
    if (!message) return null;
    const leased = await transaction
      .updateTable("outbox_messages")
      .set({
        status: "leased",
        lease_until: new Date(now.getTime() + LEASE_MS),
        attempt_count: message.attempt_count + 1,
        last_error_code: null,
      })
      .where("id", "=", message.id)
      .returningAll()
      .executeTakeFirstOrThrow();
    return leased;
  });
}

export async function processF03MediaOutbox(
  database: Kysely<DatabaseSchema>,
  mediaStore: PrivateMediaStore,
  now = new Date(),
): Promise<{ readonly delivered: number; readonly failed: number }> {
  let delivered = 0;
  let failed = 0;
  for (let count = 0; count < MAX_BATCH; count += 1) {
    const message = await claimNext(database, new Date(now.getTime() + count));
    if (!message) break;
    const objectKey = objectKeyFromPayload(message.payload);
    try {
      if (!objectKey) throw new Error("invalid_media_cleanup_payload");
      await mediaStore.delete(objectKey);
      await database
        .updateTable("outbox_messages")
        .set({
          status: "delivered",
          lease_until: null,
          delivered_at: new Date(now.getTime() + count),
        })
        .where("id", "=", message.id)
        .where("status", "=", "leased")
        .execute();
      delivered += 1;
    } catch {
      const exhausted = message.attempt_count >= MAX_ATTEMPTS;
      const delayMs = Math.min(
        5 * 60_000,
        1_000 * 2 ** Math.min(message.attempt_count, 8),
      );
      await database
        .updateTable("outbox_messages")
        .set({
          status: exhausted ? "failed" : "pending",
          lease_until: null,
          available_at: new Date(now.getTime() + delayMs),
          last_error_code: objectKey
            ? "media_delete_failed"
            : "invalid_media_cleanup_payload",
        })
        .where("id", "=", message.id)
        .where("status", "=", "leased")
        .execute();
      failed += 1;
    }
  }
  return { delivered, failed };
}

export function createMediaCleanupMessage(objectKey: string, now: Date) {
  return {
    id: randomUUID(),
    message_type: "f03.media.delete_object",
    payload: { objectKey },
    status: "pending" as const,
    available_at: now,
    attempt_count: 0,
    created_at: now,
  };
}
