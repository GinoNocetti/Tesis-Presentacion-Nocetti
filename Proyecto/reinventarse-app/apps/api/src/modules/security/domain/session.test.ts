import { describe, expect, it } from "vitest";
import {
  deriveSessionCsrfToken,
  hashOpaqueToken,
  isFirebaseSessionCurrent,
  isRecentAuthentication,
  isSessionTimeValid,
  safeStringEqual,
} from "./session.js";

describe("admin session security primitives", () => {
  it("stores only one-way token hashes and binds CSRF to the session", () => {
    const sessionToken = "synthetic-session-token";
    expect(hashOpaqueToken(sessionToken)).not.toContain(sessionToken);
    expect(
      deriveSessionCsrfToken(
        "a-secure-synthetic-secret-for-tests",
        sessionToken,
      ),
    ).not.toBe(
      deriveSessionCsrfToken(
        "a-secure-synthetic-secret-for-tests",
        "another-session",
      ),
    );
  });

  it("compares CSRF tokens without accepting different lengths", () => {
    expect(safeStringEqual("same", "same")).toBe(true);
    expect(safeStringEqual("same", "sam")).toBe(false);
  });

  it("enforces absolute and idle expiration independently", () => {
    const createdAt = new Date("2026-11-11T12:00:00Z");
    const lastActiveAt = new Date("2026-11-11T12:25:00Z");
    const expiresAt = new Date("2026-11-11T20:00:00Z");
    expect(
      isSessionTimeValid({
        createdAt,
        lastActiveAt,
        expiresAt,
        now: new Date("2026-11-11T12:54:59Z"),
      }),
    ).toBe(true);
    expect(
      isSessionTimeValid({
        createdAt,
        lastActiveAt,
        expiresAt,
        now: new Date("2026-11-11T12:55:00Z"),
      }),
    ).toBe(false);
    expect(
      isSessionTimeValid({
        createdAt,
        lastActiveAt: new Date("2026-11-11T19:59:59Z"),
        expiresAt,
        now: expiresAt,
      }),
    ).toBe(false);
  });

  it("requires recent authentication for access changes and honors Firebase revocation", () => {
    const now = new Date("2026-11-11T12:00:00Z");
    expect(isRecentAuthentication(new Date("2026-11-11T11:56:00Z"), now)).toBe(
      true,
    );
    expect(isRecentAuthentication(new Date("2026-11-11T11:54:59Z"), now)).toBe(
      false,
    );
    expect(
      isFirebaseSessionCurrent(
        new Date("2026-11-11T11:59:00Z"),
        new Date("2026-11-11T11:58:00Z"),
      ),
    ).toBe(true);
    expect(
      isFirebaseSessionCurrent(
        new Date("2026-11-11T11:57:00Z"),
        new Date("2026-11-11T11:58:00Z"),
      ),
    ).toBe(false);
  });
});
