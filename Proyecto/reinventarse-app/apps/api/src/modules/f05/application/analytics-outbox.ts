import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import type { DatabaseSchema } from "../../../database/types.js";

export const saleConfirmedEvent = "analytics.sale-confirmed.v1";
export const saleRevisedEvent = "analytics.sale-revised.v1";
export const saleAnalyticsEvents = [saleConfirmedEvent, saleRevisedEvent] as const;
export interface SaleAnalyticsPayload {
  transactionId: string;
  occurredAt: string;
  currency: "ARS";
  quantity: number;
  value: string;
  channel?: "order";
}

export interface SaleRevisionPayload {
  revisionId: string;
  transactionId: string;
  occurredAt: string;
  currency: "ARS";
  parts: readonly {
    kind: "void" | "price" | "exchange-reversal" | "exchange-replacement" | "retained";
    quantity: number;
    value: string;
    retained?: string;
  }[];
}

export function createSaleAnalyticsMessage(
  payload: SaleAnalyticsPayload,
  now: Date,
) {
  return {
    id: randomUUID(),
    message_type: saleConfirmedEvent,
    payload: { ...payload },
    status: "pending" as const,
    available_at: now,
    lease_until: null,
    last_error_code: null,
    created_at: now,
    delivered_at: null,
  };
}

export interface SaleAnalyticsTransport {
  send(
    payload: SaleAnalyticsPayload | SaleRevisionPayload,
  ): Promise<"delivered" | "not-sent" | "uncertain" | "rejected">;
}

// Explicit activation requires the approved Analytics contract and a dedicated worker role.
export async function dispatchSaleAnalytics(
  database: Kysely<DatabaseSchema>,
  transport: SaleAnalyticsTransport,
  clock = () => new Date(),
  options?: { restricted?: boolean; since?: Date },
) {
  const now = clock();
  const leaseUntil = new Date(now.getTime() + 60_000);
  const outbox = options?.restricted ? "f08_analytics_outbox" : "outbox_messages";
  const message = await database.transaction().execute(async (transaction) => {
    let pending = transaction
      .selectFrom(outbox)
      .select("id")
      .where("message_type", "in", saleAnalyticsEvents)
      .where("status", "=", "pending")
      .where("available_at", "<=", now);
    if (options?.since) pending = pending.where("created_at", ">=", options.since);
    const next = await pending
      .orderBy("available_at")
      .orderBy("id")
      .limit(1)
      .forUpdate()
      .skipLocked()
      .executeTakeFirst();
    if (!next) return null;
    return transaction
      .updateTable(outbox)
      .set({
        status: "leased",
        lease_until: leaseUntil,
        attempt_count: sql`attempt_count + 1`,
      })
      .where("id", "=", next.id)
      .returning(["id", "payload", "created_at"])
      .executeTakeFirstOrThrow();
  });
  if (!message) return false;
  const payload = message.payload as unknown as SaleAnalyticsPayload | SaleRevisionPayload;
  // Retain the occurrence timestamp and stop if the agreed acceptance window elapsed.
  const tooOld =
    now.getTime() - message.created_at.getTime() >= 72 * 60 * 60 * 1000;
  let outcome: Awaited<ReturnType<SaleAnalyticsTransport["send"]>> =
    "uncertain";
  if (!tooOld) {
    try {
      outcome = await transport.send(payload);
    } catch {
      /* A transport failure can happen after the receiver accepts the event. */
    }
  }
  const resolvedAt = clock();
  const state =
    outcome === "delivered"
      ? {
          status: "delivered" as const,
          delivered_at: resolvedAt,
          last_error_code: null,
        }
      : outcome === "not-sent"
        ? {
            status: "pending" as const,
            available_at: new Date(resolvedAt.getTime() + 60_000),
            last_error_code: "analytics_not_sent",
          }
        : {
            status: "failed" as const,
            last_error_code: tooOld
              ? "analytics_window_elapsed"
              : outcome === "rejected" ? "analytics_rejected" : "analytics_delivery_uncertain",
          };
  await database
    .updateTable(outbox)
    .set({ ...state, lease_until: null })
    .where("id", "=", message.id)
    .where("status", "=", "leased")
    .where("lease_until", "=", leaseUntil)
    .execute();
  return true;
}
