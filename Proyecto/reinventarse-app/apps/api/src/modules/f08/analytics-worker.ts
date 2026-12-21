import { Decimal } from "decimal.js";
import { sql } from "kysely";
import {
  dispatchSaleAnalytics,
  type SaleAnalyticsPayload,
  type SaleAnalyticsTransport,
  type SaleRevisionPayload,
} from "../f05/application/analytics-outbox.js";
import { businessDate } from "../f03/domain/rules.js";
import { measurementBody, type readClient } from "./google-analytics.js";
import { reportPeriod, type ReportDatabase } from "./report-snapshot.js";

export async function runAnalyticsBatch(
  db: ReportDatabase,
  transport: SaleAnalyticsTransport,
  since: Date,
  clock = () => new Date(),
) {
  const now = clock();
  const recovered = await db
    .updateTable("f08_analytics_outbox")
    .set({
      status: "failed",
      lease_until: null,
      last_error_code: "analytics_delivery_uncertain",
    })
    .where("created_at", ">=", since)
    .where("status", "=", "leased")
    .where("lease_until", "<=", now)
    .executeTakeFirst();
  let attempted = 0;
  while (
    attempted < 30 &&
    (await dispatchSaleAnalytics(db, transport, clock, {
      restricted: true,
      since,
    }))
  )
    attempted++;
  return { attempted, expiredLeases: Number(recovered.numUpdatedRows) };
}

export async function analyticsDeliveryStatus(db: ReportDatabase, since: Date) {
  const { rows } = await sql<{
    state: string;
    count: number;
    reason: string | null;
    maxAcceptedDelaySeconds: number | null;
    oldestPendingSeconds: number | null;
  }>`
    SELECT CASE status WHEN 'delivered' THEN 'http-accepted' ELSE status END AS state,
      count(*)::int, last_error_code AS reason,
      max(extract(epoch FROM delivered_at - created_at))::float8 AS "maxAcceptedDelaySeconds",
      max(extract(epoch FROM clock_timestamp() - created_at)) FILTER
        (WHERE status IN ('pending', 'leased'))::float8 AS "oldestPendingSeconds"
    FROM f08_analytics_outbox WHERE created_at >= ${since}
    GROUP BY status, last_error_code ORDER BY state, reason
  `.execute(db);
  return rows;
}

export async function reconcileAnalytics(
  db: ReportDatabase,
  reader: ReturnType<typeof readClient>,
  since: Date,
  from: string,
  to: string,
) {
  const period = reportPeriod({ unit: "custom", from, to });
  const local = await db
    .selectFrom("f08_analytics_outbox")
    .select(["payload", "status"])
    .where("created_at", ">=", since)
    .where("created_at", ">=", new Date(period.fromInclusive))
    .where("created_at", "<", new Date(period.toExclusive))
    .limit(10001)
    .execute();
  if (local.length > 10000)
    throw new Error("Seleccioná un período de conciliación más corto.");
  const expected = new Map<
    string,
    { count: number; quantity: number; amount: Decimal; accepted: number }
  >();
  for (const row of local) {
    const payload = row.payload as unknown as
      SaleAnalyticsPayload | SaleRevisionPayload;
    const day = businessDate(new Date(payload.occurredAt)).replaceAll("-", "");
    for (const event of measurementBody(payload, "1.1").events) {
      const key = day + "/" + event.name;
      const total = expected.get(key) ?? {
        count: 0,
        quantity: 0,
        amount: new Decimal(0),
        accepted: 0,
      };
      total.count++;
      total.quantity += event.params.rv_units;
      total.amount = total.amount.add(event.params.value);
      if (row.status === "delivered") total.accepted++;
      expected.set(key, total);
    }
  }
  const reported = await reader.sales({ startDate: from, endDate: to });
  const observed = new Map(
    reported.map((row) => [row.date + "/" + row.type, row]),
  );
  return [...new Set([...expected.keys(), ...observed.keys()])]
    .sort()
    .map((key) => {
      const local = expected.get(key);
      const remote = observed.get(key);
      const planned = {
        count: local?.count ?? 0,
        quantity: local?.quantity ?? 0,
        amount: local?.amount.toFixed(2) ?? "0.00",
      };
      const processed = {
        count: remote?.count ?? 0,
        quantity: remote ? new Decimal(remote.quantity ?? "NaN").toNumber() : 0,
        amount: remote
          ? new Decimal(remote.amount ?? "NaN").toFixed(2)
          : "0.00",
      };
      return {
        key,
        planned,
        httpAccepted: local?.accepted ?? 0,
        processed,
        matches:
          planned.count === processed.count &&
          planned.quantity === processed.quantity &&
          planned.amount === processed.amount,
      };
    });
}
