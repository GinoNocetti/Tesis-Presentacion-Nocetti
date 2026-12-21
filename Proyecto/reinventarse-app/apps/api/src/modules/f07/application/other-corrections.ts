import { randomUUID } from "node:crypto";
import type { Correction } from "@reinventarse/contracts";
import { sql } from "kysely";
import { validateWithdrawalSequence } from "./withdrawal-sequence.js";
import { HttpError } from "../../../http/errors.js";
import { cents, sumMoney } from "../../f04/domain/money.js";
import { requireRecordedFunds } from "../../f06/application/cash-ledger.js";
import {
  figure,
  guardAccounts,
  record,
  reject,
  type Db,
  type Plan,
  type Tx,
} from "./correction-plan.js";

const minus = (left: string, right: string) =>
  cents(left).minus(cents(right)).div(100).toFixed(2);
const unavailable = () =>
  new HttpError(
    404,
    "CORRECTION_SOURCE_NOT_FOUND",
    "No encontramos el registro de origen indicado.",
  );
const medium = (value: string) =>
  value === "cash" ? "Efectivo" : "Transferencia";

export async function planAccount(
  db: Db,
  input: Extract<Correction, { kind: "opening" }>,
): Promise<Plan> {
  const origin = await db
    .selectFrom("credit_origins as origin")
    .innerJoin(
      "opening_balance_entries as entry",
      "entry.id",
      "origin.opening_entry_id",
    )
    .selectAll("origin")
    .select("entry.source_reference")
    .where("origin.id", "=", input.originId)
    .executeTakeFirst();
  if (!origin?.opening_entry_id) throw unavailable();
  const entryId = origin.opening_entry_id;
  if (input.source.trim() !== origin.source_reference)
    reject("La referencia indicada no corresponde a la fuente del arrastre.");
  if (input.amount === origin.initial_amount)
    throw new HttpError(
      422,
      "CORRECTION_UNCHANGED",
      "El importe indicado coincide con el arrastre vigente.",
    );
  await guardAccounts(db, [origin.supplier_id]);
  const remaining = minus(
    input.amount,
    sumMoney([origin.purchased_amount, origin.withdrawn_amount]),
  );
  if (remaining.startsWith("-"))
    reject("El nuevo arrastre no respalda las compras o retiros registrados.");
  if (cents(input.amount).gt(cents(origin.initial_amount))) {
    const displaced = await db
      .selectFrom("credit_applications as application")
      .innerJoin("credit_origins as other", "other.id", "application.origin_id")
      .select("application.id")
      .where("application.active", "=", true)
      .where("other.supplier_id", "=", origin.supplier_id)
      .where("other.fifo_ordinal", ">", origin.fifo_ordinal)
      .executeTakeFirst();
    if (displaced)
      reject(
        "La rectificación podría cambiar el orden de créditos de aplicaciones posteriores.",
      );
  }
  return {
    rows: [
      figure("Arrastre de la fuente", origin.initial_amount, input.amount),
      figure("Saldo restante", origin.remaining_amount, remaining),
    ],
    snapshot: origin,
    apply: async (tx, actor, at, rows) => {
      const id = await record(
        tx,
        { opening_entry_id: entryId },
        input,
        actor,
        at,
        origin,
        {
          initial: input.amount,
          remaining,
          source: origin.source_reference,
          factor: 1,
        },
        rows,
      );
      await tx
        .updateTable("credit_origins")
        .set({ initial_amount: input.amount, remaining_amount: remaining })
        .where("id", "=", origin.id)
        .execute();
      return { id, replacementSaleId: null };
    },
  };
}

async function checkFunds(
  db: Db,
  before: {
    amount: string;
    method: "cash" | "transfer";
    destination: "cash" | "transfer" | null;
    incoming: boolean;
  },
  after: typeof before,
) {
  for (const method of ["cash", "transfer"] as const) {
    const effect = (value: typeof before) => {
      if (method === value.method)
        return cents(value.amount).mul(value.incoming ? 1 : -1);
      return method === value.destination ? cents(value.amount) : cents("0.00");
    };
    const reduction = effect(before).minus(effect(after));
    if (reduction.gt(0))
      await requireRecordedFunds(db, method, reduction.div(100).toFixed(2));
  }
}

export async function planCash(
  db: Db,
  input: Extract<Correction, { kind: "cash" }>,
): Promise<Plan> {
  const current = await db
    .selectFrom("economic_cash_movements")
    .selectAll()
    .where("id", "=", input.movementId)
    .where("active", "=", true)
    .executeTakeFirst();
  if (!current) throw unavailable();
  if (!current.direct_kind)
    reject(
      current.sale_id
        ? "Rectificá el cobro desde la venta vinculada."
        : "Rectificá el egreso desde el retiro vinculado.",
    );
  if (cents(input.amount).isZero())
    reject("Ingresá el importe positivo del hecho registrado.");
  const destination: "cash" | "transfer" | null =
    current.direct_kind === "internal-transfer"
      ? input.method === "cash"
        ? "transfer"
        : "cash"
      : null;
  const concept =
    current.direct_kind === "expense"
      ? input.concept?.trim() || current.concept
      : current.concept;
  const incoming = current.direct_kind === "contribution";
  if (
    input.amount === current.amount &&
    input.method === current.method &&
    concept === current.concept
  )
    throw new HttpError(
      422,
      "CORRECTION_UNCHANGED",
      "El movimiento coincide con los datos registrados.",
    );
  await checkFunds(
    db,
    {
      amount: current.amount,
      method: current.method,
      destination: current.destination_method,
      incoming,
    },
    { amount: input.amount, method: input.method, destination, incoming },
  );
  return {
    rows: [
      figure("Importe registrado", current.amount, input.amount),
      {
        label: "Medio",
        before: medium(current.method),
        after: medium(input.method),
        monetary: false,
      },
      ...(concept
        ? [
            {
              label: "Concepto",
              before: current.concept ?? "",
              after: concept,
              monetary: false,
            },
          ]
        : []),
    ],
    snapshot: current,
    apply: async (tx, actor, at, rows) => {
      const updated = {
        amount: input.amount,
        method: input.method,
        destination_method: destination,
        concept,
      };
      const id = await record(
        tx,
        { cash_movement_id: current.id },
        input,
        actor,
        at,
        current,
        updated,
        rows,
      );
      await tx
        .updateTable("economic_cash_movements")
        .set(updated)
        .where("id", "=", current.id)
        .execute();
      return { id, replacementSaleId: null };
    },
  };
}

async function accountOrigins(db: Db, suppliers: string[]) {
  return db
    .selectFrom("credit_origins as origin")
    .leftJoin("economic_sale_lines as line", "line.id", "origin.sale_line_id")
    .leftJoin("economic_sales as sale", "sale.id", "line.sale_id")
    .leftJoin(
      "opening_balance_entries as entry",
      "entry.id",
      "origin.opening_entry_id",
    )
    .leftJoin("opening_balance_batches as batch", "batch.id", "entry.batch_id")
    .selectAll("origin")
    .select([
      "line.sale_id",
      sql<Date>`coalesce(sale.registered_at, batch.recorded_at)`.as(
        "credited_at",
      ),
    ])
    .where("origin.supplier_id", "in", suppliers)
    .where((eb) =>
      eb.or([eb("line.active", "=", true), eb("line.id", "is", null)]),
    )
    .orderBy("origin.fifo_ordinal")
    .execute();
}

export async function planWithdrawal(
  db: Db,
  input: Extract<Correction, { kind: "withdrawal" }>,
): Promise<Plan> {
  const current = await db
    .selectFrom("withdrawal_intents")
    .selectAll()
    .where("id", "=", input.withdrawalId)
    .executeTakeFirst();
  if (!current) throw unavailable();
  if (current.status !== "confirmed" || !current.resolved_at)
    reject(
      "Solo se puede rectificar el registro de un retiro que ya fue confirmado.",
    );
  if (cents(input.amount).isZero())
    reject("Ingresá el importe positivo que se entregó.");
  if (
    input.amount === current.amount &&
    input.method === current.method &&
    input.supplierId === current.supplier_id
  )
    throw new HttpError(
      422,
      "CORRECTION_UNCHANGED",
      "El retiro coincide con los datos registrados.",
    );
  const accounts = [...new Set([input.supplierId, current.supplier_id])];
  await guardAccounts(db, accounts);
  const target = await db
    .selectFrom("suppliers")
    .select(["id", "name"])
    .where("id", "=", input.supplierId)
    .executeTakeFirst();
  const original = await db
    .selectFrom("suppliers")
    .select("name")
    .where("id", "=", current.supplier_id)
    .executeTakeFirst();
  if (!target || !original) throw unavailable();
  const cash = await db
    .selectFrom("economic_cash_movements")
    .selectAll()
    .where("withdrawal_id", "=", current.id)
    .where("active", "=", true)
    .executeTakeFirst();
  if (!cash || cash.amount !== current.amount || cash.method !== current.method)
    reject("El retiro y su egreso no están conciliados.");
  const uses = await db
    .selectFrom("credit_applications")
    .selectAll()
    .where("withdrawal_id", "=", current.id)
    .where("active", "=", true)
    .orderBy("id")
    .execute();
  if (sumMoney(uses.map((use) => use.debit)) !== current.amount)
    reject("El retiro y sus aplicaciones no están conciliados.");
  const cutoff = current.resolved_at;
  const reallocates =
    current.amount !== input.amount || current.supplier_id !== input.supplierId;
  const later = reallocates
    ? await db
        .selectFrom("credit_applications as application")
        .innerJoin(
          "credit_origins as origin",
          "origin.id",
          "application.origin_id",
        )
        .leftJoin("economic_sales as sale", "sale.id", "application.sale_id")
        .leftJoin(
          "withdrawal_intents as withdrawal",
          "withdrawal.id",
          "application.withdrawal_id",
        )
        .select([
          "application.origin_id",
          "application.debit",
          "application.benefit",
          "application.benefit_removed",
          "origin.supplier_id as supplier",
          sql<string>`coalesce(sale.id, withdrawal.id)`.as("operation"),
          sql<Date>`coalesce(sale.registered_at, withdrawal.resolved_at)`.as(
            "at",
          ),
          sql<boolean>`sale.id IS NOT NULL`.as("sale"),
          sql<
            string | null
          >`(SELECT coalesce(sum(final_price),0)::numeric(18,2)::text FROM economic_sale_lines WHERE sale_id = sale.id AND active)`.as(
            "price",
          ),
        ])
        .where("application.active", "=", true)
        .where("origin.supplier_id", "in", accounts)
        .where((eb) =>
          eb.or([
            eb("sale.registered_at", ">=", cutoff),
            eb.and([
              eb("withdrawal.resolved_at", ">=", cutoff),
              eb("withdrawal.id", "!=", current.id),
            ]),
          ]),
        )
        .orderBy("at")
        .orderBy("operation")
        .orderBy("application.origin_id")
        .execute()
    : [];
  await checkFunds(
    db,
    {
      amount: current.amount,
      method: current.method,
      destination: null,
      incoming: false,
    },
    {
      amount: input.amount,
      method: input.method,
      destination: null,
      incoming: false,
    },
  );
  const origins = reallocates ? await accountOrigins(db, accounts) : [];
  const allocation = reallocates
    ? validateWithdrawalSequence(origins, uses, later, {
        supplierId: input.supplierId,
        at: cutoff,
        amount: input.amount,
      })
    : null;
  return {
    rows: [
      figure("Retiro y egreso", current.amount, input.amount),
      {
        label: "Proveedora",
        before: original.name,
        after: target.name,
        monetary: false,
      },
      {
        label: "Medio",
        before: medium(current.method),
        after: medium(input.method),
        monetary: false,
      },
    ],
    snapshot: { current, cash, uses, origins, later, target, original },
    apply: async (tx, actor, at, rows) => {
      const id = await record(
        tx,
        { withdrawal_id: current.id },
        input,
        actor,
        at,
        { current, cash, uses },
        {
          supplierId: input.supplierId,
          amount: input.amount,
          method: input.method,
          applications: allocation?.applications ?? uses,
        },
        rows,
      );
      if (allocation)
        await replaceWithdrawalApplications(
          tx,
          current.id,
          origins,
          uses,
          allocation,
        );
      await tx
        .updateTable("withdrawal_intents")
        .set({
          supplier_id: input.supplierId,
          amount: input.amount,
          method: input.method,
        })
        .where("id", "=", current.id)
        .execute();
      await tx
        .updateTable("economic_cash_movements")
        .set({ amount: input.amount, method: input.method })
        .where("id", "=", cash.id)
        .execute();
      return { id, replacementSaleId: null };
    },
  };
}

async function replaceWithdrawalApplications(
  tx: Tx,
  id: string,
  origins: Awaited<ReturnType<typeof accountOrigins>>,
  uses: { origin_id: string; debit: string; id: string }[],
  allocation: ReturnType<typeof validateWithdrawalSequence>,
) {
  for (const origin of origins) {
    const used = uses.find((use) => use.origin_id === origin.id);
    const current = allocation.applications.find(
      (use) => use.origin_id === origin.id,
    );
    const next = allocation.states.get(origin.id)!;
    const debit = current?.debit ?? "0.00";
    const removed = current?.benefit_removed ?? "0.00";
    if (!used && debit === "0.00") continue;
    await tx
      .updateTable("credit_origins")
      .set({
        remaining_amount: next.money,
        benefit_removed: next.removedBonus,
        withdrawn_amount: sumMoney([
          minus(origin.withdrawn_amount, used?.debit ?? "0.00"),
          debit,
        ]),
      })
      .where("id", "=", origin.id)
      .execute();
    if (used) {
      await tx
        .updateTable("credit_applications")
        .set(
          debit === "0.00"
            ? { active: false }
            : { active: true, debit, benefit_removed: removed },
        )
        .where("id", "=", used.id)
        .execute();
    } else {
      const existing = await tx
        .selectFrom("credit_applications")
        .select("id")
        .where("withdrawal_id", "=", id)
        .where("origin_id", "=", origin.id)
        .executeTakeFirst();
      if (existing) {
        await tx
          .updateTable("credit_applications")
          .set({ active: true, debit, benefit_removed: removed })
          .where("id", "=", existing.id)
          .execute();
      } else {
        await tx
          .insertInto("credit_applications")
          .values({
            id: randomUUID(),
            withdrawal_id: id,
            sale_id: null,
            origin_id: origin.id,
            debit,
            benefit: "0.00",
            benefit_removed: removed,
          })
          .execute();
      }
    }
  }
}
