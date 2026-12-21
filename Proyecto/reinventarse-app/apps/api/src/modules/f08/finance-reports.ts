import { sql } from "kysely";
import { businessDate } from "../f03/domain/rules.js";
import { zone } from "../f04/domain/time.js";
import { cashLedger } from "../f06/application/cash-ledger.js";
import {
  decimalDifference,
  reportWindows,
  reportBucket,
  timelineGrain,
  type ReportDatabase,
  type ReportPeriods,
} from "./report-snapshot.js";

const pendingOpeningBalances = sql`
  SELECT DISTINCT entry.supplier_id
  FROM opening_balance_entries entry
  WHERE entry.amount IS NULL AND NOT EXISTS (
    SELECT 1 FROM opening_balance_entries confirmed
    WHERE confirmed.supplier_id = entry.supplier_id AND confirmed.amount IS NOT NULL
  )
`;

const obligationAmounts = (at: Date) => sql`
  sum(remaining_amount) AS amount,
  sum(remaining_amount) FILTER (WHERE withdrawal_at IS NULL OR withdrawal_at <= ${at}) AS eligible
`;

export async function aggregateObligations(
  database: ReportDatabase,
  at: Date,
  supplierId?: string,
) {
  // Exact per-origin half-up rounding with integer division in cents.
  // The same remaining benefit cap is applied by f00-budget-v2's power().
  const power = sql`
    least(div(2 * remaining_amount * 100 * factor_numerator + factor_denominator,
      2::numeric * factor_denominator) * 0.01,
      remaining_amount + benefit_budget - benefit_applied - benefit_removed)
  `;
  const { rows } = await sql<{
    id: string | null;
    label: string | null;
    archived: boolean | null;
    pendingAccounts: number;
    knownObligations: string;
    eligible: string;
    waiting: string;
    buyingPower: string;
  }>`
    WITH pending AS (${pendingOpeningBalances}),
    balances AS (
      SELECT supplier_id, ${obligationAmounts(at)}, sum(${power}) AS power
      FROM credit_origins
      WHERE remaining_amount > 0
        AND (${supplierId ?? null}::uuid IS NULL OR supplier_id = ${supplierId ?? null}::uuid)
      GROUP BY supplier_id
    ),
    accounts AS (
      SELECT supplier.id, supplier.name, supplier.archived_at IS NOT NULL AS archived,
        pending.supplier_id IS NOT NULL AS pending, amount, eligible, power
      FROM suppliers supplier
      LEFT JOIN balances ON balances.supplier_id = supplier.id
      LEFT JOIN pending ON pending.supplier_id = supplier.id
      WHERE (balances.supplier_id IS NOT NULL OR pending.supplier_id IS NOT NULL)
        AND (${supplierId ?? null}::uuid IS NULL OR supplier.id = ${supplierId ?? null}::uuid)
    )
    SELECT id, max(name) AS label, bool_or(archived) AS archived,
      (count(*) FILTER (WHERE pending))::int AS "pendingAccounts",
      coalesce(sum(amount), 0)::numeric(38,2)::text AS "knownObligations",
      coalesce(sum(eligible), 0)::numeric(38,2)::text AS eligible,
      (coalesce(sum(amount), 0) - coalesce(sum(eligible), 0))::numeric(38,2)::text AS waiting,
      coalesce(sum(power), 0)::numeric(38,2)::text AS "buyingPower"
    FROM accounts
    GROUP BY GROUPING SETS ((), (id))
    ORDER BY id NULLS FIRST
  `.execute(database);
  const today = businessDate(at);
  const { rows: breakdown } = await sql<{
    dimension: "origin" | "release";
    key: string;
    amount: string;
  }>`
    WITH balances AS (
      SELECT CASE WHEN opening_entry_id IS NULL THEN 'sale' ELSE 'opening' END AS origin,
        (withdrawal_at AT TIME ZONE ${zone})::date - ${today}::date AS days,
        withdrawal_at, remaining_amount
      FROM credit_origins
      WHERE remaining_amount > 0
        AND (${supplierId ?? null}::uuid IS NULL OR supplier_id = ${supplierId ?? null}::uuid)
    ), releases AS (
      SELECT CASE WHEN days <= 7 THEN '7' WHEN days <= 15 THEN '15'
        WHEN days <= 23 THEN '23' ELSE '30' END AS bucket, remaining_amount
      FROM balances WHERE days BETWEEN 1 AND 30 AND withdrawal_at > ${at}
    )
    SELECT 'origin' AS dimension, origin AS key, sum(remaining_amount)::numeric(38,2)::text AS amount
    FROM balances GROUP BY origin
    UNION ALL
    SELECT 'release', bucket, sum(remaining_amount)::numeric(38,2)::text FROM releases GROUP BY bucket
  `.execute(database);
  const total = rows.find(({ id }) => id === null);
  if (!total) throw new Error("Missing obligations report total");
  const accounts = rows.filter((account) => account.id !== null);
  const { knownObligations, eligible, waiting, buyingPower, pendingAccounts } =
    total;
  return {
    filters: { supplierId },
    total: {
      knownObligations,
      eligible,
      waiting,
      buyingPower,
      pendingAccounts,
    },
    origins: breakdown
      .filter((row) => row.dimension === "origin")
      .map((row) => ({
        key: row.key as "opening" | "sale",
        amount: row.amount,
      })),
    releases: breakdown
      .filter((row) => row.dimension === "release")
      .map((row) => ({ through: Number(row.key), amount: row.amount })),
    accounts: accounts.map(
      ({ id, label, archived, pendingAccounts, ...amounts }) => ({
        id: id!,
        label: label!,
        archived: archived!,
        openingPending: pendingAccounts > 0,
        ...amounts,
      }),
    ),
  };
}

export async function aggregateCash(
  database: ReportDatabase,
  at: Date,
  periods: ReportPeriods,
  filters: { method?: "cash" | "transfer" | undefined },
) {
  const method = filters.method ?? null;
  const {
    rows: [position],
  } = await sql<{
    openingCash: string | null;
    openingTransfer: string | null;
    cash: string;
    transfer: string;
    registered: string;
    cashIn: string;
    cashOut: string;
    knownObligations: string;
    eligible: string;
    waiting: string;
    pendingAccounts: number;
    afterObligations: string | null;
  }>`
    WITH ledger AS (${cashLedger}),
    balances AS (
      SELECT coalesce(sum(signed_amount) FILTER (WHERE method = 'cash'), 0) +
          coalesce(sum(amount) FILTER (WHERE destination_method = 'cash'), 0) AS cash,
        coalesce(sum(signed_amount) FILTER (WHERE method = 'transfer'), 0) +
          coalesce(sum(amount) FILTER (WHERE destination_method = 'transfer'), 0) AS transfer,
        coalesce(sum(signed_amount) FILTER (WHERE signed_amount > 0), 0) AS incoming,
        coalesce(sum(-signed_amount) FILTER (WHERE signed_amount < 0 AND destination_method IS NULL), 0) AS outgoing
      FROM ledger
    ),
    position AS (
      SELECT f.cash AS opening_cash, f.transfer AS opening_transfer,
        balances.cash + coalesce(f.cash, 0) AS cash,
        balances.transfer + coalesce(f.transfer, 0) AS transfer,
        balances.incoming, balances.outgoing
      FROM balances
      LEFT JOIN opening_fund f ON f.singleton_id = 1
    ),
    obligations AS (
      SELECT ${obligationAmounts(at)} FROM credit_origins WHERE remaining_amount > 0
    ),
    pending AS (SELECT count(*)::int AS accounts FROM (${pendingOpeningBalances}) unresolved)
    SELECT opening_cash::text AS "openingCash", opening_transfer::text AS "openingTransfer",
      cash::numeric(38,2)::text, transfer::numeric(38,2)::text,
      (cash + transfer)::numeric(38,2)::text AS registered,
      incoming::numeric(38,2)::text AS "cashIn", outgoing::numeric(38,2)::text AS "cashOut",
      coalesce(amount, 0)::numeric(38,2)::text AS "knownObligations",
      coalesce(eligible, 0)::numeric(38,2)::text AS eligible,
      (coalesce(amount, 0) - coalesce(eligible, 0))::numeric(38,2)::text AS waiting,
      pending.accounts AS "pendingAccounts",
      CASE WHEN opening_cash IS NOT NULL AND pending.accounts = 0
        THEN (cash + transfer - coalesce(amount, 0))::numeric(38,2)::text END AS "afterObligations"
    FROM position CROSS JOIN obligations CROSS JOIN pending
  `.execute(database);
  if (!position) throw new Error("Missing cash position");

  type FlowRow = {
    window: "first" | "second";
    kind: string | null;
    bucket: string | null;
    method: "cash" | "transfer" | null;
    incoming: string;
    outgoing: string;
    transferredIn: string;
    transferredOut: string;
    net: string;
  };
  const bucket = reportBucket(sql`entries.recorded_at`, periods);
  const { rows } = await sql<FlowRow>`
    WITH windows(window_key, starts_at, ends_at) AS (${reportWindows(periods)}),
    ledger AS (${cashLedger}),
    entries AS (
      SELECT recorded_at, method,
        coalesce(direct_kind, CASE WHEN sale_id IS NULL THEN 'withdrawal' ELSE 'sale' END) AS kind,
        signed_amount AS amount, destination_method IS NOT NULL AS internal
      FROM ledger
      UNION ALL
      SELECT recorded_at, destination_method, 'internal-transfer', amount, true
      FROM ledger WHERE destination_method IS NOT NULL
    ), matched AS (
      SELECT w.window_key, kind, entries.method, amount, internal,
        CASE WHEN recorded_at IS NOT NULL THEN ${bucket} END AS period_bucket
      FROM windows w LEFT JOIN entries
        ON recorded_at >= w.starts_at AND recorded_at < w.ends_at AND (${method}::text IS NULL OR method = ${method})
    )
    SELECT window_key AS "window", kind, method, period_bucket::text AS bucket,
      coalesce(sum(amount) FILTER (WHERE NOT internal AND amount > 0), 0)::numeric(38,2)::text AS incoming,
      coalesce(sum(-amount) FILTER (WHERE NOT internal AND amount < 0), 0)::numeric(38,2)::text AS outgoing,
      coalesce(sum(amount) FILTER (WHERE internal AND amount > 0), 0)::numeric(38,2)::text AS "transferredIn",
      coalesce(sum(-amount) FILTER (WHERE internal AND amount < 0), 0)::numeric(38,2)::text AS "transferredOut",
      coalesce(sum(amount), 0)::numeric(38,2)::text AS net
    FROM matched
    GROUP BY GROUPING SETS ((window_key), (window_key, kind, method), (window_key, period_bucket))
    HAVING (grouping(kind) = 1 AND grouping(period_bucket) = 1) OR kind IS NOT NULL OR period_bucket IS NOT NULL
    ORDER BY window_key, kind NULLS FIRST, method, period_bucket
  `.execute(database);

  function flow(window: FlowRow["window"]) {
    const total = rows.find(
      (row) =>
        row.window === window && row.kind === null && row.bucket === null,
    );
    if (!total) throw new Error("Missing cash flow total");
    const groups = rows.filter(
      (row) => row.window === window && row.kind !== null,
    );
    const { incoming, outgoing, transferredIn, transferredOut, net } = total;
    const period = window === "first" ? periods.first : periods.second!;
    return {
      incoming,
      outgoing,
      transferredIn,
      transferredOut,
      net,
      ...(Number(period.to.slice(0, 4)) - Number(period.from.slice(0, 4)) <= 40
        ? {
            timeline: {
              grain: timelineGrain(period),
              points: rows
                .filter((row) => row.window === window && row.bucket)
                .map((row) => ({
                  on: row.bucket!,
                  incoming: row.incoming,
                  outgoing: row.outgoing,
                })),
            },
          }
        : {}),
      groups: groups.map(
        ({
          kind,
          method,
          incoming,
          outgoing,
          transferredIn,
          transferredOut,
          net,
        }) => ({
          kind: kind!,
          method: method!,
          incoming,
          outgoing,
          transferredIn,
          transferredOut,
          net,
        }),
      ),
    };
  }

  const first = flow("first");
  const second = periods.second ? flow("second") : null;
  return {
    filters,
    periods,
    position,
    first,
    second,
    difference: second
      ? {
          incoming: decimalDifference(second.incoming, first.incoming),
          outgoing: decimalDifference(second.outgoing, first.outgoing),
          net: decimalDifference(second.net, first.net),
        }
      : null,
  };
}

export async function aggregateBalanceUses(
  database: ReportDatabase,
  periods: ReportPeriods,
  supplierId?: string,
) {
  const { rows } = await sql<{
    window: "first" | "second";
    withdrawn: string;
    reinvested: string;
    benefit: string;
    purchaseCovered: string;
    withdrawalOnly: number;
    purchaseOnly: number;
    both: number;
    participants: number;
    reinvestingSuppliers: { label: string; amount: string }[];
  }>`
    WITH windows(window_key, starts_at, ends_at) AS (${reportWindows(periods)}),
    uses AS (
      SELECT origin.supplier_id, debit, benefit, sale.registered_at AS at, false AS withdrawn
      FROM credit_applications application
      JOIN credit_origins origin ON origin.id = application.origin_id
      JOIN economic_sales sale ON sale.id = application.sale_id
      WHERE application.active
      UNION ALL
      SELECT origin.supplier_id, debit, benefit, withdrawal.resolved_at, true
      FROM credit_applications application
      JOIN credit_origins origin ON origin.id = application.origin_id
      JOIN withdrawal_intents withdrawal ON withdrawal.id = application.withdrawal_id
      WHERE application.active AND withdrawal.status = 'confirmed'
    ),
    participants AS (
      SELECT w.window_key, supplier_id,
        sum(debit) FILTER (WHERE withdrawn) AS withdrawn,
        sum(debit) FILTER (WHERE NOT withdrawn) AS reinvested,
        sum(benefit) FILTER (WHERE NOT withdrawn) AS benefit
      FROM windows w JOIN uses ON at >= w.starts_at AND at < w.ends_at
      WHERE (${supplierId ?? null}::uuid IS NULL OR supplier_id = ${supplierId ?? null}::uuid)
      GROUP BY w.window_key, supplier_id
    ), ranked AS (
      SELECT participant.window_key, supplier.name, participant.reinvested,
        row_number() OVER (
          PARTITION BY participant.window_key
          ORDER BY participant.reinvested DESC, supplier.name, supplier.id
        ) AS position
      FROM participants participant
      JOIN suppliers supplier ON supplier.id = participant.supplier_id
      WHERE participant.reinvested > 0
    )
    SELECT w.window_key AS "window", coalesce(sum(withdrawn), 0)::numeric(38,2)::text AS withdrawn,
      coalesce(sum(reinvested), 0)::numeric(38,2)::text AS reinvested,
      coalesce(sum(benefit), 0)::numeric(38,2)::text AS benefit,
      (coalesce(sum(reinvested), 0) + coalesce(sum(benefit), 0))::numeric(38,2)::text AS "purchaseCovered",
      (count(*) FILTER (WHERE withdrawn IS NOT NULL AND reinvested IS NULL))::int AS "withdrawalOnly",
      (count(*) FILTER (WHERE reinvested IS NOT NULL AND withdrawn IS NULL))::int AS "purchaseOnly",
      (count(*) FILTER (WHERE withdrawn IS NOT NULL AND reinvested IS NOT NULL))::int AS both,
      count(supplier_id)::int AS participants,
      coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'label', ranked.name, 'amount', ranked.reinvested::numeric(38,2)::text
        ) ORDER BY ranked.position)
        FROM ranked WHERE ranked.window_key = w.window_key AND ranked.position <= 20
      ), '[]'::jsonb) AS "reinvestingSuppliers"
    FROM windows w LEFT JOIN participants ON participants.window_key = w.window_key
    GROUP BY w.window_key
    ORDER BY w.window_key
  `.execute(database);
  const bucket = reportBucket(sql`uses.at`, periods);
  const { rows: details } = await sql<{
    window: "first" | "second";
    dimension: "timeline" | "method";
    key: string;
    withdrawn: string;
    reinvested: string;
    benefit: string;
    count: number;
  }>`
    WITH windows(window_key, starts_at, ends_at) AS (${reportWindows(periods)}),
    uses AS (
      SELECT sale.registered_at AS at, NULL::uuid AS withdrawal_id,
        NULL::text AS method, application.debit, application.benefit
      FROM credit_applications application
      JOIN credit_origins origin ON origin.id = application.origin_id
      JOIN economic_sales sale ON sale.id = application.sale_id
      WHERE application.active AND (${supplierId ?? null}::uuid IS NULL OR origin.supplier_id = ${supplierId ?? null}::uuid)
      UNION ALL
      SELECT withdrawal.resolved_at, withdrawal.id, withdrawal.method, application.debit, application.benefit
      FROM credit_applications application
      JOIN credit_origins origin ON origin.id = application.origin_id
      JOIN withdrawal_intents withdrawal ON withdrawal.id = application.withdrawal_id
      WHERE application.active AND withdrawal.status = 'confirmed'
        AND (${supplierId ?? null}::uuid IS NULL OR origin.supplier_id = ${supplierId ?? null}::uuid)
    ), scoped AS (
      SELECT window_key, uses.*, ${bucket} AS bucket
      FROM windows w JOIN uses ON at >= starts_at AND at < ends_at
    )
    SELECT window_key AS "window", CASE WHEN grouping(bucket) = 0 THEN 'timeline' ELSE 'method' END AS dimension,
      coalesce(bucket::text, method) AS key,
      coalesce(sum(debit) FILTER (WHERE withdrawal_id IS NOT NULL), 0)::numeric(38,2)::text AS withdrawn,
      coalesce(sum(debit) FILTER (WHERE withdrawal_id IS NULL), 0)::numeric(38,2)::text AS reinvested,
      coalesce(sum(benefit) FILTER (WHERE withdrawal_id IS NULL), 0)::numeric(38,2)::text AS benefit,
      count(DISTINCT withdrawal_id)::int AS count
    FROM scoped GROUP BY GROUPING SETS ((window_key, bucket), (window_key, method))
    HAVING grouping(method) = 1 OR method IS NOT NULL
    ORDER BY window_key, key
  `.execute(database);
  const [first, second] = rows.map((row) => {
    const period = row.window === "first" ? periods.first : periods.second!;
    const own = details.filter((detail) => detail.window === row.window);
    return {
      ...(Number(period.to.slice(0, 4)) - Number(period.from.slice(0, 4)) <= 40
        ? {
            timeline: {
              grain: timelineGrain(period),
              points: own
                .filter((detail) => detail.dimension === "timeline")
                .map((detail) => ({
                  on: detail.key,
                  withdrawn: detail.withdrawn,
                  reinvested: detail.reinvested,
                  benefit: detail.benefit,
                })),
            },
          }
        : {}),
      withdrawalsByMethod: own
        .filter((detail) => detail.dimension === "method")
        .map((detail) => ({
          method: detail.key as "cash" | "transfer",
          amount: detail.withdrawn,
          count: detail.count,
        })),
      withdrawn: row.withdrawn,
      reinvested: row.reinvested,
      benefit: row.benefit,
      purchaseCovered: row.purchaseCovered,
      reinvestingSuppliers: row.reinvestingSuppliers,
      withdrawalOnly: row.withdrawalOnly,
      purchaseOnly: row.purchaseOnly,
      both: row.both,
      participants: row.participants,
    };
  });
  if (!first) throw new Error("Missing balance use total");
  return {
    filters: { supplierId },
    periods,
    first,
    second: second ?? null,
    difference: second
      ? {
          withdrawn: decimalDifference(second.withdrawn, first.withdrawn),
          reinvested: decimalDifference(second.reinvested, first.reinvested),
          benefit: decimalDifference(second.benefit, first.benefit),
        }
      : null,
  };
}
