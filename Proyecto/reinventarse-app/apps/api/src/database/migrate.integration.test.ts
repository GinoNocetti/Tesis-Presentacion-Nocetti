import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseConfig } from "../config.js";
import { buildApp } from "../app/build-app.js";
import { createDatabase, withCoordinatedTransaction } from "./connection.js";
import { requireLocalIntegrationDatabaseUrl } from "./integration-url.js";
import {
  listPendingMigrations,
  MigrationAlreadyRunningError,
  runMigrations,
  verifyDatabaseConnection,
  withMigrationLock,
} from "./migrate.js";

const databaseUrl = requireLocalIntegrationDatabaseUrl(
  process.env.TEST_DATABASE_URL,
);
const config = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: databaseUrl,
  DATABASE_POOL_MAX: "5",
  DATABASE_SSL_MODE: "disable",
  LOG_LEVEL: "silent",
});
const runtime = createDatabase(config);
const cleanupIds: string[] = [];

beforeAll(async () => {
  await verifyDatabaseConnection(runtime.pool);
});

afterAll(async () => {
  if (cleanupIds.length > 0) {
    await runtime.database
      .deleteFrom("outbox_messages")
      .where("id", "in", cleanupIds)
      .execute();
  }
  await runtime.close();
});

describe("PostgreSQL migrations and transaction foundation", () => {
  it("applies the migrations through F06 once and safely retries them", async () => {
    const migrationTable = await runtime.pool.query<{ exists: boolean }>(
      "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS exists",
    );
    let migrationAlreadyApplied = false;
    let securityMigrationAlreadyApplied = false;
    let operationsMigrationAlreadyApplied = false;
    let intakeBatchMigrationAlreadyApplied = false;
    let productNameMigrationAlreadyApplied = false;
    let economicsMigrationAlreadyApplied = false;
    let salesMigrationAlreadyApplied = false;
    if (migrationTable.rows[0]?.exists) {
      const priorMigration = await runtime.pool.query<{
        name: string;
        applied: boolean;
      }>(
        "SELECT name, true AS applied FROM schema_migrations WHERE name = ANY($1::text[])",
        [
          [
            "001_f01_foundation",
            "002_f02_security",
            "003_f03_operations",
            "004_f03_intake_batches",
            "005_f03_inventory_product_name",
            "006_f04_economics",
            "007_f05_sales",
          ],
        ],
      );
      migrationAlreadyApplied = priorMigration.rows.some(
        (row) => row.name === "001_f01_foundation",
      );
      securityMigrationAlreadyApplied = priorMigration.rows.some(
        (row) => row.name === "002_f02_security",
      );
      operationsMigrationAlreadyApplied = priorMigration.rows.some(
        (row) => row.name === "003_f03_operations",
      );
      intakeBatchMigrationAlreadyApplied = priorMigration.rows.some(
        (row) => row.name === "004_f03_intake_batches",
      );
      productNameMigrationAlreadyApplied = priorMigration.rows.some(
        (row) => row.name === "005_f03_inventory_product_name",
      );
      economicsMigrationAlreadyApplied = priorMigration.rows.some(
        (row) => row.name === "006_f04_economics",
      );
      salesMigrationAlreadyApplied = priorMigration.rows.some(
        (row) => row.name === "007_f05_sales",
      );
    }

    const pending = await listPendingMigrations(runtime);
    const first = await runMigrations(runtime);
    const second = await runMigrations(runtime);
    const state = await runtime.database
      .selectFrom("system_schema_state")
      .select(["singleton_id", "schema_version"])
      .where("singleton_id", "=", 1)
      .executeTakeFirstOrThrow();

    if (!migrationAlreadyApplied) {
      expect(first).toContain("001_f01_foundation");
    }
    expect(first).toEqual(pending);
    expect(second).toEqual([]);
    expect(await listPendingMigrations(runtime)).toEqual([]);
    if (!securityMigrationAlreadyApplied) {
      expect(first).toContain("002_f02_security");
    }
    if (!operationsMigrationAlreadyApplied) {
      expect(first).toContain("003_f03_operations");
    }
    if (!intakeBatchMigrationAlreadyApplied) {
      expect(first).toContain("004_f03_intake_batches");
    }
    if (!productNameMigrationAlreadyApplied) {
      expect(first).toContain("005_f03_inventory_product_name");
    }
    if (!economicsMigrationAlreadyApplied) {
      expect(first).toContain("006_f04_economics");
    }
    if (!salesMigrationAlreadyApplied) expect(first).toContain("007_f05_sales");
    expect(state).toMatchObject({
      singleton_id: 1,
      schema_version: "025_f09_sign_in_allowance",
    });
  });

  it("rejects concurrent migrator entry while the first one holds the advisory lock", async () => {
    let signalLockHeld: () => void = () => {};
    const lockHeld = new Promise<void>((resolve) => {
      signalLockHeld = resolve;
    });

    const firstMigrator = withMigrationLock(runtime.pool, async () => {
      signalLockHeld();
      await runtime.pool.query("SELECT pg_sleep(0.5)");
      return "completed";
    });
    await lockHeld;

    await expect(
      withMigrationLock(runtime.pool, async () => "must not run"),
    ).rejects.toBeInstanceOf(MigrationAlreadyRunningError);
    await expect(firstMigrator).resolves.toBe("completed");
  });

  it("rolls back a transaction after a use-case failure and persists no outbox row", async () => {
    const id = randomUUID();
    cleanupIds.push(id);

    await expect(
      withCoordinatedTransaction(runtime.database, async (transaction) => {
        await transaction
          .insertInto("outbox_messages")
          .values({
            id,
            message_type: "f01.synthetic-check",
            payload: { sample: true },
            status: "pending",
          })
          .execute();
        throw new Error("synthetic transaction failure");
      }),
    ).rejects.toThrow("synthetic transaction failure");

    const row = await runtime.database
      .selectFrom("outbox_messages")
      .select("id")
      .where("id", "=", id)
      .executeTakeFirst();
    expect(row).toBeUndefined();
  });

  it("enforces the singleton coordinator and idempotency uniqueness constraints", async () => {
    await expect(
      runtime.database
        .insertInto("system_write_coordinator")
        .values({ singleton_id: 2 })
        .execute(),
    ).rejects.toThrow();

    const id = randomUUID();
    const idempotencyKey = `synthetic-${id}`;
    const insert = runtime.database.insertInto("idempotency_records").values({
      id,
      scope: "f01-test",
      idempotency_key: idempotencyKey,
      request_hash: "a".repeat(64),
      status: "processing",
      response_status: null,
      response_body: null,
      expires_at: new Date(Date.now() + 60_000),
    });

    await insert.execute();
    try {
      await expect(insert.execute()).rejects.toThrow();
    } finally {
      await runtime.database
        .deleteFrom("idempotency_records")
        .where("id", "=", id)
        .execute();
    }
  });

  it("returns an unavailable response when the database connection is interrupted", async () => {
    const unreachablePool = new Pool({
      connectionString:
        "postgresql://reinventarse:synthetic@127.0.0.1:1/reinventarse_f01_test",
      max: 1,
      connectionTimeoutMillis: 200,
    });
    try {
      const app = await buildApp({
        config: { logLevel: "silent" },
        loggerEnabled: false,
        checkDatabase: () => verifyDatabaseConnection(unreachablePool),
      });
      const response = await app.inject({
        method: "GET",
        url: "/health/ready",
      });
      await app.close();
      expect(response.statusCode).toBe(503);
      expect(response.body).not.toContain("synthetic");
    } finally {
      await unreachablePool.end();
    }
  });

  it("does not allow private routes without explicit authorization even after database setup", async () => {
    const app = await buildApp({
      config: { logLevel: "silent" },
      loggerEnabled: false,
      checkDatabase: () => verifyDatabaseConnection(runtime.pool),
    });
    app.get("/api/v1/_private-test", async () => ({ private: true }));
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/_private-test",
    });
    await app.close();

    expect(response.statusCode).toBe(401);
    expect(response.body).not.toContain("private");
  });
});
