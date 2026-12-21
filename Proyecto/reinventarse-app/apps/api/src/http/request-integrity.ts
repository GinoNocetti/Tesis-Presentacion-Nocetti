import type { FastifyRequest } from "fastify";
import { safeStringEqual } from "../modules/security/domain/session.js";
import { HttpError } from "./errors.js";

export function requireCsrf(
  request: FastifyRequest,
  expectedOrigin: string,
): void {
  const provided = request.headers["x-csrf-token"];
  const expected = request.adminSession?.csrfToken;
  if (
    request.headers.origin !== expectedOrigin ||
    typeof provided !== "string" ||
    !expected ||
    provided.length !== 43 ||
    !safeStringEqual(provided, expected)
  ) {
    throw new HttpError(
      403,
      "CSRF_VALIDATION_FAILED",
      "No pudimos validar esta solicitud. Actualizá la página e intentá nuevamente.",
    );
  }
}

export function requireIdempotencyKey(request: FastifyRequest): string {
  const value = request.headers["idempotency-key"];
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{16,128}$/.test(value)) {
    throw new HttpError(
      400,
      "IDEMPOTENCY_KEY_REQUIRED",
      "La solicitud necesita una clave de repetición válida.",
    );
  }
  return value;
}
