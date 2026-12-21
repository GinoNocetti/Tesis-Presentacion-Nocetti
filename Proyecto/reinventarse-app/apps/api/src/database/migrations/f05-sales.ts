import { sql, type Kysely } from "kysely";
import type { DatabaseSchema } from "../types.js";

const saleTables = [
  "economic_sales",
  "economic_sale_lines",
  "credit_origins",
  "economic_sale_funding",
  "economic_line_complements",
  "credit_applications",
  "economic_financing_cells",
  "economic_cash_movements",
];
const readTables = [
  "opening_balance_entries",
  "opening_balance_batches",
  "withdrawal_intents",
];
const inventoryStates = (includeSale: boolean) => sql`
  ALTER TABLE inventory_items DROP CONSTRAINT inventory_items_status_valid,
    ADD CONSTRAINT inventory_items_status_valid CHECK (status IN ('available', 'returned', 'donated'${includeSale ? sql`, 'sold'` : sql``}));
  ALTER TABLE inventory_item_history DROP CONSTRAINT inventory_item_history_action_valid,
    ADD CONSTRAINT inventory_item_history_action_valid CHECK (action IN ('received', 'updated', 'returned', 'donated',
      'photo_added', 'photo_replaced', 'photo_removed', 'photos_reordered', 'price_override_blocked'${includeSale ? sql`, 'sold'` : sql``}));`;

export const salesMigration = {
  async up(database: Kysely<DatabaseSchema>) {
    await inventoryStates(true).execute(database);
    await sql`
      ALTER TABLE economic_sales ADD COLUMN actor_name text, ADD COLUMN buyer_name text,
        ADD COLUMN sale_ordinal bigint GENERATED ALWAYS AS IDENTITY UNIQUE;
      ALTER TABLE economic_sale_lines ADD COLUMN item_code text, ADD COLUMN product_name text,
        ADD COLUMN supplier_name text, ADD COLUMN category_name text, ADD COLUMN campaign_name text;
      CREATE INDEX economic_sales_date_idx ON economic_sales (registered_at DESC, id DESC);
      CREATE INDEX economic_sales_buyer_idx ON economic_sales (buyer_supplier_id) WHERE buyer_supplier_id IS NOT NULL;
      CREATE INDEX economic_lines_item_idx ON economic_sale_lines (item_id);
      CREATE INDEX credit_origins_history_idx ON credit_origins (supplier_id, fifo_ordinal);
      CREATE INDEX economic_cash_date_idx ON economic_cash_movements (recorded_at DESC, id DESC);
      CREATE POLICY sales_idempotency_app_access ON idempotency_records
        USING (current_user = 'f02_app' AND scope LIKE 'f05:sale:%')
        WITH CHECK (current_user = 'f02_app' AND scope LIKE 'f05:sale:%');
    `.execute(database);
    for (const table of saleTables) {
      await sql`CREATE POLICY sales_app_access ON ${sql.id(table)} FOR SELECT
        USING (current_user = 'f02_app')`.execute(database);
      const saleOnly =
        table === "credit_origins"
          ? sql` AND sale_line_id IS NOT NULL`
          : table === "credit_applications" ||
              table === "economic_cash_movements"
            ? sql` AND sale_id IS NOT NULL AND withdrawal_id IS NULL`
            : sql``;
      await sql`CREATE POLICY sales_app_insert ON ${sql.id(table)} FOR INSERT
        WITH CHECK (current_user = 'f02_app'${saleOnly})`.execute(database);
    }
    await sql`CREATE POLICY sales_app_funding_change ON credit_origins FOR UPDATE
      USING (current_user = 'f02_app') WITH CHECK (current_user = 'f02_app')`.execute(
      database,
    );
    for (const table of readTables) {
      await sql`CREATE POLICY sales_app_read ON ${sql.id(table)} FOR SELECT
        USING (current_user = 'f02_app')`.execute(database);
    }
    await sql`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
        GRANT SELECT, INSERT ON economic_sales, economic_sale_lines, credit_origins, economic_sale_funding,
          economic_line_complements, credit_applications, economic_financing_cells, economic_cash_movements TO f02_app;
        GRANT UPDATE (remaining_amount, purchased_amount, benefit_applied) ON credit_origins TO f02_app;
        GRANT SELECT (id, batch_id, supplier_id, amount) ON opening_balance_entries TO f02_app;
        GRANT SELECT (id, recorded_at) ON opening_balance_batches TO f02_app;
        GRANT SELECT (id, supplier_id, status, resolved_at) ON withdrawal_intents TO f02_app;
        GRANT USAGE ON SEQUENCE credit_origins_fifo_ordinal_seq, economic_sales_sale_ordinal_seq TO f02_app;
      END IF;
    END $$`.execute(database);
    await database
      .updateTable("system_schema_state")
      .set({ schema_version: "007_f05_sales", applied_at: new Date() })
      .where("singleton_id", "=", 1)
      .execute();
  },

  async down(database: Kysely<DatabaseSchema>) {
    await sql`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM inventory_item_history WHERE action = 'sold')
        OR EXISTS (SELECT 1 FROM economic_sales WHERE actor_name IS NOT NULL)
        OR EXISTS (SELECT 1 FROM idempotency_records WHERE scope LIKE 'f05:sale:%') THEN
        RAISE EXCEPTION 'F05 contains sale history';
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
        REVOKE SELECT, INSERT ON economic_sales, economic_sale_lines, credit_origins, economic_sale_funding,
          economic_line_complements, credit_applications, economic_financing_cells, economic_cash_movements FROM f02_app;
        REVOKE UPDATE (remaining_amount, purchased_amount, benefit_applied) ON credit_origins FROM f02_app;
        REVOKE SELECT (id, batch_id, supplier_id, amount) ON opening_balance_entries FROM f02_app;
        REVOKE SELECT (id, recorded_at) ON opening_balance_batches FROM f02_app;
        REVOKE SELECT (id, supplier_id, status, resolved_at) ON withdrawal_intents FROM f02_app;
        REVOKE USAGE ON SEQUENCE credit_origins_fifo_ordinal_seq, economic_sales_sale_ordinal_seq FROM f02_app;
      END IF;
    END $$`.execute(database);
    for (const table of saleTables) {
      await sql`DROP POLICY sales_app_access ON ${sql.id(table)}`.execute(
        database,
      );
      await sql`DROP POLICY sales_app_insert ON ${sql.id(table)}`.execute(
        database,
      );
    }
    await sql`DROP POLICY sales_app_funding_change ON credit_origins`.execute(
      database,
    );
    for (const table of readTables) {
      await sql`DROP POLICY sales_app_read ON ${sql.id(table)}`.execute(
        database,
      );
    }
    await sql`
      DROP POLICY sales_idempotency_app_access ON idempotency_records;
      DROP INDEX economic_sales_date_idx, economic_sales_buyer_idx, economic_lines_item_idx,
        credit_origins_history_idx, economic_cash_date_idx;
      ALTER TABLE economic_sales DROP COLUMN actor_name, DROP COLUMN buyer_name, DROP COLUMN sale_ordinal;
      ALTER TABLE economic_sale_lines DROP COLUMN item_code, DROP COLUMN product_name,
        DROP COLUMN supplier_name, DROP COLUMN category_name, DROP COLUMN campaign_name;
    `.execute(database);
    await inventoryStates(false).execute(database);
    await database
      .updateTable("system_schema_state")
      .set({ schema_version: "006_f04_economics", applied_at: new Date() })
      .where("singleton_id", "=", 1)
      .execute();
  },
};
