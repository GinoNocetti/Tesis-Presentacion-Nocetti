import { Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import { Pool } from "pg";
import type { AppConfig } from "../config.js";
import type { DatabaseSchema } from "./types.js";

export interface DatabaseRuntime {
  readonly database: Kysely<DatabaseSchema>;
  readonly pool: Pool;
  close(): Promise<void>;
}

export function createDatabase(config: AppConfig): DatabaseRuntime {
  const pool = new Pool({
    connectionString: config.databaseUrl,
    max: config.databasePoolMax,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 10_000,
    allowExitOnIdle: false,
    application_name: "reinventarse-f02",
    ...(config.databaseSslMode === "require"
      ? { ssl: { rejectUnauthorized: true } }
      : {}),
  });
  const database = new Kysely<DatabaseSchema>({
    dialect: new PostgresDialect({ pool }),
  });

  return {
    database,
    pool,
    async close() {
      await database.destroy();
    },
  };
}

export async function withTransaction<Result>(
  database: Kysely<DatabaseSchema>,
  operation: (transaction: Transaction<DatabaseSchema>) => Promise<Result>,
): Promise<Result> {
  return database.transaction().execute(operation);
}

export async function withCoordinatedTransaction<Result>(
  database: Kysely<DatabaseSchema>,
  operation: (transaction: Transaction<DatabaseSchema>) => Promise<Result>,
  timeouts?: { lockTimeoutMs: number; statementTimeoutMs: number },
): Promise<Result> {
  return withTransaction(database, async (transaction) => {
    if (timeouts) {
      await sql`SELECT set_config('lock_timeout', ${String(timeouts.lockTimeoutMs)}, true),
        set_config('statement_timeout', ${String(timeouts.statementTimeoutMs)}, true)`.execute(
        transaction,
      );
    }
    await transaction
      .selectFrom("system_write_coordinator")
      .select("singleton_id")
      .where("singleton_id", "=", 1)
      .forUpdate()
      .executeTakeFirstOrThrow(
        () => new Error("Write coordinator row is missing"),
      );
    return operation(transaction);
  });
}
