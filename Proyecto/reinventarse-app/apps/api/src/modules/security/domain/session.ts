import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export const ADMIN_ABSOLUTE_SESSION_MS = 8 * 60 * 60 * 1_000;
export const ADMIN_IDLE_SESSION_MS = 30 * 60 * 1_000;
export const FIREBASE_STATUS_CACHE_MS = 5 * 60 * 1_000;
export const RECENT_AUTHENTICATION_MS = 5 * 60 * 1_000;
export const LOGIN_CHALLENGE_TTL_MS = 5 * 60 * 1_000;

export function createOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function deriveSessionCsrfToken(
  secret: string,
  sessionToken: string,
): string {
  return createHmac("sha256", secret)
    .update("reinventarse-session-csrf-v1:", "utf8")
    .update(sessionToken, "utf8")
    .digest("base64url");
}

export function deriveLoginCsrfToken(
  secret: string,
  challenge: string,
): string {
  return createHmac("sha256", secret)
    .update("reinventarse-login-csrf-v1:", "utf8")
    .update(challenge, "utf8")
    .digest("base64url");
}

export function safeStringEqual(expected: string, provided: string): boolean {
  const expectedBytes = Buffer.from(expected, "utf8");
  const providedBytes = Buffer.from(provided, "utf8");
  return (
    expectedBytes.length === providedBytes.length &&
    timingSafeEqual(expectedBytes, providedBytes)
  );
}

export function isRecentAuthentication(authTime: Date, now: Date): boolean {
  const age = now.getTime() - authTime.getTime();
  return age >= 0 && age <= RECENT_AUTHENTICATION_MS;
}

export function isSessionTimeValid(input: {
  readonly createdAt: Date;
  readonly lastActiveAt: Date;
  readonly expiresAt: Date;
  readonly now: Date;
}): boolean {
  return (
    input.now.getTime() < input.expiresAt.getTime() &&
    input.now.getTime() - input.createdAt.getTime() <
      ADMIN_ABSOLUTE_SESSION_MS &&
    input.now.getTime() - input.lastActiveAt.getTime() < ADMIN_IDLE_SESSION_MS
  );
}

export function isFirebaseSessionCurrent(
  authTime: Date,
  tokensValidAfterTime: Date | null,
): boolean {
  return (
    tokensValidAfterTime === null ||
    authTime.getTime() > tokensValidAfterTime.getTime()
  );
}
