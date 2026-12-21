import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DatabaseSchema } from "../types.js";

export const inventoryProductNameMigration: Migration = {
  async up(database: Kysely<DatabaseSchema>): Promise<void> {
    await database.schema
      .alterTable("inventory_items")
      .addColumn("product_name", "varchar(160)")
      .execute();
    await sql`
      ALTER TABLE inventory_items
      ADD CONSTRAINT inventory_items_product_name_nonblank
      CHECK (product_name IS NULL OR length(btrim(product_name)) > 0)
    `.execute(database);
    await database
      .updateTable("system_schema_state")
      .set({
        schema_version: "005_f03_inventory_product_name",
        applied_at: new Date(),
      })
      .where("singleton_id", "=", 1)
      .execute();
  },

  async down(database: Kysely<DatabaseSchema>): Promise<void> {
    await database.schema
      .alterTable("inventory_items")
      .dropConstraint("inventory_items_product_name_nonblank")
      .execute();
    await database.schema
      .alterTable("inventory_items")
      .dropColumn("product_name")
      .execute();
    await database
      .updateTable("system_schema_state")
      .set({ schema_version: "004_f03_intake_batches", applied_at: new Date() })
      .where("singleton_id", "=", 1)
      .execute();
  },
};
