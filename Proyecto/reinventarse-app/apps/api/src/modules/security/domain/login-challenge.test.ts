import { describe, expect, it } from "vitest";
import { LoginChallengeStore } from "./login-challenge.js";

describe("single-use login challenges", () => {
  it("binds CSRF to the challenge and consumes it once", () => {
    const store = new LoginChallengeStore(
      "synthetic-csrf-secret-value-32-chars",
      300_000,
    );
    const issued = store.issue(new Date("2026-11-11T12:00:00Z"));

    expect(issued.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(issued.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(
      store.consume(
        issued.nonce,
        issued.csrfToken,
        new Date("2026-11-11T12:01:00Z"),
      ),
    ).toBe(true);
    expect(
      store.consume(
        issued.nonce,
        issued.csrfToken,
        new Date("2026-11-11T12:01:00Z"),
      ),
    ).toBe(false);
  });

  it("rejects a mismatched or expired challenge and does not allow replay", () => {
    const store = new LoginChallengeStore(
      "synthetic-csrf-secret-value-32-chars",
      300_000,
    );
    const mismatched = store.issue(new Date("2026-11-11T12:00:00Z"));
    expect(
      store.consume(
        mismatched.nonce,
        "wrong",
        new Date("2026-11-11T12:01:00Z"),
      ),
    ).toBe(false);
    expect(
      store.consume(
        mismatched.nonce,
        mismatched.csrfToken,
        new Date("2026-11-11T12:01:00Z"),
      ),
    ).toBe(false);

    const expired = store.issue(new Date("2026-11-11T12:00:00Z"));
    expect(
      store.consume(
        expired.nonce,
        expired.csrfToken,
        new Date("2026-11-11T12:05:00Z"),
      ),
    ).toBe(false);
  });
});
