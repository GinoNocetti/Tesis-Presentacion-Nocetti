import { Pool } from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { createDatabase } from "./connection.js";
import { parseConfig } from "../config.js";

const pools: Pool[] = [];

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.end()));
});

describe("database runtime", () => {
  it("keeps PostgreSQL connection attempts bounded and verifies the server certificate when TLS is required", () => {
    const runtime = createDatabase(
      parseConfig({
        DATABASE_URL:
          "postgresql://synthetic:synthetic@127.0.0.1:54329/reinventarse_f01",
        DATABASE_POOL_MAX: "3",
        DATABASE_SSL_MODE: "require",
      }),
    );
    pools.push(runtime.pool);

    expect(runtime.pool.options.max).toBe(3);
    expect(runtime.pool.options.connectionTimeoutMillis).toBe(10_000);
    expect(runtime.pool.options.ssl).toMatchObject({
      rejectUnauthorized: true,
    });
  });
});
