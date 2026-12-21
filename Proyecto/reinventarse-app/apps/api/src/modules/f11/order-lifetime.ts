import { OrderValidityDays, type OrderStatus } from "@reinventarse/contracts";
import { sql } from "kysely";
import { HttpError } from "../../http/errors.js";

const validityMs = OrderValidityDays * 86_400_000;

export const orderExpiresAt = (createdAt: Date) =>
  new Date(createdAt.getTime() + validityMs);

export function orderStatusAt(now: Date) {
  return sql<OrderStatus>`case
    when o.status = 'pending' and o.created_at <= ${new Date(now.getTime() - validityMs)} then 'expired'
    when o.status = 'completed' and exists (
      select 1 from digital_order_lines line
      where line.order_id = o.id and not exists (
        select 1 from economic_sale_lines sold where sold.sale_id = o.sale_id and sold.item_id = line.item_id
      )
    ) then 'partially_completed'
    else o.status end`;
}

export function requirePendingOrder(
  order: { status: string; created_at: Date },
  now: Date,
) {
  if (order.status === "pending") {
    if (orderExpiresAt(order.created_at) <= now)
      throw new HttpError(
        409,
        "ORDER_EXPIRED",
        "El pedido venció. Consultá su detalle.",
      );
    return;
  }
  throw new HttpError(
    409,
    "ORDER_ALREADY_CLOSED",
    "El pedido ya fue cerrado. Consultá su detalle.",
  );
}
