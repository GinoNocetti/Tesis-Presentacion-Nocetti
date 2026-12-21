import { describe, expect, it } from "vitest";
import {
  InvalidConfigurationError,
  loadF09Gmail,
  loadF09GmailAuthorization,
  parseConfig,
} from "./config.js";

const validEnvironment = {
  DATABASE_URL:
    "postgresql://reinventarse:synthetic@127.0.0.1:54329/reinventarse_f01",
};
const syntheticSupabaseProjectRef = "abcdefghijklmnopqrst";

const externalF09 = {
  F09_EXTERNAL_TEST: "true",
  PORT: "43229",
  APP_ORIGIN: "http://localhost:43229",
  FIREBASE_PROJECT_ID: "reinventarse-f09-ensayo",
  FIREBASE_WEB_API_KEY: "synthetic-web-key",
  FIREBASE_WEB_APP_ID: "1:999:web:abc",
  DATABASE_URL: "postgresql://f02_app:synthetic@127.0.0.1:55940/reinventarse_f09_external",
};

describe("F09 external environment", () => {
  it("allows the isolated profile before Gmail is configured", () => {
    expect(parseConfig(externalF09).f09ExternalTest).toBe(true);
    expect(loadF09Gmail(parseConfig(externalF09), {})).toBeUndefined();
    expect(() => parseConfig({ ...externalF09, F09_EXTERNAL_TEST: "false", FIREBASE_PROJECT_ID: "reinventarse---demo" })).toThrow("F09_EXTERNAL_TEST");
  });

  it("allows the separate recovery database only with the isolated profile", () => {
    const DATABASE_URL = externalF09.DATABASE_URL + "_recovery";
    expect(parseConfig({ ...externalF09, DATABASE_URL, APP_ORIGIN: "http://localhost:43231", PORT: "43231" }).f09ExternalTest).toBe(true);
    expect(() => parseConfig({ ...externalF09, DATABASE_URL })).toThrow("DATABASE_URL");
    expect(() => parseConfig({ ...validEnvironment, DATABASE_URL })).toThrow("F09_EXTERNAL_TEST");
  });

  it("restricts the real Google review to its own local database", () => {
    const google = {
      ...externalF09,
      PORT: "43263",
      APP_ORIGIN: "http://localhost:43263",
      DATABASE_URL: "postgresql://f02_app:synthetic@127.0.0.1:55946/reinventarse_f09_google_review",
    };
    expect(parseConfig(google).f09ExternalTest).toBe(true);
    expect(() => parseConfig({ ...google, DATABASE_URL: externalF09.DATABASE_URL })).toThrow("DATABASE_URL");
    expect(() => parseConfig({ ...google, NODE_ENV: "production" })).toThrow(InvalidConfigurationError);
  });

  it("allows the full F09 review only on its dedicated local database and origin", () => {
    const profile = {
      ...externalF09,
      PORT: "43265",
      APP_ORIGIN: "http://localhost:43265",
      DATABASE_URL:
        "postgresql://f02_app:synthetic@127.0.0.1:55947/reinventarse_f09_full_review",
    };
    expect(parseConfig(profile).f09ExternalTest).toBe(true);
    expect(() =>
      parseConfig({ ...profile, DATABASE_URL: externalF09.DATABASE_URL }),
    ).toThrow("DATABASE_URL");
    expect(() => parseConfig({ ...profile, NODE_ENV: "production" })).toThrow(
      InvalidConfigurationError,
    );
  });

  it.each([
    { FIREBASE_PROJECT_ID: "reinventarse---demo" },
    { NODE_ENV: "production" },
    { HOST: "0.0.0.0" },
    { DATABASE_URL: validEnvironment.DATABASE_URL },
    { FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099" },
    { F08_GA_PROPERTY_ID: "123456" },
  ])("rejects profiles that leave the test boundary %j", (override) => {
    expect(() => parseConfig({ ...externalF09, ...override })).toThrow(InvalidConfigurationError);
  });

  it("requires a separate sender and exactly two authorized recipients", () => {
    const mail = {
      F09_GMAIL_CREDENTIALS_FILE: "credentials-synthetic.json",
      F09_GMAIL_SENDER: "sender@gmail.com",
      F09_GMAIL_RECIPIENTS: "A@example.invalid, b@example.invalid",
    };
    const config = parseConfig(externalF09);
    expect(loadF09Gmail(config, mail)?.recipients).toEqual(["a@example.invalid", "b@example.invalid"]);
    expect(() => loadF09Gmail(config, { ...mail, F09_GMAIL_RECIPIENTS: "sender@gmail.com,b@example.invalid" })).toThrow(InvalidConfigurationError);
    expect(() => loadF09Gmail(config, { ...mail, F09_GMAIL_RECIPIENTS: "a@example.invalid,a@example.invalid" })).toThrow(InvalidConfigurationError);
    expect(() => loadF09Gmail(parseConfig(validEnvironment), mail)).toThrow(InvalidConfigurationError);
  });

  it("lets the sender consent before recipients are configured while keeping delivery blocked", () => {
    const config = parseConfig(externalF09);
    const mail = {
      F09_GMAIL_CREDENTIALS_FILE: "credentials-synthetic.json",
      F09_GMAIL_SENDER: "sender@gmail.com",
    };
    const incomplete = { ...mail, F09_GMAIL_RECIPIENTS: "<correo A>,<correo B>" };
    expect(loadF09GmailAuthorization(config, incomplete)).toEqual({
      credentialsFile: "credentials-synthetic.json",
      sender: "sender@gmail.com",
    });
    expect(() => loadF09Gmail(config, incomplete)).toThrow("F09_GMAIL_RECIPIENTS");
    expect(() => loadF09GmailAuthorization(parseConfig(validEnvironment), mail)).toThrow("F09_EXTERNAL_TEST");
  });
});

describe("loadConfig", () => {
  it("enables institutional Portal mail in production using the destination chosen in Gestión", () => {
    const production = parseConfig({
      ...validEnvironment,
      NODE_ENV: "production",
      APP_ORIGIN: "https://reinventarse.example.invalid",
      DATABASE_SSL_MODE: "require",
      SESSION_CSRF_SECRET: "a".repeat(48),
      FIREBASE_WEB_API_KEY: "synthetic-public-key",
      FIREBASE_WEB_APP_ID: "1:123456789:web:0123456789abcdef",
    });
    const mail = {
      F09_GMAIL_CREDENTIALS_FILE: "institutional-synthetic.json",
      F09_GMAIL_SENDER: "INSTITUTIONAL@gmail.com",
    };
    expect(loadF09Gmail(production, mail)).toEqual({
      credentialsFile: mail.F09_GMAIL_CREDENTIALS_FILE,
      sender: "institutional@gmail.com",
      recipients: null,
    });
    expect(() => loadF09Gmail(production, {
      ...mail,
      F09_GMAIL_RECIPIENTS: "socia@example.invalid",
    })).toThrow("F09_GMAIL_RECIPIENTS");
    expect(() => loadF09Gmail(production, {
      F09_GMAIL_CREDENTIALS_FILE: mail.F09_GMAIL_CREDENTIALS_FILE,
    })).toThrow("F09_GMAIL_SENDER");
  });

  it("returns validated, immutable defaults without echoing secrets", () => {
    const config = parseConfig(validEnvironment);
    expect(config.port).toBe(3000);
    expect(config.databasePoolMax).toBe(5);
    expect(config.firebaseProjectId).toBe("reinventarse---demo");
    expect(config.f03MediaStorageMode).toBe("disabled");
    expect(config.appOrigin).toBe("http://localhost:5173");
    expect(Object.isFrozen(config)).toBe(true);
  });

  it.each([
    [{ DATABASE_URL: "" }, "databaseUrl"],
    [{ ...validEnvironment, PORT: "3e3" }, "PORT"],
    [{ ...validEnvironment, PORT: "70000" }, "port"],
    [{ ...validEnvironment, DATABASE_POOL_MAX: "0" }, "databasePoolMax"],
    [
      { ...validEnvironment, DATABASE_SSL_MODE: "allow-all" },
      "databaseSslMode",
    ],
    [{ ...validEnvironment, LOG_LEVEL: "verbose" }, "logLevel"],
    [
      { ...validEnvironment, FIREBASE_PROJECT_ID: "reinventarse-pruebas" },
      "firebaseProjectId",
    ],
    [
      { ...validEnvironment, APP_ORIGIN: "https://example.invalid/path" },
      "APP_ORIGIN",
    ],
    [{ ...validEnvironment, APP_ORIGIN: "null" }, "APP_ORIGIN"],
  ])(
    "rejects invalid configuration fields %#",
    (environment, expectedField) => {
      try {
        parseConfig(environment);
        throw new Error("Expected invalid configuration to be rejected");
      } catch (error) {
        expect(error).toBeInstanceOf(InvalidConfigurationError);
        expect((error as InvalidConfigurationError).invalidFields).toContain(
          expectedField,
        );
        expect(error).not.toHaveProperty("databaseUrl");
      }
    },
  );

  it("rejects non-PostgreSQL URLs without including the value in the error", () => {
    const badUrl = "https://synthetic-user:synthetic-password@example.invalid";
    expect(() =>
      parseConfig({ ...validEnvironment, DATABASE_URL: badUrl }),
    ).toThrow("DATABASE_URL");
    try {
      parseConfig({ ...validEnvironment, DATABASE_URL: badUrl });
    } catch (error) {
      expect((error as Error).message).not.toContain("synthetic-password");
    }
  });

  it("requires HTTPS, PostgreSQL TLS and a non-development CSRF secret in production", () => {
    expect(() =>
      parseConfig({ ...validEnvironment, NODE_ENV: "production" }),
    ).toThrow("APP_ORIGIN");

    expect(() =>
      parseConfig({
        ...validEnvironment,
        NODE_ENV: "production",
        APP_ORIGIN: "https://demo.example.invalid",
        DATABASE_SSL_MODE: "require",
        SESSION_CSRF_SECRET:
          "local-only-change-this-random-development-secret-before-sharing",
      }),
    ).toThrow("SESSION_CSRF_SECRET");

    expect(() =>
      parseConfig({
        ...validEnvironment,
        NODE_ENV: "production",
        APP_ORIGIN: "https://demo.example.invalid",
        DATABASE_SSL_MODE: "require",
        SESSION_CSRF_SECRET: "a".repeat(48),
        FIREBASE_WEB_API_KEY: "synthetic-public-key",
        FIREBASE_WEB_APP_ID: "1:123456789:web:0123456789abcdef",
      }),
    ).not.toThrow();
  });

  it("restricts memory-backed F03 media to development and requires provider configuration", () => {
    expect(
      parseConfig({
        ...validEnvironment,
        F03_MEDIA_STORAGE_MODE: "development-memory",
      }).f03MediaStorageMode,
    ).toBe("development-memory");

    expect(() =>
      parseConfig({
        ...validEnvironment,
        NODE_ENV: "test",
        F03_MEDIA_STORAGE_MODE: "development-memory",
      }),
    ).toThrow("F03_MEDIA_STORAGE_MODE");

    expect(() =>
      parseConfig({
        ...validEnvironment,
        DATABASE_URL:
          "postgresql://reinventarse:synthetic@db.example.invalid:5432/remote",
        F03_MEDIA_STORAGE_MODE: "development-memory",
      }),
    ).toThrow("F03_MEDIA_STORAGE_MODE");

    expect(() =>
      parseConfig({ ...validEnvironment, F03_MEDIA_STORAGE_MODE: "gcs" }),
    ).toThrow("F03_MEDIA_STORAGE_MODE");

    expect(() =>
      parseConfig({
        ...validEnvironment,
        F03_MEDIA_STORAGE_MODE: "development-memory",
        F03_SUPABASE_PROJECT_REF: syntheticSupabaseProjectRef,
      }),
    ).toThrow("F03_MEDIA_STORAGE_MODE");

    expect(() =>
      parseConfig({
        ...validEnvironment,
        F03_MEDIA_STORAGE_MODE: "development-memory",
        SUPABASE_URL: "https://f03-synthetic.supabase.co",
      }),
    ).toThrow("F03_MEDIA_STORAGE_MODE");
  });

  it("accepts a private Supabase bucket with a new server-side secret key", () => {
    const config = parseConfig({
      ...validEnvironment,
      F03_MEDIA_STORAGE_MODE: "supabase",
      F03_SUPABASE_PROJECT_REF: syntheticSupabaseProjectRef,
      SUPABASE_URL: `https://${syntheticSupabaseProjectRef}.supabase.co`,
      SUPABASE_STORAGE_SECRET_KEY: "sb_secret_synthetic_only",
      SUPABASE_STORAGE_BUCKET: "reinventarse-f03-private",
    });

    expect(config.f03SupabaseProjectRef).toBe(syntheticSupabaseProjectRef);
    expect(config.supabaseUrl).toBe(
      `https://${syntheticSupabaseProjectRef}.supabase.co`,
    );
    expect(config.supabaseStorageBucket).toBe("reinventarse-f03-private");
    expect(config.supabaseStorageSecretKey).toBe("sb_secret_synthetic_only");
  });

  it("rejects a Supabase URL or bucket that is not isolated for F03", () => {
    const base = {
      ...validEnvironment,
      F03_MEDIA_STORAGE_MODE: "supabase",
      F03_SUPABASE_PROJECT_REF: syntheticSupabaseProjectRef,
      SUPABASE_URL: `https://${syntheticSupabaseProjectRef}.supabase.co`,
      SUPABASE_STORAGE_SECRET_KEY: "sb_secret_synthetic_only",
      SUPABASE_STORAGE_BUCKET: "reinventarse-f03-private",
    };

    expect(() =>
      parseConfig({
        ...base,
        SUPABASE_URL: "https://otherprojectref12345.supabase.co",
      }),
    ).toThrow("SUPABASE_URL");
    expect(() =>
      parseConfig({ ...base, SUPABASE_STORAGE_BUCKET: "shared-demo" }),
    ).toThrow("SUPABASE_STORAGE_BUCKET");
    expect(() =>
      parseConfig({ ...base, F03_SUPABASE_PROJECT_REF: "" }),
    ).toThrow("F03_SUPABASE_PROJECT_REF");
    expect(() =>
      parseConfig({ ...base, F03_SUPABASE_PROJECT_REF: "short-ref" }),
    ).toThrow("F03_SUPABASE_PROJECT_REF");
  });

  it.each([
    [{ SUPABASE_URL: "http://storage.example.invalid" }, "SUPABASE_URL"],
    [
      { SUPABASE_STORAGE_SECRET_KEY: "legacy-service-role-jwt" },
      "SUPABASE_STORAGE_SECRET_KEY",
    ],
    [{ SUPABASE_STORAGE_BUCKET: "../shared" }, "SUPABASE_STORAGE_BUCKET"],
  ])(
    "rejects invalid Supabase Storage configuration without echoing values %#",
    (partial, expectedField) => {
      try {
        parseConfig({
          ...validEnvironment,
          F03_MEDIA_STORAGE_MODE: "supabase",
          F03_SUPABASE_PROJECT_REF: syntheticSupabaseProjectRef,
          SUPABASE_URL: `https://${syntheticSupabaseProjectRef}.supabase.co`,
          SUPABASE_STORAGE_SECRET_KEY: "sb_secret_synthetic_only",
          SUPABASE_STORAGE_BUCKET: "reinventarse-f03-private",
          ...partial,
        });
        throw new Error("Expected invalid configuration to be rejected");
      } catch (error) {
        expect(error).toBeInstanceOf(InvalidConfigurationError);
        expect((error as InvalidConfigurationError).invalidFields).toContain(
          expectedField,
        );
        expect((error as Error).message).not.toContain("synthetic_only");
      }
    },
  );
});
