import { describe, expect, it } from "vitest";
import {
  requireLocalIntegrationDatabaseUrl,
  UnsafeIntegrationDatabaseUrlError,
} from "./integration-url.js";

describe("integration database safety gate", () => {
  it("accepts only the explicitly named local F01 test database", () => {
    expect(
      requireLocalIntegrationDatabaseUrl(
        "postgresql://reinventarse:synthetic@127.0.0.1:54329/reinventarse_f01_test",
      ),
    ).toContain("reinventarse_f01_test");
  });

  it.each([
    undefined,
    "postgresql://reinventarse:synthetic@db.example.invalid/reinventarse_f01_test",
    "postgresql://reinventarse:synthetic@127.0.0.1:54329/postgres",
    "https://reinventarse:synthetic@127.0.0.1/reinventarse_f01_test",
    "postgresql://other-user:synthetic@127.0.0.1:54329/reinventarse_f01_test",
  ])(
    "rejects any integration URL outside the local isolated allowlist",
    (value) => {
      expect(() => requireLocalIntegrationDatabaseUrl(value)).toThrow(
        UnsafeIntegrationDatabaseUrlError,
      );
    },
  );
});
