import { Type, type Static } from "@sinclair/typebox";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  ConfirmCorrectionSchema,
  CorrectionHistorySchema,
  CorrectionSchema,
  CorrectionPreviewSchema,
  CorrectionResultSchema,
  type ConfirmCorrection,
  type Correction,
} from "@reinventarse/contracts";
import { HttpError } from "../../../http/errors.js";
import {
  requireCsrf,
  requireIdempotencyKey,
} from "../../../http/request-integrity.js";
import {
  CorrectionsService,
  correctionPermission,
} from "../application/corrections.js";
import type { Db } from "../application/correction-plan.js";

const path = "/api/v1/corrections";
const attempt = Type.Object({
  kind: Type.Union(
    Object.keys(correctionPermission).map((kind) =>
      Type.Literal(kind as Correction["kind"]),
    ),
  ),
});
const history = Type.Object({
  ...attempt.properties,
  id: Type.String({ format: "uuid" }),
  after: Type.Optional(Type.String({ format: "uuid" })),
});

function session(request: FastifyRequest) {
  if (!request.adminSession)
    throw new HttpError(
      401,
      "AUTHENTICATION_REQUIRED",
      "Se requiere una sesión autorizada.",
    );
  return request.adminSession;
}

export function registerCorrectionRoutes(
  app: FastifyInstance,
  db: Db,
  origin: string,
  clock?: () => Date,
) {
  const service = new CorrectionsService(db, clock);
  app.post<{ Body: Correction }>(
    `${path}/preview`,
    {
      schema: {
        body: CorrectionSchema,
        response: { 200: CorrectionPreviewSchema },
      },
    },
    (request) => {
      const actor = session(request).actor;
      requireCsrf(request, origin);
      return service.preview(actor, request.body);
    },
  );
  app.post<{ Body: ConfirmCorrection }>(
    path,
    {
      schema: {
        body: ConfirmCorrectionSchema,
        response: { 200: CorrectionResultSchema },
      },
    },
    (request) => {
      const { actor } = session(request);
      requireCsrf(request, origin);
      return service.confirm(
        actor,
        requireIdempotencyKey(request),
        request.body,
      );
    },
  );
  app.get<{ Querystring: Static<typeof attempt> }>(
    `${path}/attempt`,
    {
      schema: {
        querystring: attempt,
        response: { 200: CorrectionResultSchema },
      },
    },
    (request) =>
      service.attempt(
        session(request).actor,
        request.query.kind,
        requireIdempotencyKey(request),
      ),
  );
  app.get<{ Querystring: Static<typeof history> }>(
    `${path}/history`,
    {
      schema: {
        querystring: history,
        response: { 200: CorrectionHistorySchema },
      },
    },
    (request) =>
      service.history(
        session(request).actor,
        request.query.kind,
        request.query.id,
        request.query.after,
      ),
  );
  app.post<{ Body: Correction }>(
    `${path}/review`,
    {
      schema: {
        body: CorrectionSchema,
      },
    },
    (request) => {
      session(request);
      requireCsrf(request, origin);
      throw new HttpError(
        409,
        "CORRECTION_REVIEW_DISABLED",
        "La corrección permanece bloqueada.",
      );
    },
  );
}
