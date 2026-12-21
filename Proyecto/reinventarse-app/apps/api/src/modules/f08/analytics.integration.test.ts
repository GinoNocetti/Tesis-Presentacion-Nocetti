import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it, describe } from "vitest";
import { createDatabase } from "../../database/connection.js";
import { parseConfig } from "../../config.js";
import { runMigrations } from "../../database/migrate.js";
import {
  createSaleAnalyticsMessage,
  saleRevisedEvent,
} from "../f05/application/analytics-outbox.js";
import {
  analyticsDeliveryStatus,
  reconcileAnalytics,
  runAnalyticsBatch,
} from "./analytics-worker.js";
import { readClient } from "./google-analytics.js";

const source = process.env.F08_TEST_ANALYTICS_DATABASE_URL;
describe.skipIf(!source)("F08 outbox con rol PostgreSQL restringido", () => {
  const url = new URL(
    source ??
      "postgresql://reinventarse@127.0.0.1/reinventarse_f08_analytics_test",
  );
  if (
    url.hostname !== "127.0.0.1" ||
    url.pathname !== "/reinventarse_f08_analytics_test" ||
    url.username !== "reinventarse" ||
    url.search ||
    url.hash
  )
    throw new Error("El ensayo requiere una base local descartable dedicada.");
  const connect = (value: URL) =>
    createDatabase(
      parseConfig({
        NODE_ENV: "test",
        DATABASE_URL: value.href,
        DATABASE_SSL_MODE: "disable",
      }),
    );
  const owner = connect(url);
  const workerUrl = new URL(url);
  workerUrl.username = "f08_analytics_worker";
  workerUrl.password = "f08-synthetic-analytics-worker";
  const worker = connect(workerUrl);
  const now = new Date("2026-11-27T12:00:00.000Z");
  const since = new Date("2026-11-23T00:00:00.000Z");
  const clock = () => now;
  const sale = (occurredAt: Date) => ({
    transactionId: randomUUID(),
    currency: "ARS" as const,
    occurredAt: occurredAt.toISOString(),
    quantity: 2,
    value: "3200.00",
  });

  beforeAll(async () => {
    const {
      rows: [state],
    } = await sql<{
      existing: boolean;
    }>`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS existing`.execute(
      owner.database,
    );
    if (state?.existing) throw new Error("Usá una base vacía para el ensayo.");
    await sql`CREATE ROLE f08_analytics_worker LOGIN PASSWORD 'f08-synthetic-analytics-worker'`.execute(
      owner.database,
    );
    await runMigrations(owner);
  });
  afterAll(async () => {
    await Promise.all([owner.close(), worker.close()]);
  });

  it("aísla mensajes, conserva atrasos y concilia valores procesados sin suponer que 2xx basta", async () => {
    const db = owner.database;
    const recent = new Date("2026-11-27T11:00:00.000Z");
    const expired = new Date("2026-11-24T10:00:00.000Z");
    const valid = createSaleAnalyticsMessage(sale(recent), recent);
    const old = createSaleAnalyticsMessage(sale(expired), expired);
    const correctionId = randomUUID();
    await db
      .insertInto("outbox_messages")
      .values([
        valid,
        old,
        {
          ...createSaleAnalyticsMessage(sale(recent), recent),
          message_type: "inventory.media.cleanup.v1",
        },
        {
          ...createSaleAnalyticsMessage(sale(recent), recent),
          id: correctionId,
          message_type: saleRevisedEvent,
          payload: {
            ...sale(recent),
            revisionId: correctionId,
            parts: [{ kind: "price", quantity: 0, value: "-200.00" }],
          },
          status: "leased",
          lease_until: new Date("2026-11-27T11:30:00.000Z"),
        },
      ])
      .execute();
    expect(
      await worker.database
        .selectFrom("f08_analytics_outbox")
        .select("id")
        .execute(),
    ).toHaveLength(3);
    await expect(
      worker.database.selectFrom("outbox_messages").select("id").execute(),
    ).rejects.toMatchObject({ code: "42501" });
    let sends = 0;
    const sender = {
      send: async () => {
        sends++;
        return "delivered" as const;
      },
    };
    expect(
      await runAnalyticsBatch(worker.database, sender, since, clock),
    ).toEqual({ attempted: 2, expiredLeases: 1 });
    expect(
      await runAnalyticsBatch(worker.database, sender, since, clock),
    ).toEqual({ attempted: 0, expiredLeases: 0 });
    expect(sends).toBe(1);
    expect(await analyticsDeliveryStatus(worker.database, since)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          state: "http-accepted",
          count: 1,
          maxAcceptedDelaySeconds: 3600,
        }),
        expect.objectContaining({
          reason: "analytics_window_elapsed",
          count: 1,
        }),
        expect.objectContaining({
          reason: "analytics_delivery_uncertain",
          count: 1,
        }),
      ]),
    );
    const reader = readClient(
      { propertyId: "12345", credentialFile: "synthetic" },
      async () =>
        Response.json({
          reports: [
            {
              rows: [
                {
                  dimensionValues: [
                    { value: "20261127" },
                    { value: "rv_sale_confirmed" },
                  ],
                  metricValues: [
                    { value: "1" },
                    { value: "3200.0000" },
                    { value: "2" },
                  ],
                },
              ],
              rowCount: 1,
            },
          ],
        }),
      async () => "fake-read",
    );
    const comparison = await reconcileAnalytics(
      worker.database,
      reader,
      since,
      "2026-11-24",
      "2026-11-27",
    );
    expect(comparison).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "20261127/rv_sale_confirmed",
          matches: true,
        }),
        expect.objectContaining({
          key: "20261127/rv_sale_price_revision",
          matches: false,
          httpAccepted: 0,
        }),
        expect.objectContaining({
          key: "20261124/rv_sale_confirmed",
          matches: false,
          httpAccepted: 0,
        }),
      ]),
    );
  });
});
