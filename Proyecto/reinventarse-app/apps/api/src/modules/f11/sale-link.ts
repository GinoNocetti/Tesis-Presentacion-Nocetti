import type { Kysely, Transaction } from "kysely";
import type { DatabaseSchema } from "../../database/types.js";
import { HttpError } from "../../http/errors.js";
import { requirePendingOrder } from "./order-lifetime.js";
export const ordersPermission = "orders.manage";

export async function validateOrderSelection(
  db: Kysely<DatabaseSchema>,
  orderId: string,
  codes: readonly string[],
  now: Date,
) {
  const order = await db
    .selectFrom("digital_orders")
    .select(["status", "created_at"])
    .where("id", "=", orderId)
    .executeTakeFirst();
  if (!order)
    throw new HttpError(404, "ORDER_NOT_FOUND", "No encontramos ese pedido.");
  requirePendingOrder(order, now);
  const lines = await db
    .selectFrom("digital_order_lines")
    .select("item_code")
    .where("order_id", "=", orderId)
    .execute();
  const allowed = new Set(lines.map(({ item_code }) => item_code));
  if (codes.some((code) => !allowed.has(code)))
    throw new HttpError(
      422,
      "ORDER_SELECTION_INVALID",
      "Solo podés concretar prendas de la solicitud original.",
    );
}

export async function linkCompletedOrder(
  tx: Transaction<DatabaseSchema>,
  orderId: string,
  saleId: string,
  actorId: string,
  now: Date,
) {
  const order = await tx
    .selectFrom("digital_orders")
    .select(["status", "created_at"])
    .where("id", "=", orderId)
    .executeTakeFirstOrThrow();
  requirePendingOrder(order, now);
  await tx
    .updateTable("digital_orders")
    .set({
      status: "completed",
      sale_id: saleId,
      closed_by: actorId,
      closed_at: now,
    })
    .where("id", "=", orderId)
    .where("status", "=", "pending")
    .returning("id")
    .executeTakeFirstOrThrow();
}
