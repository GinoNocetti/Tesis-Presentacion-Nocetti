import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const script = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "f03-uat-preflight.mjs",
);
const validEnvironment = {
  ...process.env,
  NODE_ENV: "development",
  HOST: "127.0.0.1",
  PORT: "3000",
  APP_ORIGIN: "http://localhost:5173",
  FIREBASE_PROJECT_ID: "reinventarse---demo",
  FIREBASE_WEB_API_KEY: "synthetic-public-key",
  FIREBASE_WEB_APP_ID: "1:123456789:web:0123456789abcdef",
  DATABASE_URL:
    "postgresql://reinventarse:f03-uat-local-only@127.0.0.1:54330/reinventarse_f03_uat",
  TEST_DATABASE_URL:
    "postgresql://reinventarse:f03-uat-local-only@127.0.0.1:54330/reinventarse_f03_test",
  F03_MEDIA_STORAGE_MODE: "development-memory",
  MEDIA_BUCKET: "",
  SUPABASE_URL: "",
  SUPABASE_STORAGE_SECRET_KEY: "",
  SUPABASE_STORAGE_BUCKET: "",
  F03_SUPABASE_PROJECT_REF: "",
  GOOGLE_APPLICATION_CREDENTIALS: "",
};

function run(environment, args = []) {
  return spawnSync(process.execPath, [script, ...args], {
    env: environment,
    encoding: "utf8",
  });
}

describe("F03 UAT environment preflight", () => {
  it("accepts only the local isolated F03 databases and memory media", () => {
    const result = run(validEnvironment);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("PostgreSQL aislado local");
    expect(result.stdout).toContain("fotos efímeras");
  });

  it("allows local migrations and integration before Firebase is configured", () => {
    const environment = { ...validEnvironment };
    delete environment.FIREBASE_WEB_API_KEY;
    delete environment.FIREBASE_WEB_APP_ID;
    const result = run(environment, ["--database-only"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("PostgreSQL aislado local");
  });

  it("rejects a remote application database without echoing its URL", () => {
    const remoteUrl =
      "postgresql://reinventarse:synthetic@db.example.invalid:5432/production";
    const result = run({ ...validEnvironment, DATABASE_URL: remoteUrl });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("DATABASE_URL no coincide");
    expect(result.stderr).not.toContain("db.example.invalid");
    expect(result.stderr).not.toContain("synthetic");
  });

  it("rejects the shared F02 Compose port even when the database name is valid", () => {
    const result = run({
      ...validEnvironment,
      TEST_DATABASE_URL:
        "postgresql://reinventarse:f03-uat-local-only@127.0.0.1:54329/reinventarse_f03_test",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("TEST_DATABASE_URL no coincide");
  });

  it("accepts only an explicitly isolated F03 Supabase Storage project", () => {
    const projectRef = "f03syntheticproject1";
    const result = run({
      ...validEnvironment,
      F03_MEDIA_STORAGE_MODE: "supabase",
      F03_SUPABASE_PROJECT_REF: projectRef,
      SUPABASE_URL: `https://${projectRef}.supabase.co`,
      SUPABASE_STORAGE_SECRET_KEY: "sb_secret_synthetic_test_only",
      SUPABASE_STORAGE_BUCKET: "reinventarse-f03-private",
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("PostgreSQL aislado local");
    expect(result.stdout).toContain("Supabase Storage privado");
    expect(result.stdout).not.toContain("fotos efímeras");
  });

  it("rejects a Supabase project URL that does not match the isolated project ref", () => {
    const result = run({
      ...validEnvironment,
      F03_MEDIA_STORAGE_MODE: "supabase",
      F03_SUPABASE_PROJECT_REF: "f03syntheticproject1",
      SUPABASE_URL: "https://shared-project.supabase.co",
      SUPABASE_STORAGE_SECRET_KEY: "sb_secret_synthetic_test_only",
      SUPABASE_STORAGE_BUCKET: "reinventarse-f03-private",
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("proyecto aislado");
    expect(result.stderr).not.toContain("shared-project");
    expect(result.stderr).not.toContain("synthetic_test_only");
  });
});
