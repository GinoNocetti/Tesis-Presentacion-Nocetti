import { describe, expect, it } from "vitest";
import {
  InvalidConfigurationError,
  loadF10Analytics,
  parseConfig,
} from "./config.js";

const credentials = {
  F08_GA_MEASUREMENT_ID: "G-SYNTHETIC123",
  F08_GA_MP_SECRET: "synthetic-private-secret",
};
const production = parseConfig({
  NODE_ENV: "production",
  APP_ORIGIN: "https://shop.example.invalid",
  DATABASE_URL: "postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic",
  DATABASE_SSL_MODE: "require",
  SESSION_CSRF_SECRET: "synthetic-session-secret-".repeat(3),
  FIREBASE_WEB_API_KEY: "synthetic-public-key",
  FIREBASE_WEB_APP_ID: "1:123456789:web:0123456789abcdef",
});
const local = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic",
});

describe("catalog analytics deployment configuration", () => {
  it("does not send events until navigation is explicitly enabled", () => {
    expect(loadF10Analytics(production, credentials)).toBeUndefined();
    expect(
      loadF10Analytics(production, {
        ...credentials,
        F10_GA_NAVIGATION_ENABLED: "false",
      }),
    ).toBeUndefined();
  });

  it("enables the deployed catalog using server-only credentials", () => {
    expect(
      loadF10Analytics(production, {
        ...credentials,
        F10_GA_NAVIGATION_ENABLED: "true",
      }),
    ).toEqual({
      measurementId: credentials.F08_GA_MEASUREMENT_ID,
      secret: credentials.F08_GA_MP_SECRET,
    });
  });

  it("keeps the test switch restricted to local, non-production profiles", () => {
    const env = { ...credentials, F10_GA_TEST_NAVIGATION: "true" };
    expect(loadF10Analytics(local, env)).toBeDefined();
    expect(() => loadF10Analytics(production, env)).toThrow(
      "F10_GA_TEST_NAVIGATION",
    );
    expect(() =>
      loadF10Analytics({ ...local, appOrigin: production.appOrigin }, env),
    ).toThrow("F10_GA_TEST_NAVIGATION");
  });

  it("rejects isolated F09 profiles and mixed activation modes", () => {
    const env = { ...credentials, F10_GA_NAVIGATION_ENABLED: "true" };
    expect(() =>
      loadF10Analytics({ ...local, f09ExternalTest: true }, env),
    ).toThrow(InvalidConfigurationError);
    expect(() =>
      loadF10Analytics(local, { ...env, F10_GA_TEST_NAVIGATION: "true" }),
    ).toThrow(InvalidConfigurationError);
  });

  it.each(["1", "TRUE", "enabled"])(
    "rejects a misspelled activation switch: %s",
    (value) => {
      expect(() =>
        loadF10Analytics(production, {
          ...credentials,
          F10_GA_NAVIGATION_ENABLED: value,
        }),
      ).toThrow("F10_GA_NAVIGATION_ENABLED");
    },
  );

  it.each([
    { F08_GA_MEASUREMENT_ID: "" },
    { F08_GA_MEASUREMENT_ID: "invalid" },
    { F08_GA_MP_SECRET: "" },
    { F08_GA_MP_SECRET: "secret with invalid spaces" },
  ])(
    "rejects incomplete credentials without exposing values: %j",
    (override) => {
      try {
        loadF10Analytics(production, {
          ...credentials,
          ...override,
          F10_GA_NAVIGATION_ENABLED: "true",
        });
        throw new Error("Expected invalid configuration");
      } catch (error) {
        expect(error).toBeInstanceOf(InvalidConfigurationError);
        expect((error as Error).message).not.toContain(
          credentials.F08_GA_MP_SECRET,
        );
        expect((error as Error).message).not.toContain(
          "secret with invalid spaces",
        );
      }
    },
  );
});
