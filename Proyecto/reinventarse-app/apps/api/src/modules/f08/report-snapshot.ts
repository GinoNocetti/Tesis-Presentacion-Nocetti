import { sql, type Kysely, type Transaction } from "kysely";
import { DateTime } from "luxon";
import type { DatabaseSchema } from "../../database/types.js";
import { HttpError } from "../../http/errors.js";
import { zone } from "../f04/domain/time.js";

export type ReportDatabase = Kysely<DatabaseSchema>;
export type ReportPeriodInput =
  | { unit: "day" | "week" | "month" | "year"; date: string }
  | { unit: "custom"; from: string; to: string };

export function reportPeriod(input: ReportPeriodInput) {
  const start = localDate(input.unit === "custom" ? input.from : input.date);
  const from = input.unit === "custom" ? start : start.startOf(input.unit);
  const until =
    input.unit === "custom"
      ? localDate(input.to).plus({ days: 1 })
      : from.plus({ [input.unit + "s"]: 1 });

  if (until <= from || from.year < 1 || until.year > 9999)
    throw new HttpError(
      400,
      "REPORT_PERIOD_INVALID",
      "Revisá el orden de las fechas.",
    );

  return {
    unit: input.unit,
    from: from.toISODate()!,
    to: until.minus({ days: 1 }).toISODate()!,
    fromInclusive: from.toUTC().toISO()!,
    toExclusive: until.toUTC().toISO()!,
  };
}

function localDate(value: string) {
  const date = DateTime.fromISO(value, { zone });
  if (!date.isValid || date.toISODate() !== value || date.year < 1)
    throw new HttpError(
      400,
      "REPORT_DATE_INVALID",
      "Ingresá una fecha de calendario válida.",
    );
  return date.startOf("day");
}

export type ReportPeriod = ReturnType<typeof reportPeriod>;
export type ReportPeriods = { first: ReportPeriod; second?: ReportPeriod };

export function timelineGrain(period: ReportPeriod) {
  const days =
    (Date.parse(period.to) - Date.parse(period.from)) / 86_400_000 + 1;
  if (days <= 45) return "day";
  if (days <= 140) return "week";
  if (days <= 1_095) return "month";
  return "year";
}

export function reportBucket(
  timestamp: ReturnType<typeof sql>,
  periods: ReportPeriods,
  grainFor = timelineGrain,
) {
  const grain = sql`CASE WHEN w.window_key = 'second' THEN ${grainFor(periods.second ?? periods.first)} ELSE ${grainFor(periods.first)} END`;
  return sql`greatest(date_trunc(${grain}, ${timestamp} AT TIME ZONE ${zone})::date, (w.starts_at AT TIME ZONE ${zone})::date)`;
}

export function reportWindows(periods: ReportPeriods) {
  const values = (period: ReportPeriod, key: "first" | "second") =>
    sql`(${key}::text, ${period.fromInclusive}::timestamptz, ${period.toExclusive}::timestamptz)`;
  return sql`VALUES ${values(periods.first, "first")}${periods.second ? sql`, ${values(periods.second, "second")}` : sql``}`;
}

export async function readReportSnapshot<Result>(
  database: ReportDatabase,
  read: (transaction: Transaction<DatabaseSchema>, at: Date) => Promise<Result>,
  clock?: () => Date,
) {
  return database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (transaction) => {
      await sql`SET LOCAL statement_timeout = '5s'`.execute(transaction);
      const {
        rows: [snapshot],
      } = await sql<{ at: Date; revision: string }>`
        SELECT statement_timestamp() AS at, pg_current_snapshot()::text AS revision
      `.execute(transaction);
      if (!snapshot) throw new Error("Report snapshot coordinator is missing");
      const at = clock?.() ?? snapshot.at;
      const data = await read(transaction, at);
      return {
        snapshot: {
          at: at.toISOString(),
          revision: snapshot.revision,
          source: "postgresql" as const,
          currency: "ARS" as const,
          zone,
        },
        data,
      };
    });
}

export function decimalDifference(second: string, first: string) {
  const difference =
    BigInt(second.replace(".", "")) - BigInt(first.replace(".", ""));
  const digits = (difference < 0n ? -difference : difference)
    .toString()
    .padStart(3, "0");
  return `${difference < 0n ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
