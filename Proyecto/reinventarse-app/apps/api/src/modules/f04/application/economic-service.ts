import { randomUUID } from "node:crypto";
import { type Kysely, type Transaction } from "kysely";
import {
  OPENING_BALANCES_CAPABILITY,
  OPENING_FUND_CAPABILITY,
  type ChangeEconomicConditions,
  type EconomicConditions,
  type OpeningAmounts,
  type OpeningFund,
  type OpeningFundStatus,
  type StaffCapability,
} from "@reinventarse/contracts";
import { withCoordinatedTransaction } from "../../../database/connection.js";
import type { DatabaseSchema } from "../../../database/types.js";
import { hashRequest } from "../../../http/request-hash.js";
import { HttpError } from "../../../http/errors.js";
import type { StaffActor } from "../../security/application/admin-session-service.js";
import { hasCapability } from "../../security/domain/capabilities.js";
import { isSessionTimeValid } from "../../security/domain/session.js";
import { algorithm, cents, sumMoney } from "../domain/money.js";

type EconomicDatabase = Kysely<DatabaseSchema>;
type EconomicTransaction = Transaction<DatabaseSchema>;
type EconomicCommand = "conditions" | "opening-fund" | "opening-balances";
export type EconomicActor = Pick<StaffActor, "id" | "sessionTokenHash">;
const conditionsCapability = "businessPercentages.manage";

interface OpeningBalanceBatch {
  sourceKey: string;
  entries: readonly {
    supplierId: string;
    sourceReference: string;
    amount: string | null;
  }[];
}

export async function readConditions(database: EconomicDatabase) {
  return database
    .selectFrom("economic_conditions")
    .selectAll()
    .orderBy("version", "desc")
    .limit(1)
    .executeTakeFirstOrThrow();
}

function publicConditions(
  row: Awaited<ReturnType<typeof readConditions>>,
): EconomicConditions {
  return {
    version: row.version,
    monetarySupplierBps: row.monetary_supplier_bps,
    monetaryBusinessBps: 10000 - row.monetary_supplier_bps,
    reinvestmentSupplierBps: row.reinvestment_supplier_bps,
    reinvestmentBusinessBps: 10000 - row.reinvestment_supplier_bps,
    effectiveAt: row.effective_at.toISOString(),
    algorithm: row.algorithm,
  };
}

function fundDto(row: {
  cash: string;
  transfer: string;
  recorded_at: Date;
}): OpeningFund {
  return {
    cash: row.cash,
    transfer: row.transfer,
    total: sumMoney([row.cash, row.transfer]),
    recordedAt: row.recorded_at.toISOString(),
  };
}

export function requireCapability(
  staff: { role: StaffActor["role"]; capabilities: readonly string[] },
  capability: StaffCapability,
) {
  if (!hasCapability(staff.role, staff.capabilities, capability)) {
    throw new HttpError(
      403,
      "CAPABILITY_REQUIRED",
      "Tu cuenta no tiene permiso para esta acción.",
    );
  }
}

export async function revalidateStaff(
  transaction: EconomicTransaction,
  actor: EconomicActor,
  capability: StaffCapability,
  now: Date,
) {
  const current = await transaction
    .selectFrom("admin_sessions as session")
    .innerJoin("staff_accounts as staff", "staff.id", "session.staff_id")
    .select([
      "session.created_at",
      "session.last_active_at",
      "session.expires_at",
      "session.revoked_at",
      "staff.is_enabled",
      "staff.display_name",
      "staff.role",
      "staff.capabilities",
    ])
    .where("session.session_token_hash", "=", actor.sessionTokenHash)
    .where("session.staff_id", "=", actor.id)
    .forUpdate("session")
    .executeTakeFirst();
  if (
    !current ||
    !current.is_enabled ||
    current.revoked_at ||
    !isSessionTimeValid({
      createdAt: current.created_at,
      lastActiveAt: current.last_active_at,
      expiresAt: current.expires_at,
      now,
    })
  ) {
    throw new HttpError(
      401,
      "ADMIN_SESSION_INVALID",
      "La sesión venció o fue revocada. Volvé a iniciar sesión.",
    );
  }
  requireCapability(current, capability);
  return current;
}

function findAttempt(
  database: EconomicDatabase,
  command: EconomicCommand,
  actorId: string,
  key: string,
) {
  return database
    .selectFrom("idempotency_records")
    .select(["request_hash", "response_body"])
    .where("scope", "=", `f04:${command}:${actorId}`)
    .where("idempotency_key", "=", key)
    .where("status", "=", "completed")
    .executeTakeFirst();
}

export async function persistOpeningFund(
  transaction: EconomicTransaction,
  actorId: string,
  input: OpeningAmounts,
  now: Date,
) {
  try {
    cents(sumMoney([input.cash, input.transfer]));
  } catch {
    throw new HttpError(
      422,
      "INVALID_OPENING_FUND_AMOUNT",
      "Ingresá ambos importes en pesos. La suma debe quedar dentro del rango admitido.",
    );
  }
  const current = await transaction
    .selectFrom("opening_fund")
    .select("singleton_id")
    .where("singleton_id", "=", 1)
    .executeTakeFirst();
  if (current) {
    throw new HttpError(
      409,
      "OPENING_FUND_ALREADY_RECORDED",
      "El fondo inicial ya está registrado. Actualizá la vista para consultarlo.",
    );
  }
  const row = await transaction
    .insertInto("opening_fund")
    .values({
      singleton_id: 1,
      cash: input.cash,
      transfer: input.transfer,
      recorded_at: now,
      actor_staff_id: actorId,
    })
    .returning(["cash", "transfer", "recorded_at"])
    .executeTakeFirstOrThrow();
  return fundDto(row);
}

export async function persistOpeningBalanceBatch(
  transaction: EconomicTransaction,
  actorId: string,
  batch: OpeningBalanceBatch,
  now: Date,
) {
  const referencePattern = /^[A-Za-z0-9._:#/-]{1,96}$/;
  const supplierIds = [
    ...new Set(batch.entries.map((entry) => entry.supplierId)),
  ];
  const references = new Set(
    batch.entries.map((entry) => entry.sourceReference),
  );
  if (
    !referencePattern.test(batch.sourceKey) ||
    batch.entries.length === 0 ||
    batch.entries.length > 1000 ||
    supplierIds.length !== batch.entries.length ||
    references.size !== batch.entries.length ||
    batch.entries.some(
      (entry) => !referencePattern.test(entry.sourceReference),
    )
  ) {
    throw new HttpError(
      422,
      "INVALID_OPENING_BALANCE_BATCH",
      "Revisá el lote, sus referencias y la correspondencia de titulares.",
    );
  }
  const confirmed = batch.entries.filter(
    (entry) => entry.amount !== null,
  );
  let total: string;
  try {
    total = sumMoney(confirmed.map((entry) => entry.amount!));
  } catch {
    throw new HttpError(
      422,
      "INVALID_OPENING_BALANCE_AMOUNT",
      "Hay un importe de arrastre inválido en el lote.",
    );
  }
  const suppliers = await transaction
    .selectFrom("suppliers")
    .select("id")
    .where("id", "in", supplierIds)
    .execute();
  if (suppliers.length !== supplierIds.length) {
    throw new HttpError(
      422,
      "INVALID_OPENING_BALANCE_SUPPLIER",
      "Hay titulares del lote que no existen en el sistema.",
    );
  }
  const protectedAccount = await transaction
    .selectFrom("withdrawal_intents")
    .select("id")
    .where("supplier_id", "in", supplierIds)
    .where("status", "in", ["protected", "uncertain"])
    .limit(1)
    .executeTakeFirst();
  if (protectedAccount)
    throw new HttpError(
      409,
      "WITHDRAWAL_PROTECTED",
      "El lote incluye una cuenta con retiro protegido. Consultá ese retiro antes de registrar el arrastre.",
    );
  const duplicateBatch = await transaction
    .selectFrom("opening_balance_batches")
    .select("id")
    .where("source_key", "=", batch.sourceKey)
    .executeTakeFirst();
  const duplicateSupplier = await transaction
    .selectFrom("opening_balance_entries")
    .select("id")
    .where("supplier_id", "in", supplierIds)
    .where("amount", "is not", null)
    .limit(1)
    .executeTakeFirst();
  if (duplicateBatch || duplicateSupplier) {
    throw new HttpError(
      409,
      "OPENING_BALANCE_ALREADY_RECORDED",
      "El lote o alguno de sus titulares ya tiene un arrastre confirmado.",
    );
  }

  const batchId = randomUUID();
  await transaction
    .insertInto("opening_balance_batches")
    .values({
      id: batchId,
      source_key: batch.sourceKey,
      actor_staff_id: actorId,
      recorded_at: now,
    })
    .execute();
  const rows = batch.entries.map((entry) => ({
    id: randomUUID(),
    batch_id: batchId,
    supplier_id: entry.supplierId,
    source_reference: entry.sourceReference,
    amount: entry.amount,
  }));
  await transaction
    .insertInto("opening_balance_entries")
    .values(rows)
    .execute();
  const credits = rows.flatMap((entry) =>
    entry.amount !== null && entry.amount !== "0.00"
      ? [
          {
            id: randomUUID(),
            supplier_id: entry.supplier_id,
            opening_entry_id: entry.id,
            sale_line_id: null,
            factor_numerator: 1,
            factor_denominator: 1,
            initial_amount: entry.amount,
            remaining_amount: entry.amount,
            benefit_budget: "0.00",
            withdrawal_at: null,
          },
        ]
      : [],
  );
  if (credits.length > 0)
    await transaction
      .insertInto("credit_origins")
      .values(credits)
      .execute();
  return {
    batchId,
    confirmed: confirmed.length,
    pending: rows.length - confirmed.length,
    total,
  };
}

export class EconomicService {
  constructor(
    private readonly database: EconomicDatabase,
    private readonly clock = () => new Date(),
  ) {}

  async getConditions(actor: StaffActor): Promise<EconomicConditions> {
    requireCapability(actor, conditionsCapability);
    return publicConditions(await readConditions(this.database));
  }

  async getOpeningFund(actor: StaffActor): Promise<OpeningFundStatus> {
    if (
      !hasCapability(actor.role, actor.capabilities, OPENING_FUND_CAPABILITY)
    ) {
      requireCapability(actor, "cash.read");
    }
    const row = await this.database
      .selectFrom("opening_fund")
      .select(["cash", "transfer", "recorded_at"])
      .where("singleton_id", "=", 1)
      .executeTakeFirst();
    return { fund: row ? fundDto(row) : null };
  }

  async getAttempt(
    actor: StaffActor,
    command: "conditions" | "opening-fund",
    key: string,
  ) {
    requireCapability(
      actor,
      command === "conditions" ? conditionsCapability : OPENING_FUND_CAPABILITY,
    );
    const prior = await findAttempt(this.database, command, actor.id, key);
    if (!prior?.response_body) {
      throw new HttpError(
        404,
        "ECONOMIC_ATTEMPT_NOT_FOUND",
        "Todavía no encontramos una confirmación para esta solicitud.",
      );
    }
    return prior.response_body;
  }

  changeConditions(
    actor: EconomicActor,
    key: string,
    input: ChangeEconomicConditions,
  ) {
    return this.#execute(
      "conditions",
      conditionsCapability,
      actor,
      key,
      input,
      async (transaction, now) => {
        const {
          monetaryBusinessBps,
          monetarySupplierBps,
          reinvestmentBusinessBps,
          reinvestmentSupplierBps,
        } = input;
        const parts = [
          monetaryBusinessBps,
          monetarySupplierBps,
          reinvestmentBusinessBps,
          reinvestmentSupplierBps,
        ];
        if (
          parts.some(
            (value) => !Number.isInteger(value) || value < 0 || value > 10000,
          ) ||
          monetaryBusinessBps + monetarySupplierBps !== 10000 ||
          reinvestmentBusinessBps + reinvestmentSupplierBps !== 10000 ||
          monetarySupplierBps === 0 ||
          reinvestmentSupplierBps < monetarySupplierBps
        ) {
          throw new HttpError(
            422,
            "INVALID_ECONOMIC_SHARES",
            "Cada reparto debe sumar 100 %. La parte monetaria de la proveedora debe ser positiva y la de reinversión, igual o mayor.",
          );
        }

        const previous = await readConditions(transaction);
        if (previous.version !== input.expectedVersion) {
          throw new HttpError(
            409,
            "ECONOMIC_CONDITIONS_VERSION_CONFLICT",
            "Los porcentajes cambiaron. Actualizá la configuración antes de guardar.",
          );
        }
        if (
          previous.monetary_supplier_bps === monetarySupplierBps &&
          previous.reinvestment_supplier_bps === reinvestmentSupplierBps
        ) {
          return publicConditions(previous);
        }

        const row = await transaction
          .insertInto("economic_conditions")
          .values({
            version: previous.version + 1,
            monetary_supplier_bps: monetarySupplierBps,
            reinvestment_supplier_bps: reinvestmentSupplierBps,
            algorithm,
            effective_at: new Date(
              Math.max(now.getTime(), previous.effective_at.getTime()),
            ),
            actor_staff_id: actor.id,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        return publicConditions(row);
      },
    );
  }

  recordOpeningFund(actor: EconomicActor, key: string, input: OpeningAmounts) {
    return this.#execute(
      "opening-fund",
      OPENING_FUND_CAPABILITY,
      actor,
      key,
      input,
      (transaction, now) => persistOpeningFund(transaction, actor.id, input, now),
    );
  }

  // Internal entry point for a verified opening batch. HTTP and the real cutover come later.
  recordOpeningBalances(
    actor: EconomicActor,
    key: string,
    batch: OpeningBalanceBatch,
  ) {
    return this.#execute(
      "opening-balances",
      OPENING_BALANCES_CAPABILITY,
      actor,
      key,
      batch,
      (transaction, now) => persistOpeningBalanceBatch(transaction, actor.id, batch, now),
    );
  }

  #execute<Result extends Record<string, unknown>>(
    command: EconomicCommand,
    capability: StaffCapability,
    actor: EconomicActor,
    key: string,
    input: unknown,
    operation: (transaction: EconomicTransaction, now: Date) => Promise<Result>,
  ): Promise<Result> {
    const hash = hashRequest(input);
    return withCoordinatedTransaction(
      this.database,
      async (transaction) => {
        const now = this.clock();
        await revalidateStaff(transaction, actor, capability, now);
        const previous = await findAttempt(transaction, command, actor.id, key);
        if (previous) {
          if (previous.request_hash !== hash) {
            throw new HttpError(
              409,
              "IDEMPOTENCY_CONFLICT",
              "La clave ya se usó con otros datos. Revisá el resultado anterior.",
            );
          }
          // Each command stores its own DTO under a distinct scope, in this transaction.
          return previous.response_body as Result;
        }
        const result = await operation(transaction, now);
        await transaction
          .insertInto("idempotency_records")
          .values({
            id: randomUUID(),
            scope: `f04:${command}:${actor.id}`,
            idempotency_key: key,
            request_hash: hash,
            status: "completed",
            response_status: 200,
            response_body: result,
            created_at: now,
            expires_at: "infinity",
          })
          .execute();
        return result;
      },
      { lockTimeoutMs: 4000, statementTimeoutMs: 5000 },
    );
  }
}
