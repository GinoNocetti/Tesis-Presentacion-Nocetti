import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DatabaseSchema } from "../types.js";

export const intakeBatchesMigration: Migration = {
  async up(database: Kysely<DatabaseSchema>): Promise<void> {
    await database.schema
      .createTable("inventory_receipt_commands")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("actor_staff_id", "uuid", (column) =>
        column.notNull().references("staff_accounts.id").onDelete("restrict"),
      )
      .addColumn("idempotency_key", "varchar(128)", (column) =>
        column.notNull(),
      )
      .addColumn("request_hash", "char(64)", (column) => column.notNull())
      .addColumn("result_item_ids", sql`uuid[]`, (column) => column.notNull())
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addUniqueConstraint("inventory_receipt_commands_actor_key_unique", [
        "actor_staff_id",
        "idempotency_key",
      ])
      .addCheckConstraint(
        "inventory_receipt_commands_result_not_empty",
        sql`cardinality(result_item_ids) BETWEEN 1 AND 50`,
      )
      .execute();
    await database.schema
      .createIndex("inventory_items_category_code_idx")
      .on("inventory_items")
      .columns(["category_id", "code"])
      .execute();
    await database.schema
      .createIndex("inventory_items_subcategory_code_idx")
      .on("inventory_items")
      .columns(["subcategory_id", "code"])
      .execute();
    await database.schema
      .createIndex("inventory_items_segment_code_idx")
      .on("inventory_items")
      .columns(["segment_id", "code"])
      .execute();
    await sql`ALTER TABLE inventory_receipt_commands ENABLE ROW LEVEL SECURITY`.execute(
      database,
    );
    await sql`
      CREATE POLICY inventory_receipt_commands_app_access
        ON inventory_receipt_commands
        USING (current_user = 'f02_app')
        WITH CHECK (current_user = 'f02_app')
    `.execute(database);
    await sql`DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          GRANT SELECT, INSERT ON inventory_receipt_commands TO f02_app;
        END IF;
      END $$`.execute(database);
    await database
      .updateTable("system_schema_state")
      .set({
        schema_version: "004_f03_intake_batches",
        applied_at: new Date(),
      })
      .where("singleton_id", "=", 1)
      .execute();
  },

  async down(database: Kysely<DatabaseSchema>): Promise<void> {
    await sql`DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          REVOKE ALL PRIVILEGES ON inventory_receipt_commands FROM f02_app;
        END IF;
      END $$`.execute(database);
    await sql`DROP POLICY inventory_receipt_commands_app_access
      ON inventory_receipt_commands`.execute(database);
    await database.schema
      .dropIndex("inventory_items_segment_code_idx")
      .execute();
    await database.schema
      .dropIndex("inventory_items_subcategory_code_idx")
      .execute();
    await database.schema
      .dropIndex("inventory_items_category_code_idx")
      .execute();
    await database.schema.dropTable("inventory_receipt_commands").execute();
    await database
      .updateTable("system_schema_state")
      .set({ schema_version: "003_f03_operations", applied_at: new Date() })
      .where("singleton_id", "=", 1)
      .execute();
  },
};
