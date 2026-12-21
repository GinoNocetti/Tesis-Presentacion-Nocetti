import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import {
  ChangeEconomicConditionsSchema,
  EconomicConditionsSchema,
  OpeningAmountsSchema,
  OpeningFundSchema,
  OpeningFundStatusSchema,
  type ChangeEconomicConditions,
  type OpeningAmounts,
} from "@reinventarse/contracts";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";
import {
  requireCsrf,
  requireIdempotencyKey,
} from "../../../http/request-integrity.js";
import { EconomicService } from "../application/economic-service.js";

export interface EconomicHttpDependencies {
  database: Kysely<DatabaseSchema>;
  appOrigin: string;
}

function staff(request: FastifyRequest) {
  const actor = request.adminSession?.actor;
  if (!actor)
    throw new HttpError(
      401,
      "AUTHENTICATION_REQUIRED",
      "Se requiere una sesión autorizada.",
    );
  return actor;
}

export function registerEconomicRoutes(
  app: FastifyInstance,
  dependencies: EconomicHttpDependencies,
) {
  const service = new EconomicService(dependencies.database);
  const conditions = "/api/v1/economics/conditions";
  const fund = "/api/v1/economics/opening-fund";

  app.get(
    conditions,
    { schema: { response: { 200: EconomicConditionsSchema } } },
    async (request) => service.getConditions(staff(request)),
  );
  app.post<{ Body: ChangeEconomicConditions }>(
    conditions,
    {
      schema: {
        body: ChangeEconomicConditionsSchema,
        response: { 200: EconomicConditionsSchema },
      },
    },
    async (request) => {
      requireCsrf(request, dependencies.appOrigin);
      return service.changeConditions(
        staff(request),
        requireIdempotencyKey(request),
        request.body,
      );
    },
  );
  app.get(
    `${conditions}/attempt`,
    { schema: { response: { 200: EconomicConditionsSchema } } },
    async (request) =>
      service.getAttempt(
        staff(request),
        "conditions",
        requireIdempotencyKey(request),
      ),
  );

  app.get(
    fund,
    { schema: { response: { 200: OpeningFundStatusSchema } } },
    async (request) => service.getOpeningFund(staff(request)),
  );
  app.post<{ Body: OpeningAmounts }>(
    fund,
    {
      schema: {
        body: OpeningAmountsSchema,
        response: { 200: OpeningFundSchema },
      },
    },
    async (request) => {
      requireCsrf(request, dependencies.appOrigin);
      return service.recordOpeningFund(
        staff(request),
        requireIdempotencyKey(request),
        request.body,
      );
    },
  );
  app.get(
    `${fund}/attempt`,
    { schema: { response: { 200: OpeningFundSchema } } },
    async (request) =>
      service.getAttempt(
        staff(request),
        "opening-fund",
        requireIdempotencyKey(request),
      ),
  );
}
