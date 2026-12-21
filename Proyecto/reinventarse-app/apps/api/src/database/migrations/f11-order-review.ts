import { sql } from "kysely";
import type { Migration } from "kysely/migration";

export const orderReviewMigration: Migration = {
  async up(db) {
    await sql`
      ALTER TABLE digital_order_requests ADD COLUMN original_items jsonb
        CHECK (original_items IS NULL OR (
          item_codes IS NOT NULL AND jsonb_typeof(original_items) = 'array'
          AND jsonb_array_length(original_items) = cardinality(item_codes)
        ));
      ALTER TABLE digital_orders ADD COLUMN discard_reason text
        CHECK (discard_reason IS NULL OR (
          status = 'discarded' AND char_length(discard_reason) BETWEEN 1 AND 500
          AND discard_reason ~ '[^[:space:]]'
        ));
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          GRANT UPDATE (original_items) ON digital_order_requests TO f02_app;
          GRANT UPDATE (discard_reason) ON digital_orders TO f02_app;
        END IF;
      END $$;
    `.execute(db);
  },
  async down(db) {
    await sql`
      ALTER TABLE digital_orders DROP COLUMN discard_reason;
      ALTER TABLE digital_order_requests DROP COLUMN original_items;
    `.execute(db);
  },
};
