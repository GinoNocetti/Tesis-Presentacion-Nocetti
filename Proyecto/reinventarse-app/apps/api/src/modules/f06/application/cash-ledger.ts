import { sql, type Kysely } from "kysely";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";

export const cashLedger = sql`
  SELECT movement.*, CASE
    WHEN sale_id IS NOT NULL OR direct_kind = 'contribution' THEN amount
    ELSE -amount
  END AS signed_amount
  FROM economic_cash_movements AS movement
  WHERE movement.active
`;

export async function requireRecordedFunds(
  db: Kysely<DatabaseSchema>,
  method: "cash" | "transfer",
  amount: string,
  intentId?: string,
) {
  const {
    rows: [result],
  } = await sql<{ enough: boolean }>`
    WITH ledger AS (${cashLedger})
    SELECT (
      (CASE WHEN ${method} = 'cash' THEN fund.cash ELSE fund.transfer END)
      + coalesce((SELECT sum(signed_amount) FROM ledger WHERE method = ${method}), 0)
      + coalesce((SELECT sum(amount) FROM ledger WHERE destination_method = ${method}), 0)
      - coalesce((SELECT sum(amount) FROM withdrawal_intents WHERE method = ${method}
          AND status IN ('protected','uncertain') AND id IS DISTINCT FROM ${intentId ?? null}::uuid), 0)
    ) >= ${amount}::numeric AS enough
    FROM opening_fund fund WHERE singleton_id = 1
  `.execute(db);
  if (!result?.enough) {
    throw new HttpError(
      409,
      "CASH_FUNDS_UNAVAILABLE",
      result
        ? "El medio no tiene fondos registrados suficientes para esta entrega. Revisá Caja."
        : "Registrá el fondo inicial para comprobar el dinero disponible.",
    );
  }
}
