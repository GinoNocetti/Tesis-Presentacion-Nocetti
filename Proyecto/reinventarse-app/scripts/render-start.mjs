import { spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadConfig } from "../apps/api/dist/config.js";
import { createDatabase } from "../apps/api/dist/database/connection.js";
import { runMigrations } from "../apps/api/dist/database/migrate.js";

// Render Free has no pre-deploy command or shell. Release mode is explicit,
// and must be disabled after the first deployment. No business fixtures run.
async function start() {
  const secrets = await mkdtemp(path.join(tmpdir(), "reinventarse-"));
  for (const [source, destination] of [
    ["FIREBASE_CREDENTIALS_BASE64", "GOOGLE_APPLICATION_CREDENTIALS"],
    ["GMAIL_CREDENTIALS_BASE64", "F09_GMAIL_CREDENTIALS_FILE"],
    ["GA_CREDENTIALS_BASE64", "F08_GA_CREDENTIALS_FILE"],
  ]) {
    if (!process.env[source]) continue;
    const file = path.join(secrets, destination + ".json");
    const bytes = Buffer.from(process.env[source], "base64");
    JSON.parse(bytes.toString("utf8"));
    await writeFile(file, bytes, { mode: 0o600, flag: "wx" });
    process.env[destination] = file;
    delete process.env[source];
  }
  if (process.env.F09_GMAIL_CREDENTIALS_FILE)
    process.env.F11_GMAIL_CREDENTIALS_FILE =
      process.env.F09_GMAIL_CREDENTIALS_FILE;
  const url = new URL(process.env.DATABASE_URL);
  // Render's private PostgreSQL endpoint uses a self-signed certificate.
  // Require TLS with libpq semantics only for its internal, single-label host;
  // public endpoints keep the application's certificate verification.
  if (process.env.RENDER === "true" && /^dpg-[a-z0-9-]+$/.test(url.hostname)) {
    url.searchParams.set("sslmode", "require");
    url.searchParams.set("uselibpqcompat", "true");
    process.env.DATABASE_URL = url.href;
  }
  const password = process.env.DATABASE_APP_PASSWORD;
  if (!password || !/^[A-Za-z0-9_+/=-]{32,128}$/.test(password))
    throw new Error("APP_PASSWORD_REQUIRED");
  if (process.env.RUN_DATABASE_MIGRATIONS === "true") {
    const runtime = createDatabase(loadConfig());
    try {
      const exists = await runtime.pool.query(
        "SELECT 1 FROM pg_roles WHERE rolname = 'f02_app'",
      );
      if (!exists.rowCount) {
        // Password is platform generated and restricted above; identifiers are fixed.
        await runtime.pool.query(
          `CREATE ROLE f02_app LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
        );
      }
      const applied = await runMigrations(runtime);
      await runtime.pool.query(`
        REVOKE CREATE ON SCHEMA public FROM PUBLIC;
        GRANT USAGE ON SCHEMA public TO f02_app;
        GRANT SELECT, INSERT, UPDATE ON staff_accounts, admin_sessions TO f02_app;
        GRANT SELECT, INSERT ON staff_audit_events TO f02_app;
        GRANT SELECT, UPDATE ON system_write_coordinator TO f02_app;
        GRANT SELECT ON system_schema_state, schema_migrations, outbox_messages TO f02_app;
        GRANT UPDATE (status, available_at, lease_until, attempt_count, last_error_code, delivered_at)
          ON outbox_messages TO f02_app;
      `);
      console.info(
        JSON.stringify({
          event: "release_migrations_complete",
          appliedCount: applied.length,
        }),
      );
      if (process.env.F02_BOOTSTRAP_EMAIL) {
        const { bootstrapFirstSocia } =
          await import("../apps/api/dist/modules/security/application/bootstrap-first-socia.js");
        const { FirebaseAdminIdentityProvider } =
          await import("../apps/api/dist/modules/security/infrastructure/firebase-identity.js");
        const count = await runtime.pool.query(
          "SELECT count(*)::int AS count FROM staff_accounts",
        );
        if (count.rows[0].count === 0)
          await bootstrapFirstSocia({
            database: runtime.database,
            identity: new FirebaseAdminIdentityProvider(
              loadConfig().firebaseProjectId,
            ),
            email: process.env.F02_BOOTSTRAP_EMAIL,
          });
      }
    } finally {
      await runtime.close();
    }
  }
  url.username = "f02_app";
  url.password = password;
  const env = { ...process.env, DATABASE_URL: url.href };
  delete env.DATABASE_APP_PASSWORD;
  delete env.RUN_DATABASE_MIGRATIONS;
  delete env.F02_BOOTSTRAP_EMAIL;
  const child = spawn(process.execPath, ["apps/api/dist/server.js"], {
    env,
    stdio: "inherit",
  });
  for (const signal of ["SIGTERM", "SIGINT"])
    process.on(signal, () => child.kill(signal));
  child.on("exit", (code) => {
    process.exitCode = code ?? 1;
  });
}
start().catch((error) => {
  const code =
    typeof error?.code === "string" && /^[A-Z0-9_]{1,60}$/.test(error.code)
      ? error.code
      : undefined;
  console.error(JSON.stringify({ event: "release_failed", code }));
  process.exitCode = 1;
});
