import { Migrator } from "kysely/migration";
import type { Pool } from "pg";
import { type DatabaseRuntime } from "./connection.js";
import { ApplicationMigrationProvider } from "./migrations/provider.js";

const MIGRATION_LOCK_NAMESPACE = 931_217;
const MIGRATION_LOCK_ID = 1;

export class MigrationAlreadyRunningError extends Error {
  constructor() {
    super("Otra ejecución de migraciones tiene el bloqueo exclusivo.");
    this.name = "MigrationAlreadyRunningError";
  }
}

export async function withMigrationLock<Result>(
  pool: Pool,
  operation: () => Promise<Result>,
): Promise<Result> {
  const client = await pool.connect();
  let acquired = false;

  try {
    const result = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock($1, $2) AS locked",
      [MIGRATION_LOCK_NAMESPACE, MIGRATION_LOCK_ID],
    );
    acquired = result.rows[0]?.locked === true;
    if (!acquired) throw new MigrationAlreadyRunningError();
    return await operation();
  } finally {
    try {
      if (acquired) {
        await client.query("SELECT pg_advisory_unlock($1, $2)", [
          MIGRATION_LOCK_NAMESPACE,
          MIGRATION_LOCK_ID,
        ]);
      }
    } finally {
      client.release();
    }
  }
}

export async function runMigrations(
  runtime: DatabaseRuntime,
): Promise<readonly string[]> {
  return withMigrationLock(runtime.pool, async () => {
    const migrator = createMigrator(runtime);
    const result = await migrator.migrateToLatest();
    if (result.error) throw result.error;

    const latest = result.results?.at(-1)?.migrationName;
    if (latest) {
      await runtime.database
        .updateTable("system_schema_state")
        .set({ schema_version: latest, applied_at: new Date() })
        .where("singleton_id", "=", 1)
        .execute();
    }
    return (result.results ?? []).map((entry) => entry.migrationName);
  });
}

function createMigrator(runtime: DatabaseRuntime): Migrator {
  return new Migrator({
    db: runtime.database,
    provider: new ApplicationMigrationProvider(),
    migrationTableName: "schema_migrations",
    migrationLockTableName: "schema_migration_lock",
    allowUnorderedMigrations: false,
  });
}

export async function listPendingMigrations(
  runtime: DatabaseRuntime,
): Promise<string[]> {
  const migrations = await createMigrator(runtime).getMigrations();
  return migrations
    .filter((migration) => !migration.executedAt)
    .map((migration) => migration.name);
}

export async function verifyDatabaseConnection(pool: Pool): Promise<void> {
  await pool.query("SELECT 1");
}
