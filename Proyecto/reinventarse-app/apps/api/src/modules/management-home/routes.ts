import {
  ErrorResponseSchema,
  ManagementHomeSchema,
} from "@reinventarse/contracts";
import type { FastifyInstance } from "fastify";
import { HttpError } from "../../http/errors.js";
import type { ReportDatabase } from "../f08/report-snapshot.js";
import { readManagementHome } from "./overview.js";

export function registerManagementHome(
  app: FastifyInstance,
  database: ReportDatabase,
  clock?: () => Date,
) {
  app.get(
    "/api/v1/management/home",
    {
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
      schema: {
        tags: ["Gestión"],
        description:
          "Indicadores e historial reciente del Inicio de Gestión, exclusivo de Socias.",
        response: {
          200: ManagementHomeSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
        },
      },
    },
    async (request) => {
      if (!request.adminSession)
        throw new HttpError(
          401,
          "AUTHENTICATION_REQUIRED",
          "Iniciá sesión para continuar.",
        );
      if (request.adminSession.actor.role !== "socia")
        throw new HttpError(
          403,
          "MANAGEMENT_HOME_ROLE_REQUIRED",
          "El Inicio de Gestión está reservado a Socias.",
        );
      return readManagementHome(database, clock);
    },
  );
}
