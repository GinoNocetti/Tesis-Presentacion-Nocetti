import type { AccountCredit } from "@reinventarse/contracts";
import { sql, type Kysely } from "kysely";
import type { DatabaseSchema } from "../../../database/types.js";
import { sumMoney } from "../../f04/domain/money.js";

type History = Omit<NonNullable<AccountCredit["economics"]>, "used">;

export async function readCreditHistory(
  database: Kysely<DatabaseSchema>,
  ids: readonly string[],
  canSeeSales: boolean,
): Promise<Map<string, History>> {
  if (ids.length === 0) return new Map();
  const history = await sql<{
    id: string;
    original: string | null;
    reversed: boolean;
    reversalKind: "void" | "exchange" | null;
    reversalAmount: string | null;
    replacementSaleId: string | null;
  }>`
    WITH RECURSIVE credits AS (
      SELECT origin.id, origin.sale_line_id, origin.initial_amount, line.active,
        entry.amount AS opening_amount
      FROM credit_origins AS origin
      LEFT JOIN economic_sale_lines AS line ON line.id = origin.sale_line_id
      LEFT JOIN opening_balance_entries AS entry ON entry.id = origin.opening_entry_id
      WHERE origin.id = ANY(${ids}::uuid[])
    ), revisions AS (
      SELECT revision.id, revision.sale_line_id, revision.kind, revision.before_state, 0 AS depth
      FROM economic_corrections AS revision
      JOIN credits ON credits.sale_line_id = revision.sale_line_id
      WHERE revision.supersedes_id IS NULL
      UNION ALL
      SELECT next.id, next.sale_line_id, next.kind, next.before_state, previous.depth + 1
      FROM revisions AS previous
      JOIN economic_corrections AS next ON next.supersedes_id = previous.id
        AND next.sale_line_id = previous.sale_line_id
    ), first_change AS (
      SELECT DISTINCT ON (sale_line_id) sale_line_id, before_state
      FROM revisions
      WHERE kind IS NULL OR kind IN ('price', 'void', 'exchange')
      ORDER BY sale_line_id, depth, id
    )
    SELECT credits.id, CASE
        WHEN credits.sale_line_id IS NULL THEN credits.opening_amount::text
        WHEN first_change.sale_line_id IS NOT NULL THEN first_change.before_state #>> '{line,initial_amount}'
        WHEN credits.active IS TRUE THEN credits.initial_amount::text
      END AS original,
      credits.active IS FALSE AS reversed,
      CASE WHEN reversal.kind IN ('void', 'exchange') THEN reversal.kind END AS "reversalKind",
      reversal.before_state #>> '{line,initial_amount}' AS "reversalAmount",
      replacement.sale_id AS "replacementSaleId"
    FROM credits
    LEFT JOIN first_change ON first_change.sale_line_id = credits.sale_line_id
    LEFT JOIN economic_line_reversals AS reversed_line ON reversed_line.line_id = credits.sale_line_id
    LEFT JOIN economic_corrections AS reversal ON reversal.id = reversed_line.correction_id
    LEFT JOIN LATERAL (
      SELECT line.sale_id
      FROM economic_sale_lines AS line
      JOIN credit_origins AS origin ON origin.sale_line_id = line.id
      WHERE ${canSeeSales} AND reversal.kind = 'exchange'
        AND line.id::text = reversal.after_state #>> '{data,lineId}'
        AND line.sale_id::text = reversal.after_state #>> '{data,saleId}'
    ) AS replacement ON true
  `.execute(database);

  return new Map(
    history.rows.map((row) => [
      row.id,
      {
        original: historicalAmount(row.original),
        reversal: row.reversed
          ? {
              kind: row.reversalKind ?? "unknown",
              amount: historicalAmount(row.reversalAmount),
              replacementSaleId: row.replacementSaleId,
            }
          : null,
      },
    ]),
  );
}

function historicalAmount(amount: string | null): string | null {
  return amount !== null && /^(0|[1-9]\d{0,15})\.\d{2}$/.test(amount)
    ? amount
    : null;
}

export function creditEconomics(
  credit: Pick<AccountCredit, "reconciled" | "purchased" | "withdrawn">,
  history: History | undefined,
): NonNullable<AccountCredit["economics"]> {
  return {
    original: history?.original ?? null,
    used: credit.reconciled
      ? sumMoney([credit.purchased, credit.withdrawn])
      : null,
    reversal: history?.reversal ?? null,
  };
}
