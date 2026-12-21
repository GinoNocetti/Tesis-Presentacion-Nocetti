import type { Correction, CorrectionResult } from "@reinventarse/contracts";
import { sql, type Transaction } from "kysely";
import type { DatabaseSchema } from "../../database/types.js";
import {
  saleRevisedEvent,
  type SaleRevisionPayload,
} from "../f05/application/analytics-outbox.js";
import { decimalDifference } from "./report-snapshot.js";

type Tx = Transaction<DatabaseSchema>;
type SaleCorrection = Extract<
  Correction,
  { kind: "void" | "price" | "exchange" }
>;

export async function analyticsCorrectionPosition(
  tx: Tx,
  correction: Correction,
) {
  if (
    correction.kind !== "void" &&
    correction.kind !== "price" &&
    correction.kind !== "exchange"
  )
    return null;
  const line = correction.kind !== "void";
  const filter = line ? correction.lineId : correction.saleId;
  const point = await tx
    .selectFrom("economic_sale_lines")
    .select([
      "sale_id as transactionId",
      sql<number>`count(*) FILTER (WHERE active)::int`.as("quantity"),
      sql<string>`coalesce(sum(final_price) FILTER (WHERE active), 0)::numeric(38,2)::text`.as(
        "value",
      ),
    ])
    .where(line ? "id" : "sale_id", "=", filter)
    .groupBy("sale_id")
    .executeTakeFirstOrThrow();
  return { ...point, correction } as typeof point & {
    correction: SaleCorrection;
  };
}

export async function queueAnalyticsCorrection(
  tx: Tx,
  before: NonNullable<Awaited<ReturnType<typeof analyticsCorrectionPosition>>>,
  result: CorrectionResult,
  at: Date,
) {
  const after = await analyticsCorrectionPosition(tx, before.correction);
  if (!after) throw new Error("Missing analytics correction position");
  const kind = before.correction.kind;
  const parts: SaleRevisionPayload["parts"][number][] = [
    {
      kind: kind === "exchange" ? "exchange-reversal" : kind,
      quantity: after.quantity - before.quantity,
      value: decimalDifference(after.value, before.value),
    },
  ];
  if (kind === "exchange" && result.replacementSaleId) {
    const replacement = await analyticsCorrectionPosition(tx, {
      kind: "void",
      saleId: result.replacementSaleId,
      reason: before.correction.reason,
    });
    if (!replacement) throw new Error("Missing analytics replacement");
    parts.push({
      kind: "exchange-replacement",
      quantity: replacement.quantity,
      value: replacement.value,
    });
    const retained = decimalDifference(before.value, replacement.value);
    if (!retained.startsWith("-") && retained !== "0.00")
      parts.push({ kind: "retained", quantity: 0, value: "0.00", retained });
  }
  const payload: SaleRevisionPayload = {
    revisionId: result.id,
    transactionId: before.transactionId,
    currency: "ARS",
    occurredAt: at.toISOString(),
    parts,
  };
  await tx
    .insertInto("outbox_messages")
    .values({
      id: result.id,
      message_type: saleRevisedEvent,
      payload: { ...payload },
      status: "pending",
      available_at: at,
      lease_until: null,
      last_error_code: null,
      created_at: at,
      delivered_at: null,
    })
    .execute();
}
