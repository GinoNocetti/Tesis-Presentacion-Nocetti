import { sql, type Kysely } from "kysely";
import type { DatabaseSchema } from "../types.js";
import { saleAnalyticsEvents } from "../../modules/f05/application/analytics-outbox.js";
import { orderMailEvents, orderMailUncertain } from "../../modules/f11/mail-policy.js";

export async function recoverExpiredOutboxLeases(
  database: Kysely<DatabaseSchema>,
  now = new Date(),
): Promise<number> {
  const recovered = await database
    .updateTable("outbox_messages")
    .set({
      status: sql`CASE WHEN message_type IN (${sql.join([...saleAnalyticsEvents, ...orderMailEvents])}) THEN 'failed' ELSE 'pending' END`,
      lease_until: null,
      available_at: now,
      last_error_code: sql`CASE WHEN message_type IN (${sql.join(orderMailEvents)}) THEN ${orderMailUncertain}
        WHEN message_type IN (${sql.join(saleAnalyticsEvents)}) THEN 'analytics_delivery_uncertain' ELSE 'lease_expired' END`,
    })
    .where("status", "=", "leased")
    .where("lease_until", "is not", null)
    .where("lease_until", "<=", now)
    .returning("id")
    .execute();
  return recovered.length;
}
