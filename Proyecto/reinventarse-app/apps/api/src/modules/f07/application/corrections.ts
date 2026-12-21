import { randomUUID } from "node:crypto";
import type {
  ConfirmCorrection,
  Correction,
  CorrectionPreview,
  CorrectionHistory,
  CorrectionResult,
  StaffCapability,
} from "@reinventarse/contracts";
import { record, type Db, type Plan, type Source } from "./correction-plan.js";
import { withCoordinatedTransaction } from "../../../database/connection.js";

import { HttpError } from "../../../http/errors.js";
import { hashRequest } from "../../../http/request-hash.js";
import {
  requireCapability,
  revalidateStaff,
  type EconomicActor,
} from "../../f04/application/economic-service.js";
import type { StaffActor } from "../../security/application/admin-session-service.js";
import { planSale } from "./sale-corrections.js";
import { planAccount, planCash, planWithdrawal } from "./other-corrections.js";
import { analyticsCorrectionPosition, queueAnalyticsCorrection } from "../../f08/analytics-corrections.js";

export const correctionPermission = {
  void: "sales.manage",
  price: "sales.manage",
  exchange: "sales.manage",
  opening: "supplierBalance.adjust",
  withdrawal: "supplierPayout.manage",
  cash: "cash.read",
} satisfies Record<Correction["kind"], StaffCapability>;

function authorize(
  actor: Parameters<typeof requireCapability>[0],
  kind: Correction["kind"],
) {
  requireCapability(actor, correctionPermission[kind]);
  if (kind === "cash" && actor.role !== "socia")
    throw new HttpError(
      403,
      "CAPABILITY_REQUIRED",
      "La rectificación de Caja está reservada a Socia.",
    );
}

function prepare(db: Db, input: Correction, at: Date): Promise<Plan> {
  if (!input.reason.trim())
    throw new HttpError(
      422,
      "CORRECTION_REASON_REQUIRED",
      "Ingresá el motivo de la corrección.",
    );
  switch (input.kind) {
    case "void":
    case "price":
    case "exchange":
      return planSale(db, input, at);
    case "opening":
      return planAccount(db, input);
    case "withdrawal":
      return planWithdrawal(db, input);
    case "cash":
      return planCash(db, input);
  }
}

function revision(input: Correction, plan: Plan) {
  return hashRequest({ input, snapshot: plan.snapshot, rows: plan.rows });
}

async function sourceOf(db: Db, input: Correction): Promise<Source> {
  switch (input.kind) {
    case "void": {
      const line = await db
        .selectFrom("economic_sale_lines")
        .select("id")
        .where("sale_id", "=", input.saleId)
        .orderBy("ordinal")
        .executeTakeFirst();
      if (line) return { sale_line_id: line.id };
      break;
    }
    case "price":
    case "exchange":
      return { sale_line_id: input.lineId };
    case "withdrawal":
      return { withdrawal_id: input.withdrawalId };
    case "cash":
      return { cash_movement_id: input.movementId };
    case "opening": {
      const origin = await db
        .selectFrom("credit_origins")
        .select("opening_entry_id")
        .where("id", "=", input.originId)
        .executeTakeFirst();
      if (origin?.opening_entry_id)
        return { opening_entry_id: origin.opening_entry_id };
      break;
    }
  }
  throw new HttpError(
    404,
    "CORRECTION_SOURCE_NOT_FOUND",
    "No encontramos el registro de origen indicado.",
  );
}

export class CorrectionsService {
  constructor(
    private readonly db: Db,
    private readonly clock = () => new Date(),
  ) {}

  preview(actor: StaffActor, input: Correction): Promise<CorrectionPreview> {
    authorize(actor, input.kind);
    return this.db
      .transaction()
      .setIsolationLevel("repeatable read")
      .setAccessMode("read only")
      .execute(async (tx) => {
        const plan = await prepare(tx, input, this.clock());
        return { revision: revision(input, plan), rows: plan.rows };
      });
  }

  confirm(
    actor: EconomicActor,
    key: string,
    command: ConfirmCorrection,
  ): Promise<CorrectionResult> {
    const { input } = command;
    const scope = `f07:${input.kind}:${actor.id}`;
    const requestHash = hashRequest(command);
    return withCoordinatedTransaction(this.db, async (tx) => {
      const at = this.clock();
      const staff = await revalidateStaff(
        tx,
        actor,
        correctionPermission[input.kind],
        at,
      );
      authorize(staff, input.kind);
      const previous = await tx
        .selectFrom("idempotency_records")
        .select(["request_hash", "response_body"])
        .where("scope", "=", scope)
        .where("idempotency_key", "=", key)
        .where("status", "=", "completed")
        .executeTakeFirst();
      if (previous?.response_body) {
        if (previous.request_hash !== requestHash)
          throw new HttpError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "La referencia de corrección ya se usó con otros datos.",
          );
        return previous.response_body as CorrectionResult;
      }
      const plan = await prepare(tx, input, at);
      if (revision(input, plan) !== command.revision)
        throw new HttpError(
          409,
          "CORRECTION_CHANGED",
          "Los datos cambiaron. Volvé a revisar la corrección.",
        );
      const analyticsBefore = await analyticsCorrectionPosition(tx, input);
      const result = await plan.apply(
        tx,
        { id: actor.id, role: staff.role, display_name: staff.display_name },
        at,
        plan.rows,
      );
      if (analyticsBefore) await queueAnalyticsCorrection(tx, analyticsBefore, result, at);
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
          created_at: at,
          expires_at: "infinity",
        })
        .execute();
      return result;
    });
  }

  async attempt(
    actor: StaffActor,
    kind: Correction["kind"],
    key: string,
  ): Promise<CorrectionResult> {
    authorize(actor, kind);
    const found = await this.db
      .selectFrom("idempotency_records")
      .select("response_body")
      .where("scope", "=", `f07:${kind}:${actor.id}`)
      .where("idempotency_key", "=", key)
      .where("status", "=", "completed")
      .executeTakeFirst();
    if (!found?.response_body)
      throw new HttpError(
        404,
        "CORRECTION_ATTEMPT_NOT_FOUND",
        "Todavía no encontramos una corrección confirmada para esta referencia.",
      );
    return found.response_body as CorrectionResult;
  }

  refer(actor: EconomicActor, key: string, input: Correction) {
    const scope = `f07:review:${actor.id}`;
    const hash = hashRequest(input);
    return withCoordinatedTransaction(this.db, async (tx) => {
      const at = this.clock();
      const staff = await revalidateStaff(
        tx,
        actor,
        correctionPermission[input.kind],
        at,
      );
      authorize(staff, input.kind);
      const previous = await tx
        .selectFrom("idempotency_records")
        .select(["request_hash", "response_body"])
        .where("scope", "=", scope)
        .where("idempotency_key", "=", key)
        .executeTakeFirst();
      if (previous?.response_body) {
        if (previous.request_hash !== hash)
          throw new HttpError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "La referencia de revisión ya se utilizó con otros datos.",
          );
        return previous.response_body as CorrectionResult;
      }
      try {
        await prepare(tx, input, at);
      } catch (error) {
        if (
          !(error instanceof HttpError) ||
          ![
            "CORRECTION_REVIEW_REQUIRED",
            "CASH_FUNDS_UNAVAILABLE",
            "TARIFF_NOT_CONFIGURED",
          ].includes(error.code)
        )
          throw error;
        const source = await sourceOf(tx, input);
        const id = await record(
          tx,
          source,
          input,
          { id: actor.id, role: staff.role, display_name: staff.display_name },
          at,
          { request: input },
          { code: error.code },
          [
            {
              label: "Revisión",
              before: error.message,
              after: "Pendiente de revisión",
              monetary: false,
            },
          ],
          "blocked",
        );
        const result = { id, replacementSaleId: null };
        await tx
          .insertInto("idempotency_records")
          .values({
            id: randomUUID(),
            scope,
            idempotency_key: key,
            request_hash: hash,
            status: "completed",
            response_status: 200,
            response_body: JSON.stringify(result),
            created_at: at,
            expires_at: "infinity",
          })
          .execute();
        return result;
      }
      throw new HttpError(
        409,
        "CORRECTION_CHANGED",
        "La operación ya no está bloqueada. Volvé a revisarla.",
      );
    });
  }

  async history(
    actor: StaffActor,
    kind: Correction["kind"],
    id: string,
    after?: string,
  ): Promise<CorrectionHistory> {
    if (kind === "cash") requireCapability(actor, "cash.read");
    else if (kind === "opening")
      requireCapability(actor, "supplierAccount.statement");
    else authorize(actor, kind);
    let query = this.db
      .selectFrom("economic_corrections as revision")
      .select([
        "revision.id",
        "revision.kind",
        "revision.reason",
        "revision.recorded_at",
        "revision.before_state",
        "revision.after_state",
      ])
      .where("revision.kind", "is not", null);
    if (kind === "void")
      query = query.where(
        "revision.sale_line_id",
        "in",
        this.db
          .selectFrom("economic_sale_lines")
          .select("id")
          .where("sale_id", "=", id),
      );
    else if (kind === "opening")
      query = query.where(
        "revision.opening_entry_id",
        "=",
        this.db
          .selectFrom("credit_origins")
          .select("opening_entry_id")
          .where("id", "=", id),
      );
    else if (kind === "withdrawal")
      query = query.where("revision.withdrawal_id", "=", id);
    else if (kind === "cash")
      query = query.where("revision.cash_movement_id", "=", id);
    else query = query.where("revision.sale_line_id", "=", id);
    if (after) {
      const cursor = await query
        .where("revision.id", "=", after)
        .executeTakeFirst();
      if (!cursor)
        throw new HttpError(
          400,
          "CORRECTION_CURSOR_INVALID",
          "El historial de esta operación cambió. Volvé a abrirlo.",
        );
      query = query.where(({ or, and, eb }) =>
        or([
          eb("revision.recorded_at", "<", cursor.recorded_at),
          and([
            eb("revision.recorded_at", "=", cursor.recorded_at),
            eb("revision.id", "<", cursor.id),
          ]),
        ]),
      );
    }
    const entries = await query
      .orderBy("revision.recorded_at", "desc")
      .orderBy("revision.id", "desc")
      .limit(31)
      .execute();
    return {
      next: entries.length > 30 ? entries[29]!.id : null,
      items: entries.slice(0, 30).map((entry) => {
        const state = entry.after_state as {
          actor: string;
          rows: CorrectionPreview["rows"];
          data?: { saleId?: string };
        };
        const before = entry.before_state as { request?: Correction };
        const request = entry.kind === "blocked" ? before.request : undefined;
        return {
          id: entry.id,
          actor: state.actor,
          rows:
            request?.kind === "opening"
              ? [
                  ...state.rows,
                  {
                    label: "Importe solicitado para revisión",
                    before: "Sin aplicar",
                    after: request.amount,
                    monetary: false,
                  },
                  {
                    label: "Fuente indicada",
                    before: "En la solicitud",
                    after: request.source,
                    monetary: false,
                  },
                ]
              : state.rows,
          kind: entry.kind!,
          reason: entry.reason,
          recordedAt: entry.recorded_at.toISOString(),
          replacementSaleId:
            entry.kind === "exchange" ? (state.data?.saleId ?? null) : null,
        };
      }),
    };
  }
}
