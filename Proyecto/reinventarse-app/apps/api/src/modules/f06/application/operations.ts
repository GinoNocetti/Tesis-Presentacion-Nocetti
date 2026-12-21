import { randomUUID } from "node:crypto";
import type {
  CashOperationResult,
  CreditOriginKind,
  DirectCash,
  PrepareWithdrawal,
  ResolveWithdrawal,
  StaffCapability,
  Withdrawal,
  WithdrawalList,
} from "@reinventarse/contracts";
import { sql, type Kysely, type Transaction } from "kysely";
import { withCoordinatedTransaction } from "../../../database/connection.js";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";
import { hashRequest } from "../../../http/request-hash.js";
import {
  revalidateStaff,
  type EconomicActor,
} from "../../f04/application/economic-service.js";
import { loadFundingOrigins } from "../../f04/application/sale-economics.js";
import { cents, sumMoney, withdraw } from "../../f04/domain/money.js";
import { requireRecordedFunds } from "./cash-ledger.js";

type Db = Kysely<DatabaseSchema>;
type Tx = Transaction<DatabaseSchema>;
type Staff = Awaited<ReturnType<typeof revalidateStaff>>;
const withdrawalPermission = "supplierPayout.manage";
const active = ["protected", "uncertain"] as const;
const deliveryWindowMs = 5 * 60 * 1000;

export const directPermission: Record<DirectCash["kind"], StaffCapability> = {
  expense: "cash.expense.manage",
  contribution: "cash.contribution.manage",
  "partner-payout": "cash.partnerPayout.manage",
  "internal-transfer": "cash.transfer.manage",
};

async function command<R>(
  db: Db,
  actor: EconomicActor,
  capability: StaffCapability,
  name: string,
  key: string,
  input: unknown,
  clock: () => Date,
  apply: (tx: Tx, now: Date, staff: Staff) => Promise<R>,
) {
  const scope = `f06:${name}:${actor.id}`;
  const requestHash = hashRequest(input);
  return withCoordinatedTransaction(db, async (tx) => {
    const now = clock();
    const staff = await revalidateStaff(tx, actor, capability, now);
    const existing = await tx
      .selectFrom("idempotency_records")
      .select(["request_hash", "response_body"])
      .where("scope", "=", scope)
      .where("idempotency_key", "=", key)
      .where("status", "=", "completed")
      .executeTakeFirst();
    if (existing?.response_body) {
      if (existing.request_hash !== requestHash)
        throw new HttpError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Consultá el resultado de la operación anterior. La misma referencia ya tiene otros datos.",
        );
      return { result: existing.response_body as R, replay: true };
    }
    const result = await apply(tx, now, staff);
    await tx
      .insertInto("idempotency_records")
      .values({
        id: randomUUID(),
        scope,
        idempotency_key: key,
        request_hash: requestHash,
        status: "completed",
        response_status: 200,
        response_body: JSON.stringify(result),
        created_at: now,
        expires_at: "infinity",
      })
      .execute();
    return { result, replay: false };
  });
}

function positive(amount: string) {
  if (cents(amount).isZero())
    throw new HttpError(
      422,
      "POSITIVE_AMOUNT_REQUIRED",
      "Ingresá un importe mayor que cero.",
    );
}

function intents(db: Db) {
  return db
    .selectFrom("withdrawal_intents as intent")
    .innerJoin("suppliers as supplier", "supplier.id", "intent.supplier_id")
    .selectAll("intent")
    .select("supplier.name as supplierName")
    .select(
      sql<boolean>`EXISTS (
      SELECT 1 FROM economic_corrections revision
      WHERE revision.withdrawal_id = intent.id AND revision.kind = 'withdrawal'
        AND revision.before_state #>> '{current,supplier_id}' IS DISTINCT FROM intent.supplier_id::text
    )`.as("holderCorrected"),
    );
}

async function getIntent(db: Db, id: string) {
  const row = await intents(db).where("intent.id", "=", id).executeTakeFirst();
  if (!row)
    throw new HttpError(
      404,
      "WITHDRAWAL_NOT_FOUND",
      "No encontramos ese retiro.",
    );
  return row;
}

type Intent = Awaited<ReturnType<typeof getIntent>>;
function summary(row: Intent): WithdrawalList["items"][number] {
  return {
    id: row.id,
    supplierId: row.supplier_id,
    supplierName: row.supplierName,
    amount: row.amount,
    method: row.method,
    status: row.status,
    preparedAt: row.prepared_at.toISOString(),
    deliveryUntil: (row.delivery_until ?? row.prepared_at).toISOString(),
    resolvedAt: row.resolved_at?.toISOString() ?? null,
    holderCorrected: row.holderCorrected,
  };
}

async function detail(
  db: Db,
  row: Intent,
  includeResolution = false,
): Promise<Withdrawal> {
  const currentApplications = await db
    .selectFrom("credit_applications as use")
    .innerJoin("credit_origins as origin", "origin.id", "use.origin_id")
    .leftJoin("economic_sale_lines as line", "line.id", "origin.sale_line_id")
    .leftJoin("inventory_items as item", "item.id", "line.item_id")
    .select([
      "use.origin_id as originId",
      "use.debit as amount",
      "origin.supplier_id as supplierId",
      sql<CreditOriginKind>`CASE WHEN origin.sale_line_id IS NULL THEN 'opening' ELSE 'sale' END`.as(
        "originKind",
      ),
    ])
    .select([
      sql<string | null>`coalesce(line.item_code, item.code::text)`.as("code"),
      sql<string | null>`coalesce(line.product_name, item.product_name)`.as(
        "product",
      ),
    ])
    .where("use.withdrawal_id", "=", row.id)
    .where("use.active", "=", true)
    .orderBy("origin.fifo_ordinal")
    .execute();
  if (row.status === "confirmed") {
    const receipt = await db
      .selectFrom("economic_cash_movements")
      .select(["amount", "method"])
      .where("withdrawal_id", "=", row.id)
      .where("active", "=", true)
      .executeTakeFirst();
    if (
      !receipt ||
      receipt.amount !== row.amount ||
      receipt.method !== row.method ||
      currentApplications.some(
        ({ supplierId }) => supplierId !== row.supplier_id,
      ) ||
      sumMoney(currentApplications.map(({ amount }) => amount)) !== row.amount
    )
      throw new HttpError(
        409,
        "WITHDRAWAL_REVIEW_REQUIRED",
        "El retiro y su respaldo no coinciden. Pedí revisión a una Socia antes de actuar.",
      );
  }
  const applications = currentApplications.map(
    ({ originId, originKind, amount, code, product }) => ({
      originId,
      originKind,
      amount,
      ...(code ? { code, product } : {}),
    }),
  );
  const result = { ...summary(row), mayDeliver: false, applications };
  if (!includeResolution || !row.resolved_by_staff_id || !row.resolved_at)
    return result;
  const resolver = await db
    .selectFrom("staff_accounts")
    .select("display_name")
    .where("id", "=", row.resolved_by_staff_id)
    .executeTakeFirst();
  const event = await db
    .selectFrom("withdrawal_events")
    .select("note")
    .where("intent_id", "=", row.id)
    .where("actor_staff_id", "=", row.resolved_by_staff_id)
    .where("recorded_at", "=", row.resolved_at)
    .where(
      "action",
      "=",
      row.status === "confirmed" ? "delivered" : "not-delivered",
    )
    .executeTakeFirst();
  return {
    ...result,
    resolution: {
      actorName: resolver?.display_name ?? null,
      note: event?.note ?? null,
    },
  };
}

async function audit(
  tx: Tx,
  intentId: string,
  actor: EconomicActor,
  action: string,
  note: string | null,
  now: Date,
) {
  await tx
    .insertInto("withdrawal_events")
    .values({
      id: randomUUID(),
      intent_id: intentId,
      actor_staff_id: actor.id,
      action,
      note,
      recorded_at: now,
    })
    .execute();
}

async function allocation(
  db: Db,
  supplierId: string,
  amount: string,
  now: Date,
) {
  const origins = await loadFundingOrigins(db, supplierId, now);
  try {
    return { origins, plan: withdraw(origins, amount) };
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "INSUFFICIENT_ELIGIBLE")
      throw error;
    const maximum = sumMoney(
      origins.filter((origin) => origin.eligible).map((origin) => origin.money),
    );
    throw new HttpError(
      422,
      "INSUFFICIENT_ELIGIBLE",
      `El máximo retirable es $ ${maximum}.`,
    );
  }
}

export class CashOperations {
  constructor(
    private readonly db: Db,
    private readonly clock = () => new Date(),
  ) {}

  async prepare(
    actor: EconomicActor,
    supplierId: string,
    key: string,
    input: PrepareWithdrawal,
  ) {
    positive(input.amount);
    const { result, replay } = await command(
      this.db,
      actor,
      withdrawalPermission,
      "withdrawal-prepare",
      key,
      { supplierId, ...input },
      this.clock,
      async (tx, now) => {
        const supplier = await tx
          .selectFrom("suppliers")
          .select("id")
          .where("id", "=", supplierId)
          .executeTakeFirst();
        if (!supplier)
          throw new HttpError(
            404,
            "SUPPLIER_NOT_FOUND",
            "No encontramos esa cuenta.",
          );
        const previous = await intents(tx)
          .where("intent.supplier_id", "=", supplierId)
          .where("intent.status", "in", active)
          .executeTakeFirst();
        if (previous)
          throw new HttpError(
            409,
            "WITHDRAWAL_PROTECTED",
            "La cuenta tiene un retiro protegido. Consultá esa intención antes de actuar.",
          );
        const { plan } = await allocation(tx, supplierId, input.amount, now);
        await requireRecordedFunds(tx, input.method, input.amount);
        const id = randomUUID();
        await tx
          .insertInto("withdrawal_intents")
          .values({
            id,
            supplier_id: supplierId,
            actor_staff_id: actor.id,
            amount: input.amount,
            method: input.method,
            status: "protected",
            prepared_at: now,
            delivery_until: new Date(now.getTime() + deliveryWindowMs),
            allocation_hash: hashRequest(plan.applications),
          })
          .execute();
        await audit(tx, id, actor, "prepared", null, now);
        return detail(tx, await getIntent(tx, id));
      },
    );
    return replay ? this.read(result.id) : { ...result, mayDeliver: true };
  }

  active(supplierId: string) {
    return this.db
      .transaction()
      .setIsolationLevel("repeatable read")
      .setAccessMode("read only")
      .execute(async (tx) => {
        const row = await intents(tx)
          .where("intent.supplier_id", "=", supplierId)
          .where("intent.status", "in", active)
          .executeTakeFirst();
        return { intent: row ? await detail(tx, row) : null };
      });
  }

  async history(
    supplierId: string,
    reference?: string,
  ): Promise<WithdrawalList> {
    let query = intents(this.db).where((eb) =>
      eb.or([
        eb("intent.supplier_id", "=", supplierId),
        eb.exists(
          eb
            .selectFrom("economic_corrections as revision")
            .select("revision.id")
            .whereRef("revision.withdrawal_id", "=", "intent.id")
            .where("revision.kind", "=", "withdrawal")
            .where(
              sql<string>`revision.before_state #>> '{current,supplier_id}'`,
              "=",
              supplierId,
            ),
        ),
      ]),
    );
    if (reference) {
      query =
        query.where(sql<boolean>`(starts_with(intent.id::text, ${reference}) OR EXISTS (
        SELECT 1 FROM economic_corrections revision
        WHERE revision.withdrawal_id = intent.id AND starts_with(revision.id::text, ${reference})
      ))`);
    }
    const rows = await query
      .orderBy("intent.prepared_at", "desc")
      .orderBy("intent.id", "desc")
      .limit(10)
      .execute();
    return { items: rows.map(summary) };
  }

  read(id: string, includeResolution = false) {
    return this.db
      .transaction()
      .setIsolationLevel("repeatable read")
      .setAccessMode("read only")
      .execute(async (tx) =>
        detail(tx, await getIntent(tx, id), includeResolution),
      );
  }

  async resolve(
    actor: EconomicActor,
    id: string,
    key: string,
    input: ResolveWithdrawal,
  ) {
    const { result, replay } = await command(
      this.db,
      actor,
      withdrawalPermission,
      "withdrawal-resolve",
      key,
      { id, ...input },
      this.clock,
      async (tx, now, staff) => {
        const row = await getIntent(tx, id);
        const note = input.note?.trim() || null;
        if (row.status === "confirmed" || row.status === "cancelled") {
          if (
            (row.status === "confirmed" && input.decision === "delivered") ||
            (row.status === "cancelled" && input.decision === "not-delivered")
          )
            return detail(tx, row);
          throw new HttpError(
            409,
            "WITHDRAWAL_REVIEW_REQUIRED",
            "La declaración contradice el resultado registrado. Pedí revisión a una Socia.",
          );
        }
        if (
          input.decision === "uncertain" ||
          input.decision === "contradiction"
        ) {
          await tx
            .updateTable("withdrawal_intents")
            .set({ status: "uncertain" })
            .where("id", "=", id)
            .execute();
          await audit(tx, id, actor, input.decision, note, now);
          return detail(tx, await getIntent(tx, id));
        }
        if (row.status === "uncertain" && (staff.role !== "socia" || !note))
          throw new HttpError(
            409,
            "WITHDRAWAL_REVIEW_REQUIRED",
            "Una Socia debe comprobar el hecho y registrar el motivo antes de resolver.",
          );
        if (input.decision === "delivered") {
          try {
            // Apply the eligible FIFO reviewed at preparation, even if another credit matured meanwhile.
            const { origins, plan } = await allocation(
              tx,
              row.supplier_id,
              row.amount,
              row.prepared_at,
            );
            if (row.allocation_hash !== hashRequest(plan.applications))
              throw new HttpError(
                409,
                "WITHDRAWAL_ALLOCATION_CHANGED",
                "Cambió el respaldo del retiro protegido.",
              );
            await requireRecordedFunds(tx, row.method, row.amount, id);
            const before = new Map(
              origins.map((origin) => [origin.id, origin]),
            );
            const after = new Map(
              plan.origins.map((origin) => [origin.id, origin]),
            );
            for (const application of plan.applications) {
              const original = before.get(application.origin)!;
              const updated = after.get(application.origin)!;
              await tx
                .updateTable("credit_origins")
                .set({
                  remaining_amount: updated.money,
                  benefit_removed: updated.removedBonus,
                  withdrawn_amount: sumMoney([
                    application.debit,
                    await priorWithdrawn(tx, application.origin),
                  ]),
                })
                .where("id", "=", original.id)
                .execute();
              await tx
                .insertInto("credit_applications")
                .values({
                  id: randomUUID(),
                  origin_id: original.id,
                  withdrawal_id: id,
                  sale_id: null,
                  debit: application.debit,
                  benefit: "0.00",
                  benefit_removed: cents(updated.removedBonus)
                    .minus(cents(original.removedBonus))
                    .div(100)
                    .toFixed(2),
                })
                .execute();
            }
            await tx
              .insertInto("economic_cash_movements")
              .values({
                id: randomUUID(),
                withdrawal_id: id,
                sale_id: null,
                amount: row.amount,
                method: row.method,
                recorded_at: now,
                actor_staff_id: actor.id,
              })
              .execute();
          } catch (error) {
            if (
              !(error instanceof HttpError) ||
              ![
                "INSUFFICIENT_ELIGIBLE",
                "CASH_FUNDS_UNAVAILABLE",
                "WITHDRAWAL_ALLOCATION_CHANGED",
              ].includes(error.code)
            )
              throw error;
            await tx
              .updateTable("withdrawal_intents")
              .set({ status: "uncertain" })
              .where("id", "=", id)
              .execute();
            await audit(tx, id, actor, "contradiction", error.code, now);
            return detail(tx, await getIntent(tx, id));
          }
        }
        await tx
          .updateTable("withdrawal_intents")
          .set({
            status: input.decision === "delivered" ? "confirmed" : "cancelled",
            resolved_at: now,
            resolved_by_staff_id: actor.id,
          })
          .where("id", "=", id)
          .execute();
        await audit(tx, id, actor, input.decision, note, now);
        return detail(tx, await getIntent(tx, id));
      },
    );
    // Another authorized user may have resolved it after an earlier reply was lost.
    return replay ? this.read(result.id) : result;
  }

  async registerDirect(actor: EconomicActor, key: string, input: DirectCash) {
    positive(input.amount);
    const operation =
      input.kind === "expense"
        ? { ...input, concept: input.concept.trim() }
        : input;
    if (operation.kind === "expense" && !operation.concept)
      throw new HttpError(
        422,
        "CASH_CONCEPT_REQUIRED",
        "Ingresá el concepto del gasto.",
      );
    const { result } = await command<CashOperationResult>(
      this.db,
      actor,
      directPermission[input.kind],
      "cash",
      key,
      operation,
      this.clock,
      async (tx, now) => {
        if (operation.kind === "internal-transfer") {
          if (operation.method === operation.destination)
            throw new HttpError(
              422,
              "CASH_SAME_FUND",
              "Elegí fondos distintos para origen y destino.",
            );
          await requireRecordedFunds(tx, operation.method, operation.amount);
        }
        let partner: { id: string; display_name: string | null } | undefined;
        if ("partnerId" in operation) {
          partner = await tx
            .selectFrom("staff_accounts")
            .select(["id", "display_name"])
            .where("id", "=", operation.partnerId)
            .where("role", "=", "socia")
            .where("is_enabled", "=", true)
            .executeTakeFirst();
          if (!partner)
            throw new HttpError(
              422,
              "CASH_PARTNER_REQUIRED",
              "Elegí una Socia habilitada.",
            );
        }
        const id = randomUUID();
        await tx
          .insertInto("economic_cash_movements")
          .values({
            id,
            direct_kind: operation.kind,
            concept: operation.kind === "expense" ? operation.concept : null,
            destination_method:
              operation.kind === "internal-transfer"
                ? operation.destination
                : null,
            partner_staff_id: partner?.id ?? null,
            partner_name: partner ? (partner.display_name ?? "Socia") : null,
            amount: operation.amount,
            method: operation.method,
            actor_staff_id: actor.id,
            recorded_at: now,
          })
          .execute();
        return { id, at: now.toISOString(), operation };
      },
    );
    return result;
  }

  async partners() {
    const rows = await this.db
      .selectFrom("staff_accounts")
      .select(["id", "display_name"])
      .where("role", "=", "socia")
      .where("is_enabled", "=", true)
      .orderBy("display_name")
      .orderBy("id")
      .limit(100)
      .execute();
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.display_name ?? "Socia",
      })),
    };
  }

  async directAttempt(actor: EconomicActor, key: string) {
    const row = await this.db
      .selectFrom("idempotency_records")
      .select("response_body")
      .where("scope", "=", `f06:cash:${actor.id}`)
      .where("idempotency_key", "=", key)
      .where("status", "=", "completed")
      .executeTakeFirst();
    if (!row?.response_body)
      throw new HttpError(
        404,
        "CASH_ATTEMPT_NOT_FOUND",
        "Todavía no encontramos un registro para esta operación.",
      );
    return row.response_body as CashOperationResult;
  }
}

async function priorWithdrawn(tx: Tx, id: string) {
  const row = await tx
    .selectFrom("credit_origins")
    .select("withdrawn_amount")
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  return row.withdrawn_amount;
}
