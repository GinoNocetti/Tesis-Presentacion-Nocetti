import { sql, type Kysely } from "kysely";
import {
  recentAccountMovementsLimit,
  type AccountBalance,
  type AccountCredit,
  type AccountMovementQuery,
  type AccountMovementSummary,
  type AccountMovements,
  type AccountStatement,
  type AccountStatementList,
  type AccountStatementQuery,
  type AccountStatementSummary,
  type CashPosition,
  type CashMovementKind,
  type CashMovementSummary,
  type EconomicSupplier,
  type EconomicSupplierList,
  type OriginApplications,
  type RecentAccountMovements,
  type Simulation,
  type SimulationRequest,
} from "@reinventarse/contracts";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";
import { cashLedger } from "../../f06/application/cash-ledger.js";
import { creditEconomics, readCreditHistory } from "./credit-history.js";
import { loadFundingOrigins } from "../../f04/application/sale-economics.js";
import {
  cents,
  power,
  purchase,
  purchaseUsingBalance,
  sumMoney,
} from "../../f04/domain/money.js";
import {
  accountAmounts,
  fundingAmounts,
  validateFundingErrors,
} from "./funding.js";

const pageSize = 25;
function accountIdentity(row: {
  id: string;
  name: string;
  archived_at: Date | null;
}): EconomicSupplier {
  return {
    id: row.id,
    name: row.name,
    archived: row.archived_at !== null,
    reference: row.id.slice(0, 8),
  };
}

function paged<Row extends { id: string }>(rows: Row[], size = pageSize) {
  return {
    items: rows.slice(0, size),
    next: rows.length > size ? (rows[size - 1]?.id ?? null) : null,
  };
}

export async function findAccounts(
  database: Kysely<DatabaseSchema>,
  search: string,
  after?: string,
  buyerLookup?: { readonly showContact: boolean },
  size = pageSize,
): Promise<EconomicSupplierList> {
  const term = search
    .toLowerCase()
    .replace(/[\\_%]/g, (character) => `\\${character}`);
  let query = database
    .selectFrom("suppliers")
    .select(["id", "name", "archived_at"])
    .where("name_normalized", "like", `%${term}%`);
  if (after)
    query = query.where(
      sql<boolean>`(name_normalized, id) > (SELECT name_normalized, id FROM suppliers WHERE id = ${after})`,
    );
  const pageQuery = query
    .orderBy("name_normalized")
    .orderBy("id")
    .limit(size + 1);
  if (buyerLookup) {
    const rows = await pageQuery
      .select("created_at")
      .select((eb) => [
        buyerLookup.showContact
          ? eb.ref("email").as("email")
          : sql<null>`NULL::text`.as("email"),
        buyerLookup.showContact
          ? eb.ref("phone").as("phone")
          : sql<null>`NULL::text`.as("phone"),
      ])
      .execute();
    const page = paged(rows, size);
    return {
      items: page.items.map((row) => ({
        ...accountIdentity(row),
        createdAt: row.created_at.toISOString(),
        contactHint: row.phone
          ? `Tel. ••• ${row.phone.replace(/\D/g, "").slice(-4)}`
          : row.email
            ? `${row.email.slice(0, 1)}•••@${row.email.split("@").at(-1)}`
            : null,
      })),
      next: page.next,
    };
  }
  const rows = await pageQuery.execute();
  const page = paged(rows, size);
  return {
    items: page.items.map(accountIdentity),
    next: page.next,
  };
}

export async function readAccountIdentity(
  database: Kysely<DatabaseSchema>,
  supplierId: string,
) {
  const row = await database
    .selectFrom("suppliers")
    .select(["id", "name", "archived_at"])
    .where("id", "=", supplierId)
    .executeTakeFirst();
  if (!row)
    throw new HttpError(
      404,
      "SUPPLIER_NOT_FOUND",
      "No encontramos esa cuenta.",
    );
  return accountIdentity(row);
}

export function readSaleBuyerBalance(
  database: Kysely<DatabaseSchema>,
  supplierId: string,
  cashOperations: boolean,
) {
  return database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (transaction) => {
      await assertAccount(transaction, supplierId);
      const { balance, power } = accountAmounts(
        await loadFundingOrigins(transaction, supplierId, new Date()),
      );
      if (!cashOperations) return { balance, power };
      const withdrawal = await transaction
        .selectFrom("withdrawal_intents")
        .select("id")
        .where("supplier_id", "=", supplierId)
        .where("status", "in", ["protected", "uncertain"])
        .executeTakeFirst();
      return { balance, power, protectedByWithdrawal: Boolean(withdrawal) };
    });
}

async function assertAccount(
  database: Kysely<DatabaseSchema>,
  supplierId: string,
) {
  const row = await database
    .selectFrom("suppliers")
    .select("id")
    .where("id", "=", supplierId)
    .executeTakeFirst();
  if (!row)
    throw new HttpError(
      404,
      "SUPPLIER_NOT_FOUND",
      "No encontramos esa cuenta.",
    );
}

function creditOrigins(database: Kysely<DatabaseSchema>) {
  return database
    .selectFrom("credit_origins as origin")
    .leftJoin("economic_sale_lines as line", "line.id", "origin.sale_line_id")
    .leftJoin("inventory_items as item", "item.id", "line.item_id")
    .leftJoin("economic_sales as sale", "sale.id", "line.sale_id")
    .leftJoin(
      "opening_balance_entries as entry",
      "entry.id",
      "origin.opening_entry_id",
    )
    .leftJoin("opening_balance_batches as batch", "batch.id", "entry.batch_id")
    .select([
      "origin.id",
      "origin.sale_line_id",
      "line.sale_id",
      "line.item_id",
      "origin.withdrawal_at",
      "origin.initial_amount",
      "origin.remaining_amount",
      "origin.purchased_amount",
      "origin.withdrawn_amount",
      "origin.benefit_applied",
    ])
    .select([
      sql<string | null>`coalesce(line.item_code, item.code::text)`.as("code"),
      sql<string | null>`coalesce(line.product_name, item.product_name)`.as(
        "product",
      ),
      sql<
        string[]
      >`ARRAY(SELECT DISTINCT kind FROM economic_corrections WHERE opening_entry_id = entry.id AND kind IN ('opening', 'blocked'))`.as(
        "corrections",
      ),
      sql<Date>`coalesce(sale.registered_at, batch.recorded_at)`.as(
        "creditedAt",
      ),
    ]);
}

function originsQuery(
  database: Kysely<DatabaseSchema>,
  supplierId: string,
  cursor?: string,
  size = pageSize,
) {
  let query = creditOrigins(database)
    .where("origin.supplier_id", "=", supplierId)
    .orderBy("origin.fifo_ordinal", "desc");
  if (cursor)
    query = query.where(
      "origin.fifo_ordinal",
      "<",
      database
        .selectFrom("credit_origins")
        .select("fifo_ordinal")
        .where("supplier_id", "=", supplierId)
        .where("id", "=", cursor),
    );
  return query.limit(size + 1);
}

type OriginRow = Awaited<
  ReturnType<ReturnType<typeof originsQuery>["executeTakeFirstOrThrow"]>
>;

function originDto(row: OriginRow) {
  return {
    id: row.id,
    saleId: row.sale_id,
    code: row.code,
    itemId: row.item_id,
    product: row.product,
    corrections: row.corrections,
    creditedAt: row.creditedAt.toISOString(),
    withdrawalAt: row.withdrawal_at?.toISOString() ?? null,
    initial: row.initial_amount,
    remaining: row.remaining_amount,
  };
}

function statementOriginDto(row: OriginRow & { reconciled: boolean }) {
  return {
    ...originDto(row),
    purchased: row.purchased_amount,
    withdrawn: row.withdrawn_amount,
    benefit: row.benefit_applied,
    reconciled: row.reconciled,
  };
}

export function readBalance(
  database: Kysely<DatabaseSchema>,
  supplierId: string,
  cursor?: string,
  size = pageSize,
): Promise<AccountBalance> {
  return database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (transaction) => {
      await assertAccount(transaction, supplierId);
      const now = new Date();
      const origins = await loadFundingOrigins(transaction, supplierId, now);
      const rows = paged(
        await originsQuery(transaction, supplierId, cursor, size)
          .where("origin.remaining_amount", ">", "0.00")
          .execute(),
        size,
      );
      const available = accountAmounts(origins);
      const qualifying = (origin: (typeof origins)[number]) =>
        BigInt(origin.numerator) > BigInt(origin.denominator);
      return {
        ...available,
        total: origins.length,
        powerBreakdown: {
          withoutBenefit: sumMoney(
            origins
              .filter((origin) => !qualifying(origin))
              .map(({ money }) => money),
          ),
          withBenefit: sumMoney(
            origins.filter(qualifying).map(({ money }) => money),
          ),
          potentialBenefit: sumMoney(
            origins.map((origin) =>
              cents(power(origin))
                .minus(cents(origin.money))
                .div(100)
                .toFixed(2),
            ),
          ),
        },
        origins: rows.items.map((row) => ({
          ...originDto(row),
          eligible: row.withdrawal_at === null || row.withdrawal_at <= now,
        })),
        next: rows.next,
      };
    });
}

const matchesOrigin = sql<boolean>`
  CASE WHEN application.sale_id IS NOT NULL
    THEN sale.buyer_supplier_id = origin.supplier_id
    ELSE withdrawal.supplier_id = origin.supplier_id AND withdrawal.status = 'confirmed'
  END`;

// Compare the persisted totals against the entire application history in exact ARS.
const originReconciled = sql<boolean>`(
  SELECT coalesce(sum(application.debit) FILTER (WHERE application.sale_id IS NOT NULL), 0) = origin.purchased_amount
    AND coalesce(sum(application.debit) FILTER (WHERE application.withdrawal_id IS NOT NULL), 0) = origin.withdrawn_amount
    AND coalesce(sum(application.benefit), 0) = origin.benefit_applied
    AND coalesce(sum(application.benefit_removed), 0) = origin.benefit_removed
    AND coalesce(bool_and((${matchesOrigin}) IS TRUE), true)
  FROM credit_applications AS application
  LEFT JOIN economic_sales AS sale ON sale.id = application.sale_id
  LEFT JOIN withdrawal_intents AS withdrawal ON withdrawal.id = application.withdrawal_id
  WHERE application.origin_id = origin.id AND application.active
)`;

const creditStatus = sql<AccountStatementList["origins"][number]["status"]>`
  CASE WHEN NOT ${originReconciled} THEN 'incomplete'
    WHEN line.active IS FALSE THEN 'reversed'
    WHEN origin.remaining_amount = 0 THEN 'spent'
    ELSE 'active' END`;

type ApplicationRow = Omit<OriginApplications["items"][number], "at"> & {
  at: Date;
};

function applicationHistory(originId: ReturnType<typeof sql>) {
  return sql`
      SELECT application.id, application.sale_id AS "saleId", application.withdrawal_id AS "withdrawalId",
        application.debit, application.benefit,
        coalesce(sale.registered_at, withdrawal.resolved_at) AS at
      FROM credit_applications AS application
      JOIN credit_origins AS origin ON origin.id = application.origin_id
      LEFT JOIN economic_sales AS sale ON sale.id = application.sale_id
      LEFT JOIN withdrawal_intents AS withdrawal ON withdrawal.id = application.withdrawal_id
      WHERE origin.id = ${originId} AND application.active AND (${matchesOrigin}) IS TRUE`;
}

function statementCreditScope(
  database: Kysely<DatabaseSchema>,
  filters: AccountStatementQuery,
  canSeeSaleCorrections: boolean,
) {
  const {
    supplierId,
    q,
    from,
    to,
    origin,
    status,
    correction,
    amount,
    amountOperator,
  } = filters;
  if ((from && to && from > to) || (amountOperator && amount === undefined))
    throw new HttpError(
      400,
      "STATEMENT_FILTER_INVALID",
      "Revisá el rango de fechas o el importe acreditado.",
    );
  const reference = q?.trim().toLowerCase() || null;
  const creditedAt = sql<Date>`coalesce(sale.registered_at, batch.recorded_at)`;
  // The same associations and visibility rules as the correction history.
  const revisions = sql`FROM economic_corrections AS revision
    WHERE revision.kind IS NOT NULL AND (
      revision.opening_entry_id = entry.id OR
      (${canSeeSaleCorrections} AND revision.sale_line_id = line.id))`;
  const applied = sql<number>`(SELECT count(*)::int ${revisions} AND revision.kind <> 'blocked')`;
  const pending = sql<number>`(SELECT count(*)::int ${revisions} AND revision.kind = 'blocked')`;
  let query = creditOrigins(database)
    .innerJoin("suppliers as supplier", "supplier.id", "origin.supplier_id")
    .select(["supplier.id as supplierId", "supplier.name as supplierName"])
    .select([
      creditStatus.as("status"),
      applied.as("appliedCorrections"),
      pending.as("pendingCorrections"),
    ]);
  if (supplierId)
    query = query.where("origin.supplier_id", "=", supplierId);
  if (reference)
    query = query.where(sql<boolean>`(
  strpos(origin.id::text, ${reference}) > 0 OR strpos(sale.id::text, ${reference}) > 0
  OR EXISTS (SELECT 1 ${revisions} AND strpos(revision.id::text, ${reference}) > 0))`);
  if (origin)
    query = query.where(
      "origin.sale_line_id",
      origin === "sale" ? "is not" : "is",
      null,
    );
  if (status) query = query.where(creditStatus, "=", status);
  if (correction === "applied") query = query.where(applied, ">", 0);
  if (correction === "pending") query = query.where(pending, ">", 0);
  if (correction === "none")
    query = query.where(applied, "=", 0).where(pending, "=", 0);
  if (from)
    query = query.where(
      creditedAt,
      ">=",
      sql<Date>`(${from}::date::timestamp AT TIME ZONE 'America/Argentina/Cordoba')`,
    );
  if (to)
    query = query.where(
      creditedAt,
      "<",
      sql<Date>`((${to}::date + 1)::timestamp AT TIME ZONE 'America/Argentina/Cordoba')`,
    );
  if (amount !== undefined) {
    // Never filter by a monetary figure that the statement cannot verify.
    query = query
      .where(originReconciled, "=", true)
      .where(
        "origin.initial_amount",
        amountOperator === "lt" ? "<" : amountOperator === "eq" ? "=" : ">",
        amount,
      );
  }
  return query;
}

export function listStatementCredits(
  database: Kysely<DatabaseSchema>,
  filters: AccountStatementQuery,
  canSeeSaleCorrections: boolean,
): Promise<AccountStatementList> {
  const { after, supplierId } = filters;
  const limit = Number(filters.pageSize ?? pageSize);
  return database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (transaction) => {
      if (supplierId) await assertAccount(transaction, supplierId);
      let query = statementCreditScope(transaction, filters, canSeeSaleCorrections)
        .orderBy("origin.fifo_ordinal", "desc")
        .limit(limit + 1);
      if (after)
        query = query.where(
          "origin.fifo_ordinal",
          "<",
          transaction
            .selectFrom("credit_origins")
            .select("fifo_ordinal")
            .where("id", "=", after),
        );
      const rows = await query.execute();
      const items = rows.slice(0, limit);
      const ids = items.map(({ id }) => id);
      const history = await readCreditHistory(transaction, ids, canSeeSaleCorrections);
      const previews = new Map<
        string,
        { items: OriginApplications["items"]; count: number }
      >();
      if (ids.length) {
        const applications = await sql<
          ApplicationRow & { originId: string; count: number }
        >`
        SELECT credit.id AS "originId", preview.*
        FROM unnest(${ids}::uuid[]) AS credit(id)
        CROSS JOIN LATERAL (
          SELECT timeline.*, count(*) OVER ()::int AS count
          FROM (${applicationHistory(sql`credit.id`)}) AS timeline
          ORDER BY at DESC, id DESC
          LIMIT 2
        ) AS preview
        ORDER BY preview.at DESC, preview.id DESC`.execute(transaction);
        for (const {
          originId,
          count,
          at,
          ...application
        } of applications.rows) {
          const preview = previews.get(originId) ?? { items: [], count };
          preview.items.push({ ...application, at: at.toISOString() });
          previews.set(originId, preview);
        }
      }
      let integrity = transaction
        .selectFrom("credit_origins as origin")
        .select("origin.id")
        .where(originReconciled, "=", false);
      if (supplierId)
        integrity = integrity.where("origin.supplier_id", "=", supplierId);
      const incomplete = await integrity.limit(1).executeTakeFirst();
      return {
        origins: items.map((row) => {
          const credit = statementOriginDto({
            ...row,
            reconciled: row.status !== "incomplete",
          });
          return {
            ...credit,
            economics: creditEconomics(credit, history.get(row.id)),
            supplierId: row.supplierId,
            supplierName: row.supplierName,
            saleLineId: row.sale_line_id,
            status: row.status,
            appliedCorrections: row.appliedCorrections,
            pendingCorrections: row.pendingCorrections,
            applications: previews.get(row.id)?.items ?? [],
            applicationCount: previews.get(row.id)?.count ?? 0,
          };
        }),
        next: rows.length > limit ? items.at(-1)!.id : null,
        reconciled: !incomplete,
      };
    });
}

const withdrawableAt = (at: Date) =>
  sql`status = 'active' AND (withdrawal_at IS NULL OR withdrawal_at <= ${at})`;

export async function summarizeWithdrawable(
  database: Kysely<DatabaseSchema>,
  now: Date,
) {
  const scope = statementCreditScope(database, {}, true)
    .clearSelect()
    .select(["origin.supplier_id", "origin.remaining_amount", "origin.withdrawal_at"])
    .select(creditStatus.as("status"));
  const { rows: [summary] } = await sql<{
    amount: string;
    suppliers: number;
    unverified: boolean;
  }>`
    WITH credits AS (${scope})
    SELECT coalesce(sum(remaining_amount) FILTER (WHERE ${withdrawableAt(now)}), 0)::numeric(38,2)::text AS amount,
      (count(DISTINCT supplier_id) FILTER (WHERE ${withdrawableAt(now)}))::int AS suppliers,
      coalesce(bool_or(status = 'incomplete' AND remaining_amount > 0), false) AS unverified
    FROM credits
  `.execute(database);
  if (!summary) throw new Error("Withdrawable balance query did not return totals");
  return summary.unverified ? null : { amount: summary.amount, suppliers: summary.suppliers };
}

export async function summarizeStatement(
  database: Kysely<DatabaseSchema>,
  filters: AccountStatementQuery,
  canSeeSaleCorrections: boolean,
  now = new Date(),
): Promise<AccountStatementSummary> {
  if (filters.supplierId) await assertAccount(database, filters.supplierId);
  const scope = statementCreditScope(database, filters, canSeeSaleCorrections)
    .clearSelect()
    .select(["origin.remaining_amount", "origin.withdrawal_at"])
    .select(creditStatus.as("status"));
  const { rows: [summary] } = await sql<AccountStatementSummary>`
    WITH credits AS (${scope}),
    balances AS (
      SELECT suppliers.id, EXISTS (
        SELECT 1 FROM credit_origins AS origin
        WHERE origin.supplier_id = suppliers.id AND origin.remaining_amount > 0
      ) AS pending
      FROM suppliers
      WHERE ${filters.supplierId ?? null}::uuid IS NULL OR suppliers.id = ${filters.supplierId ?? null}::uuid
    ),
    credit_summary AS (
      SELECT (count(*) FILTER (WHERE status = 'active'))::int AS active,
        (count(*) FILTER (WHERE status = 'spent'))::int AS spent,
        (count(*) FILTER (WHERE status = 'reversed'))::int AS reversed,
        (count(*) FILTER (WHERE status = 'incomplete'))::int AS incomplete,
        coalesce(bool_or(status = 'incomplete' AND remaining_amount > 0), false) AS unverified,
        coalesce(sum(remaining_amount) FILTER (WHERE status = 'active'), 0) AS outstanding,
        coalesce(sum(remaining_amount) FILTER (WHERE ${withdrawableAt(now)}), 0) AS withdrawable
      FROM credits
    )
    SELECT active, spent, reversed, incomplete,
      (SELECT count(*)::int FROM balances WHERE pending) AS "suppliersWithBalance",
      (SELECT count(*)::int FROM balances WHERE NOT pending) AS "suppliersWithoutBalance",
      CASE WHEN NOT unverified THEN outstanding::numeric(38,2)::text END AS outstanding,
      CASE WHEN NOT unverified THEN withdrawable::numeric(38,2)::text END AS withdrawable,
      CASE WHEN NOT unverified THEN (outstanding - withdrawable)::numeric(38,2)::text END AS waiting
    FROM credit_summary
  `.execute(database);
  if (!summary) throw new Error("Statement summary did not return totals");
  return summary;
}

function findIncompleteStatementCredit(
  database: Kysely<DatabaseSchema>,
  supplierId: string,
) {
  return database
    .selectFrom("credit_origins as origin")
    .select("origin.id")
    .where("origin.supplier_id", "=", supplierId)
    .where(originReconciled, "=", false)
    .limit(1)
    .executeTakeFirst();
}

export function readStatement(
  database: Kysely<DatabaseSchema>,
  supplierId: string,
  cursor?: string,
): Promise<AccountStatement> {
  return database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (transaction) => {
      await assertAccount(transaction, supplierId);
      const incomplete = await findIncompleteStatementCredit(
        transaction,
        supplierId,
      );
      const rows = paged(
        await originsQuery(transaction, supplierId, cursor)
          .select(
            (incomplete ? originReconciled : sql<boolean>`true`).as(
              "reconciled",
            ),
          )
          .execute(),
      );
      return {
        origins: rows.items.map(statementOriginDto),
        next: rows.next,
        reconciled: !incomplete,
      };
    });
}

export function readStatementPage(
  database: Kysely<DatabaseSchema>,
  supplierId: string,
  options: {
    after?: string;
    page?: number;
    size?: number;
    status?: "active" | "spent";
  },
): Promise<AccountStatement & { page: number; total: number }> {
  const size = options.size ?? pageSize;
  return database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (transaction) => {
      await assertAccount(transaction, supplierId);
      const scope = creditOrigins(transaction).where(
        "origin.supplier_id",
        "=",
        supplierId,
      );
      const base = options.status
        ? scope.where(creditStatus, "=", options.status)
        : scope;
      const { total } = await base
        .clearSelect()
        .select(sql<number>`count(*)::int`.as("total"))
        .executeTakeFirstOrThrow();
      const page = Math.min(
        options.after ? 1 : (options.page ?? 1),
        Math.max(1, Math.ceil(total / size)),
      );
      const incomplete = await findIncompleteStatementCredit(
        transaction,
        supplierId,
      );
      let rows = originsQuery(transaction, supplierId, options.after, size)
        .offset((page - 1) * size)
        .select(
          (incomplete ? originReconciled : sql<boolean>`true`).as("reconciled"),
        );
      if (options.status) rows = rows.where(creditStatus, "=", options.status);
      const result = paged(await rows.execute(), size);
      return {
        origins: result.items.map(statementOriginDto),
        next: result.next,
        reconciled: !incomplete,
        page,
        total,
      };
    });
}

export function readCreditDetail(
  database: Kysely<DatabaseSchema>,
  supplierId: string,
  originId: string,
  management?: { canSeeSales: boolean },
): Promise<AccountCredit> {
  return database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (transaction) => {
      const supplier = await readAccountIdentity(transaction, supplierId);
      const row = await originsQuery(transaction, supplierId)
        .select(originReconciled.as("reconciled"))
        .select("line.active as saleLineActive")
        .where("origin.id", "=", originId)
        .executeTakeFirst();
      if (!row)
        throw new HttpError(
          404,
          "ORIGIN_NOT_FOUND",
          "No encontramos ese crédito en la cuenta.",
        );
      const credit = statementOriginDto(row);
      const history = management
        ? await readCreditHistory(transaction, [row.id], management.canSeeSales)
        : undefined;
      return {
        ...credit,
        ...(history && { economics: creditEconomics(credit, history.get(row.id)) }),
        supplierName: supplier.name,
        eligible: row.withdrawal_at === null || row.withdrawal_at <= new Date(),
        saleLineId: row.sale_line_id,
        saleLineActive: row.saleLineActive,
      };
    });
}

export function readApplications(
  database: Kysely<DatabaseSchema>,
  supplierId: string,
  originId: string,
  cursor?: string,
): Promise<OriginApplications> {
  return database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (transaction) => {
      const origin = await transaction
        .selectFrom("credit_origins as origin")
        .select(originReconciled.as("reconciled"))
        .where("origin.id", "=", originId)
        .where("origin.supplier_id", "=", supplierId)
        .executeTakeFirst();
      if (!origin)
        throw new HttpError(
          404,
          "ORIGIN_NOT_FOUND",
          "No encontramos ese crédito en la cuenta.",
        );
      const { rows } = await sql<ApplicationRow>`
    WITH timeline AS (${applicationHistory(sql`${originId}`)})
    SELECT * FROM timeline
    WHERE ${cursor ?? null}::uuid IS NULL OR (at, id) < (SELECT at, id FROM timeline WHERE id = ${cursor ?? null}::uuid)
    ORDER BY at DESC, id DESC LIMIT ${pageSize + 1}`.execute(transaction);
      const page = paged(rows);
      return {
        items: page.items.map((row) => ({ ...row, at: row.at.toISOString() })),
        next: page.next,
        reconciled: origin.reconciled,
      };
    });
}

function accountMovementRows(supplierId?: string) {
  const account = supplierId
    ? sql`AND origin.supplier_id = ${supplierId}`
    : sql``;
  return sql`
      SELECT origin.id, origin.supplier_id, origin.id AS "originId", sale.id AS "saleId", null::uuid AS "withdrawalId",
        coalesce(line.item_code, item.code::text) AS code,
        coalesce(line.product_name, item.product_name) AS product,
        coalesce(sale.registered_at, batch.recorded_at) AS at,
        coalesce(sale.sale_ordinal, 0) AS sale_order, 1 AS kind_order,
        CASE WHEN line.id IS NULL THEN 'opening' ELSE 'credit' END AS kind,
        origin.initial_amount AS amount, 0::numeric(18,2) AS benefit,
        origin.sale_line_id AS line_id, origin.opening_entry_id AS opening_id,
        CASE WHEN origin.sale_line_id IS NULL THEN 'opening' ELSE 'sale' END AS "originKind"
      FROM credit_origins AS origin
      LEFT JOIN economic_sale_lines AS line ON line.id = origin.sale_line_id
      LEFT JOIN inventory_items AS item ON item.id = line.item_id
      LEFT JOIN economic_sales AS sale ON sale.id = line.sale_id
      LEFT JOIN opening_balance_entries AS entry ON entry.id = origin.opening_entry_id
      LEFT JOIN opening_balance_batches AS batch ON batch.id = entry.batch_id
      WHERE coalesce(line.active, true) ${account}
      UNION ALL
      SELECT use.id, origin.supplier_id, origin.id, sale.id, withdrawal.id, null, null,
        coalesce(sale.registered_at, withdrawal.resolved_at), coalesce(sale.sale_ordinal, 0), 0,
        CASE WHEN sale.id IS NULL THEN 'withdrawal' ELSE 'purchase' END, -use.debit, use.benefit,
        null::uuid, null::uuid,
        CASE WHEN origin.sale_line_id IS NULL THEN 'opening' ELSE 'sale' END
      FROM credit_applications AS use
      JOIN credit_origins AS origin ON origin.id = use.origin_id
      LEFT JOIN economic_sales AS sale ON sale.id = use.sale_id
      LEFT JOIN withdrawal_intents AS withdrawal ON withdrawal.id = use.withdrawal_id
      WHERE use.active ${account}`;
}

export async function readRecentMovements(
  database: Kysely<DatabaseSchema>,
): Promise<RecentAccountMovements> {
  const { rows } = await sql<
    Omit<RecentAccountMovements["items"][number], "at"> & { at: Date }
  >`
    WITH movements AS (${accountMovementRows()})
    SELECT movement.id, movement.at, supplier.name AS "supplierName",
      movement.kind, movement.amount::numeric(38,2)::text
    FROM movements AS movement
    JOIN suppliers AS supplier ON supplier.id = movement.supplier_id
    WHERE movement.at IS NOT NULL
    ORDER BY movement.at DESC, movement.sale_order DESC, movement.kind_order DESC, movement.id DESC
    LIMIT ${recentAccountMovementsLimit}`.execute(database);
  return { items: rows.map((row) => ({ ...row, at: row.at.toISOString() })) };
}

type MovementCorrectionAccess = {
  opening: boolean;
  sales: boolean;
  withdrawals: boolean;
};

function accountMovementScope(
  filters: AccountMovementQuery,
  corrections: MovementCorrectionAccess,
  includeCorrectionDetails = true,
) {
  const { q, from, to, kind, correction, amount, amountOperator } = filters;
  if ((from && to && from > to) || (amountOperator && amount === undefined))
    throw new HttpError(
      400,
      "MOVEMENT_FILTER_INVALID",
      "Revisá el rango de fechas o el importe.",
    );
  const reference = q?.trim().toLowerCase() || null;
  const operator =
    amountOperator === "lt"
      ? sql`<`
      : amountOperator === "eq"
        ? sql`=`
        : sql`>`;
  const amountFilter =
    amount === undefined
      ? sql``
      : sql`AND abs(movement.amount) ${operator} ${amount}::numeric`;
  return sql`
    CROSS JOIN LATERAL (
      SELECT coalesce(bool_or(revision.kind <> 'blocked'), false) AS corrected,
        coalesce(bool_or(revision.kind = 'blocked'), false) AS pending,
        coalesce(bool_or(starts_with(revision.id::text, ${reference})), false) AS reference_match
      FROM economic_corrections AS revision
      WHERE (${includeCorrectionDetails || Boolean(reference || correction)})
      AND ((${corrections.opening} AND revision.opening_entry_id = movement.opening_id)
        OR (${corrections.withdrawals} AND revision.withdrawal_id = movement."withdrawalId")
        OR (${corrections.sales} AND (revision.sale_line_id = movement.line_id
          OR (movement.kind = 'purchase' AND EXISTS (
            SELECT 1 FROM economic_sale_lines AS line WHERE line.id = revision.sale_line_id AND line.sale_id = movement."saleId"
          )))))
    ) AS revisions
    WHERE movement.at IS NOT NULL
      AND (${reference}::text IS NULL OR starts_with(movement.id::text, ${reference})
        OR starts_with(movement."originId"::text, ${reference})
        OR starts_with(movement."saleId"::text, ${reference})
        OR starts_with(movement."withdrawalId"::text, ${reference})
        OR revisions.reference_match)
      AND (${kind ?? null}::text IS NULL OR movement.kind = ${kind ?? null})
      AND CASE ${correction ?? null}::text
        WHEN 'applied' THEN revisions.corrected
        WHEN 'pending' THEN revisions.pending
        WHEN 'none' THEN NOT revisions.corrected AND NOT revisions.pending
        ELSE true END
      AND (${from ?? null}::date IS NULL OR movement.at >= (${from ?? null}::date::timestamp AT TIME ZONE 'America/Argentina/Cordoba'))
      AND (${to ?? null}::date IS NULL OR movement.at < ((${to ?? null}::date + 1)::timestamp AT TIME ZONE 'America/Argentina/Cordoba'))
      ${amountFilter}
  `;
}

export async function summarizeAccountMovements(
  database: Kysely<DatabaseSchema>,
  supplierId: string | null,
  filters: AccountMovementQuery,
  corrections: MovementCorrectionAccess,
): Promise<AccountMovementSummary> {
  const scope = accountMovementScope(filters, corrections, false);
  if (supplierId) await assertAccount(database, supplierId);
  const { rows: [summary] } = await sql<AccountMovementSummary>`
    WITH history AS (${accountMovementRows(supplierId ?? undefined)}),
    totals AS (
      SELECT count(DISTINCT (movement.supplier_id, movement.kind,
        CASE movement.kind
          WHEN 'purchase' THEN movement."saleId"
          WHEN 'withdrawal' THEN movement."withdrawalId"
          ELSE movement.id END))::int AS movements,
        coalesce(sum(movement.amount) FILTER (WHERE movement.kind = 'credit'), 0) AS sale_credits,
        coalesce(sum(movement.amount) FILTER (WHERE movement.kind = 'opening'), 0) AS opening_credits,
        coalesce(sum(-movement.amount) FILTER (WHERE movement.kind = 'purchase'), 0) AS debited,
        coalesce(sum(movement.benefit) FILTER (WHERE movement.kind = 'purchase'), 0) AS benefit,
        coalesce(sum(-movement.amount) FILTER (WHERE movement.kind = 'withdrawal'), 0) AS withdrawals
      FROM history AS movement
      ${scope}
    )
    SELECT movements, sale_credits::numeric(38,2)::text AS "saleCredits",
      opening_credits::numeric(38,2)::text AS "openingCredits",
      (sale_credits + opening_credits)::numeric(38,2)::text AS credited,
      debited::numeric(38,2)::text, benefit::numeric(38,2)::text,
      (debited + benefit)::numeric(38,2)::text AS covered, withdrawals::numeric(38,2)::text
    FROM totals
  `.execute(database);
  if (!summary) throw new Error("Account movement summary did not return totals");
  return summary;
}

export async function readMovements(
  database: Kysely<DatabaseSchema>,
  supplierId: string | null,
  filters: AccountMovementQuery,
  corrections: MovementCorrectionAccess,
  groupOperations = false,
): Promise<AccountMovements> {
  const { after } = filters;
  const scope = accountMovementScope(filters, corrections);
  if (supplierId) await assertAccount(database, supplierId);
  const limit = Number(
    filters.pageSize ?? (supplierId ? pageSize : recentAccountMovementsLimit),
  );
  const balance = supplierId
    ? sql`, sum(amount) OVER (ORDER BY at, sale_order, kind_order, id ROWS UNBOUNDED PRECEDING)::numeric(38,2)::text AS "resultingBalance"`
    : sql``;
  const balanceColumn = supplierId ? sql`, movement."resultingBalance"` : sql``;
  // Keep the last application as the cursor and detail handle. Group before
  // calculating the running balance and before slicing a page.
  const grouped = groupOperations
    ? sql`
    SELECT id, supplier_id, "originId", "saleId", "withdrawalId", code, product,
      at, sale_order, kind_order, kind, line_id, opening_id, "originKind",
      operation_amount AS amount, operation_benefit AS benefit
    FROM (
      SELECT *, sum(amount) OVER operation AS operation_amount,
        sum(benefit) OVER operation AS operation_benefit,
        row_number() OVER (operation ORDER BY id DESC) AS application_rank
      FROM movement_rows
      WINDOW operation AS (PARTITION BY supplier_id, kind,
        CASE WHEN kind IN ('purchase', 'withdrawal')
          THEN coalesce("saleId", "withdrawalId") ELSE id END)
    ) AS grouped WHERE application_rank = 1`
    : sql`SELECT * FROM movement_rows`;
  const { rows } = await sql<
    Omit<AccountMovements["items"][number], "at"> & { at: Date }
  >`
    WITH movement_rows AS (${accountMovementRows(supplierId ?? undefined)}),
    movements AS (${grouped}),
    history AS (SELECT * ${balance} FROM movements)
    SELECT movement.id, movement.supplier_id AS "supplierId", supplier.name AS "supplierName",
      movement."originId", movement."originKind", movement."saleId", movement."withdrawalId", movement.code, movement.product,
      movement.at, movement.kind, movement.amount::numeric(38,2)::text, movement.benefit::numeric(38,2)::text,
      revisions.corrected, revisions.pending AS "pendingCorrection" ${balanceColumn}
    FROM history AS movement
    JOIN suppliers AS supplier ON supplier.id = movement.supplier_id
    ${scope}
      AND (${after ?? null}::uuid IS NULL OR (movement.at, movement.sale_order, movement.kind_order, movement.id) <
        (SELECT at, sale_order, kind_order, id FROM history WHERE id = ${after ?? null}::uuid))
    ORDER BY movement.at DESC, movement.sale_order DESC, movement.kind_order DESC, movement.id DESC
    LIMIT ${limit + 1}`.execute(database);
  return {
    items: rows
      .slice(0, limit)
      .map((row) => ({ ...row, at: row.at.toISOString() })),
    next: rows.length > limit ? (rows[limit - 1]?.id ?? null) : null,
  };
}

export function simulate(
  database: Kysely<DatabaseSchema>,
  supplierId: string,
  input: SimulationRequest,
): Promise<Simulation> {
  return database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (transaction) => {
      await assertAccount(transaction, supplierId);
      if (cents(input.amount).isZero())
        throw new HttpError(
          422,
          "SIMULATION_AMOUNT_REQUIRED",
          "Ingresá un importe mayor que cero.",
        );
      const origins = await loadFundingOrigins(
        transaction,
        supplierId,
        new Date(),
      );
      const before = accountAmounts(origins);
      if (
        input.mode === "balance" &&
        cents(input.amount).gt(before.balance.replace(".", ""))
      ) {
        throw new HttpError(
          422,
          "INSUFFICIENT_BALANCE",
          `El saldo monetario máximo para simular es ${before.balance.replace(".", ",")} ARS.`,
        );
      }
      const result = validateFundingErrors(() =>
        input.mode === "price"
          ? purchase(origins, input.amount)
          : purchaseUsingBalance(origins, input.amount),
      );
      const after = accountAmounts(result.origins);
      return {
        ...before,
        ...fundingAmounts(
          result,
          input.mode === "price" ? input.amount : undefined,
        ),
        remaining: after.balance,
        remainingPower: after.power,
      };
    });
}

type CashMovementFilters = {
  kind?: CashMovementKind;
  method?: "cash" | "transfer";
  from?: string;
  to?: string;
  minimumAmount?: string;
  q?: string;
  pageSize?: "10" | "25" | "50";
};

const legacyCashLedger = sql`
  SELECT movement.*, null::text AS direct_kind, null::text AS destination_method,
    null::text AS concept, null::text AS partner_name,
    CASE WHEN sale_id IS NOT NULL THEN amount ELSE -amount END AS signed_amount
  FROM (SELECT id, sale_id, withdrawal_id, method, amount, recorded_at, actor_staff_id
    FROM economic_cash_movements WHERE active) AS movement
`;

function cashPositions(options?: CashMovementFilters) {
  return sql`
    SELECT ledger.*, coalesce(direct_kind, CASE WHEN sale_id IS NULL THEN 'withdrawal' ELSE 'sale' END) AS kind
    FROM (${options ? cashLedger : legacyCashLedger}) AS ledger
  `;
}

function cashMovementCriteria(options?: CashMovementFilters) {
  const q = options?.q?.trim().toLowerCase() || null;
  return sql`
    (${options?.kind ?? null}::text IS NULL OR kind = ${options?.kind ?? null})
    AND (${options?.method ?? null}::text IS NULL OR method = ${options?.method ?? null} OR destination_method = ${options?.method ?? null})
    AND (${options?.from ?? null}::date IS NULL OR recorded_at >= (${options?.from ?? null}::date::timestamp AT TIME ZONE 'America/Argentina/Cordoba'))
    AND (${options?.to ?? null}::date IS NULL OR recorded_at < ((${options?.to ?? null}::date + 1)::timestamp AT TIME ZONE 'America/Argentina/Cordoba'))
    AND (${options?.minimumAmount ?? null}::numeric IS NULL OR abs(signed_amount) >= ${options?.minimumAmount ?? null}::numeric)
    AND (${q}::text IS NULL
      OR starts_with(movement.id::text, ${q})
      OR starts_with(movement.sale_id::text, ${q})
      OR starts_with(movement.withdrawal_id::text, ${q})
      OR EXISTS (SELECT 1 FROM economic_corrections revision
        WHERE (revision.cash_movement_id = movement.id OR revision.withdrawal_id = movement.withdrawal_id)
          AND starts_with(revision.id::text, ${q})))
  `;
}

export async function summarizeCashMovements(
  database: Kysely<DatabaseSchema>,
  options?: CashMovementFilters,
): Promise<CashMovementSummary> {
  const { rows: [totals] } = await sql<CashMovementSummary>`
    WITH flows AS (
      SELECT count(*)::int AS movements,
        coalesce(sum(signed_amount) FILTER (WHERE destination_method IS NULL AND signed_amount > 0 AND method = 'cash'), 0) AS cash_in,
        coalesce(sum(signed_amount) FILTER (WHERE destination_method IS NULL AND signed_amount > 0 AND method = 'transfer'), 0) AS transfer_in,
        coalesce(sum(-signed_amount) FILTER (WHERE destination_method IS NULL AND signed_amount < 0 AND method = 'cash'), 0) AS cash_out,
        coalesce(sum(-signed_amount) FILTER (WHERE destination_method IS NULL AND signed_amount < 0 AND method = 'transfer'), 0) AS transfer_out
      FROM (${cashPositions(options)}) AS movement
      WHERE ${cashMovementCriteria(options)}
    )
    SELECT movements,
      json_build_object('total', (cash_in + transfer_in)::numeric(38,2)::text,
        'cash', cash_in::numeric(38,2)::text, 'transfer', transfer_in::numeric(38,2)::text) AS income,
      json_build_object('total', (cash_out + transfer_out)::numeric(38,2)::text,
        'cash', cash_out::numeric(38,2)::text, 'transfer', transfer_out::numeric(38,2)::text) AS expense,
      (cash_in + transfer_in - cash_out - transfer_out)::numeric(38,2)::text AS difference
    FROM flows
  `.execute(database);
  if (!totals) throw new Error("Cash movement summary did not return totals");
  return totals;
}

export function readCash(
  database: Kysely<DatabaseSchema>,
  cursor?: string,
  options?: CashMovementFilters,
): Promise<CashPosition> {
  return database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (transaction) => {
      const now = new Date();
      const limit = Number(options?.pageSize ?? pageSize);
      const ledger = options ? cashLedger : legacyCashLedger;
      const {
        rows: [totals],
      } = await sql<Omit<CashPosition, "items" | "next">>`
      WITH ledger AS (${ledger}), opening AS (SELECT cash, transfer FROM opening_fund WHERE singleton_id = 1),
      flows AS (SELECT coalesce(sum(signed_amount) FILTER (WHERE method = 'cash'), 0)
          + coalesce(sum(amount) FILTER (WHERE destination_method = 'cash'), 0) AS cash,
        coalesce(sum(signed_amount) FILTER (WHERE method = 'transfer'), 0)
          + coalesce(sum(amount) FILTER (WHERE destination_method = 'transfer'), 0) AS transfer
        FROM ledger),
      position AS (SELECT NOT EXISTS (SELECT 1 FROM opening) AS "openingPending", cash + coalesce((SELECT cash FROM opening), 0) AS cash,
        transfer + coalesce((SELECT transfer FROM opening), 0) AS transfer FROM flows),
      debt AS (SELECT coalesce(sum(remaining_amount), 0) AS total,
        coalesce(sum(remaining_amount) FILTER (WHERE withdrawal_at IS NULL OR withdrawal_at <= ${now}), 0) AS eligible
        FROM credit_origins WHERE remaining_amount > 0)
      SELECT position."openingPending", position.cash::numeric(38,2)::text, position.transfer::numeric(38,2)::text,
        coalesce((SELECT cash FROM opening), 0)::numeric(38,2)::text AS "openingCash",
        coalesce((SELECT transfer FROM opening), 0)::numeric(38,2)::text AS "openingTransfer",
        coalesce((SELECT sum(signed_amount) FROM ledger WHERE signed_amount > 0), 0)::numeric(38,2)::text AS "cashIn",
        coalesce((SELECT sum(-signed_amount) FROM ledger WHERE signed_amount < 0 AND destination_method IS NULL), 0)::numeric(38,2)::text AS "cashOut",
        (position.cash + position.transfer)::numeric(38,2)::text AS total, debt.total::numeric(38,2)::text AS obligations,
        debt.eligible::numeric(38,2)::text, (debt.total - debt.eligible)::numeric(38,2)::text AS waiting,
        CASE WHEN position."openingPending" THEN NULL ELSE (position.cash + position.transfer - debt.total)::numeric(38,2)::text END AS "afterObligations"
      FROM position, debt`.execute(transaction);
      if (!totals) throw new Error("Cash position query did not return totals");
      const { rows } = await sql<
        Omit<CashPosition["items"][number], "at"> & { at: Date }
      >`
      WITH positions AS (${cashPositions(options)})
      SELECT movement.id, sale_id AS "saleId", withdrawal_id AS "withdrawalId", recorded_at AS at,
        method, CASE WHEN destination_method IS NULL THEN signed_amount::numeric(18,2)::text ELSE amount::text END AS amount,
        kind, destination_method AS destination, concept, partner_name AS "partnerName",
        ${options ? sql`staff.display_name` : sql`NULL::text`} AS "actorName",
        ARRAY(SELECT DISTINCT kind FROM economic_corrections revision
          WHERE (revision.cash_movement_id = movement.id OR revision.withdrawal_id = movement.withdrawal_id)
            AND revision.kind IN ('cash', 'withdrawal', 'blocked')) AS corrections
      FROM positions AS movement ${options ? sql`LEFT JOIN staff_accounts AS staff ON staff.id = movement.actor_staff_id` : sql``}
      WHERE (${cursor ?? null}::uuid IS NULL OR (recorded_at, movement.id) <
        (SELECT recorded_at, id FROM positions WHERE id = ${cursor ?? null}::uuid))
        AND ${cashMovementCriteria(options)}
      ORDER BY recorded_at DESC, movement.id DESC LIMIT ${limit + 1}`.execute(
        transaction,
      );
      return {
        ...totals,
        operationsAvailable: Boolean(options),
        items: rows
          .slice(0, limit)
          .map((row) => ({ ...row, at: row.at.toISOString() })),
        next: rows.length > limit ? (rows[limit - 1]?.id ?? null) : null,
      };
    });
}
