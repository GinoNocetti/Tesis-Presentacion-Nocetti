import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DatabaseSchema } from "../types.js";

export const foundationMigration: Migration = {
  async up(database: Kysely<DatabaseSchema>): Promise<void> {
    await database.schema
      .createTable("system_schema_state")
      .addColumn("singleton_id", "smallint", (column) => column.primaryKey())
      .addColumn("schema_version", "varchar(96)", (column) => column.notNull())
      .addColumn("applied_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addCheckConstraint(
        "system_schema_state_singleton_only",
        sql`singleton_id = 1`,
      )
      .execute();

    await database.schema
      .createTable("system_write_coordinator")
      .addColumn("singleton_id", "smallint", (column) => column.primaryKey())
      .addColumn("revision", "bigint", (column) =>
        column.notNull().defaultTo(0),
      )
      .addColumn("updated_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addCheckConstraint(
        "system_write_coordinator_singleton_only",
        sql`singleton_id = 1`,
      )
      .execute();

    await database.schema
      .createTable("idempotency_records")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("scope", "varchar(96)", (column) => column.notNull())
      .addColumn("idempotency_key", "varchar(255)", (column) =>
        column.notNull(),
      )
      .addColumn("request_hash", "char(64)", (column) => column.notNull())
      .addColumn("status", "varchar(16)", (column) =>
        column.notNull().defaultTo("processing"),
      )
      .addColumn("response_status", "smallint")
      .addColumn("response_body", "jsonb")
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("expires_at", "timestamptz", (column) => column.notNull())
      .addUniqueConstraint("idempotency_records_scope_key_unique", [
        "scope",
        "idempotency_key",
      ])
      .addCheckConstraint(
        "idempotency_records_status_valid",
        sql`status IN ('processing', 'completed', 'failed')`,
      )
      .execute();

    await database.schema
      .createTable("outbox_messages")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("message_type", "varchar(96)", (column) => column.notNull())
      .addColumn("payload", "jsonb", (column) => column.notNull())
      .addColumn("status", "varchar(16)", (column) =>
        column.notNull().defaultTo("pending"),
      )
      .addColumn("available_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("lease_until", "timestamptz")
      .addColumn("attempt_count", "integer", (column) =>
        column.notNull().defaultTo(0),
      )
      .addColumn("last_error_code", "varchar(64)")
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("delivered_at", "timestamptz")
      .addCheckConstraint(
        "outbox_messages_attempts_nonnegative",
        sql`attempt_count >= 0`,
      )
      .addCheckConstraint(
        "outbox_messages_status_valid",
        sql`status IN ('pending', 'leased', 'delivered', 'failed')`,
      )
      .execute();

    await database
      .insertInto("system_schema_state")
      .values({ singleton_id: 1, schema_version: "001_f01_foundation" })
      .execute();
    await database
      .insertInto("system_write_coordinator")
      .values({ singleton_id: 1 })
      .execute();
  },

  async down(database: Kysely<DatabaseSchema>): Promise<void> {
    await database.schema.dropTable("outbox_messages").execute();
    await database.schema.dropTable("idempotency_records").execute();
    await database.schema.dropTable("system_write_coordinator").execute();
    await database.schema.dropTable("system_schema_state").execute();
  },
};
