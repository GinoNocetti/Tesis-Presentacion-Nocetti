import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseConfig } from "../../config.js";
import { createDatabase } from "../connection.js";
import { requireLocalIntegrationDatabaseUrl } from "../integration-url.js";
import { runMigrations, verifyDatabaseConnection } from "../migrate.js";
import { recoverExpiredOutboxLeases } from "./recovery.js";

const databaseUrl = requireLocalIntegrationDatabaseUrl(
  process.env.TEST_DATABASE_URL,
);
const config = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: databaseUrl,
  DATABASE_POOL_MAX: "3",
  DATABASE_SSL_MODE: "disable",
  LOG_LEVEL: "silent",
});
const runtime = createDatabase(config);
const now = new Date("2026-11-11T12:00:00.000Z");
const expiredId = randomUUID();
const activeId = randomUUID();

beforeAll(async () => {
  await verifyDatabaseConnection(runtime.pool);
  await runMigrations(runtime);
  await runtime.database
    .insertInto("outbox_messages")
    .values([
      {
        id: expiredId,
        message_type: "f02.synthetic-recovery-check",
        payload: { kind: "expired-lease" },
        status: "leased",
        available_at: new Date(now.getTime() - 60_000),
        lease_until: new Date(now.getTime() - 1_000),
        attempt_count: 2,
        last_error_code: null,
      },
      {
        id: activeId,
        message_type: "f02.synthetic-recovery-check",
        payload: { kind: "active-lease" },
        status: "leased",
        available_at: new Date(now.getTime() - 60_000),
        lease_until: new Date(now.getTime() + 60_000),
        attempt_count: 1,
        last_error_code: null,
      },
    ])
    .execute();
});

afterAll(async () => {
  await runtime.database
    .deleteFrom("outbox_messages")
    .where("id", "in", [expiredId, activeId])
    .execute();
  await runtime.close();
});

describe("technical outbox recovery", () => {
  it("reclaims only expired leases without losing attempts or payloads", async () => {
    const recovered = await recoverExpiredOutboxLeases(runtime.database, now);
    const [expired, active] = await Promise.all([
      runtime.database
        .selectFrom("outbox_messages")
        .selectAll()
        .where("id", "=", expiredId)
        .executeTakeFirstOrThrow(),
      runtime.database
        .selectFrom("outbox_messages")
        .selectAll()
        .where("id", "=", activeId)
        .executeTakeFirstOrThrow(),
    ]);

    expect(recovered).toBe(1);
    expect(expired).toMatchObject({
      status: "pending",
      lease_until: null,
      available_at: now,
      attempt_count: 2,
      last_error_code: "lease_expired",
      payload: { kind: "expired-lease" },
    });
    expect(active).toMatchObject({
      status: "leased",
      attempt_count: 1,
      payload: { kind: "active-lease" },
    });
  });
});
