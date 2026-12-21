import type { LoggerOptions } from "pino";

export const REDACTED_LOG_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers.set-cookie",
  "req.headers.apikey",
  'req.headers["idempotency-key"]',
  "req.body.password",
  "req.body.token",
  "req.body.dni",
  "req.body.apiKey",
  "req.body.secret",
  "*.accessToken",
  "*.refreshToken",
  "*.idToken",
  "*.privateKey",
  "*.supabaseStorageSecretKey",
  "*.secretKey",
  "*.hashConfig",
  "*.password",
] as const;

export function createLoggerOptions(
  level: NonNullable<LoggerOptions["level"]>,
): LoggerOptions {
  return {
    level,
    redact: {
      paths: [...REDACTED_LOG_PATHS],
      censor: "[REDACTED]",
    },
  };
}
