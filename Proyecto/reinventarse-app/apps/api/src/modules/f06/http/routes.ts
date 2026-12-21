import { Type, type Static } from "@sinclair/typebox";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import {
  CashOperationResultSchema,
  CashPartnersSchema,
  DirectCashSchema,
  PrepareWithdrawalSchema,
  ResolveWithdrawalSchema,
  WithdrawalSchema,
  WithdrawalListSchema,
  type DirectCash,
  type PrepareWithdrawal,
  type ResolveWithdrawal,
} from "@reinventarse/contracts";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";
import {
  requireCsrf,
  requireIdempotencyKey,
} from "../../../http/request-integrity.js";
import { requireCapability } from "../../f04/application/economic-service.js";
import { hasCapability } from "../../security/domain/capabilities.js";
import { CashOperations, directPermission } from "../application/operations.js";

const id = Type.Object({ id: Type.String({ format: "uuid" }) });
const withdrawalSearch = Type.Object(
  { q: Type.Optional(Type.String({ maxLength: 36 })) },
  { additionalProperties: false },
);
type Id = Static<typeof id>;
const account = "/api/v1/supplier-accounts/:id/withdrawals";
const intent = "/api/v1/withdrawals/:id";
const direct = "/api/v1/cash/operations";
const payout = "supplierPayout.manage";

function actor(request: FastifyRequest) {
  if (!request.adminSession?.actor)
    throw new HttpError(
      401,
      "AUTHENTICATION_REQUIRED",
      "Se requiere una sesión autorizada.",
    );
  return request.adminSession.actor;
}

export interface CashHttpDependencies {
  database: Kysely<DatabaseSchema>;
  appOrigin: string;
  clock?: () => Date;
}

export function registerCashRoutes(
  app: FastifyInstance,
  { database, appOrigin, clock }: CashHttpDependencies,
) {
  const service = new CashOperations(database, clock);
  app.post<{ Params: Id; Body: PrepareWithdrawal }>(
    account,
    {
      schema: {
        params: id,
        body: PrepareWithdrawalSchema,
        response: { 200: WithdrawalSchema },
      },
    },
    (request) => {
      const staff = actor(request);
      requireCapability(staff, payout);
      requireCsrf(request, appOrigin);
      return service.prepare(
        staff,
        request.params.id,
        requireIdempotencyKey(request),
        request.body,
      );
    },
  );
  app.get<{ Params: Id }>(
    `${account}/active`,
    {
      schema: {
        params: id,
        response: {
          200: Type.Object({
            intent: Type.Union([WithdrawalSchema, Type.Null()]),
          }),
        },
      },
    },
    (request) => {
      requireCapability(actor(request), payout);
      return service.active(request.params.id);
    },
  );
  app.get<{ Params: Id; Querystring: Static<typeof withdrawalSearch> }>(
    account,
    {
      schema: {
        params: id,
        querystring: withdrawalSearch,
        response: { 200: WithdrawalListSchema },
      },
    },
    (request) => {
      requireCapability(actor(request), payout);
      return service.history(
        request.params.id,
        request.query.q?.trim().toLowerCase(),
      );
    },
  );
  app.get<{ Params: Id }>(
    intent,
    {
      schema: { params: id, response: { 200: WithdrawalSchema } },
    },
    async (request) => {
      const staff = actor(request);
      if (hasCapability(staff.role, staff.capabilities, payout))
        return service.read(request.params.id, true);
      requireCapability(staff, "cash.read");
      const result = await service.read(request.params.id);
      if (result.status !== "confirmed")
        throw new HttpError(
          404,
          "WITHDRAWAL_NOT_FOUND",
          "No encontramos un retiro confirmado.",
        );
      return result;
    },
  );
  app.post<{ Params: Id; Body: ResolveWithdrawal }>(
    `${intent}/resolution`,
    {
      schema: {
        params: id,
        body: ResolveWithdrawalSchema,
        response: { 200: WithdrawalSchema },
      },
    },
    (request) => {
      const staff = actor(request);
      requireCapability(staff, payout);
      requireCsrf(request, appOrigin);
      return service.resolve(
        staff,
        request.params.id,
        requireIdempotencyKey(request),
        request.body,
      );
    },
  );
  app.post<{ Body: DirectCash }>(
    direct,
    {
      schema: {
        body: DirectCashSchema,
        response: { 200: CashOperationResultSchema },
      },
    },
    (request) => {
      const staff = actor(request);
      requireCapability(staff, directPermission[request.body.kind]);
      requireCsrf(request, appOrigin);
      return service.registerDirect(
        staff,
        requireIdempotencyKey(request),
        request.body,
      );
    },
  );
  app.get(
    `${direct}/attempt`,
    {
      schema: { response: { 200: CashOperationResultSchema } },
    },
    async (request) => {
      const staff = actor(request);
      const result = await service.directAttempt(
        staff,
        requireIdempotencyKey(request),
      );
      requireCapability(staff, directPermission[result.operation.kind]);
      return result;
    },
  );
  app.get(
    `${direct}/partners`,
    {
      schema: { response: { 200: CashPartnersSchema } },
    },
    (request) => {
      const staff = actor(request);
      if (
        !hasCapability(
          staff.role,
          staff.capabilities,
          "cash.contribution.manage",
        )
      )
        requireCapability(staff, "cash.partnerPayout.manage");
      return service.partners();
    },
  );
}
