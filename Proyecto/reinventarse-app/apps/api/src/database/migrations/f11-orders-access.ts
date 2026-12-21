import { sql } from "kysely";
import type { Migration } from "kysely/migration";

export const orderAccessMigration: Migration = {
  async up(db) {
    await sql`
      CREATE VIEW f11_mail_outbox WITH (security_barrier = true) AS
        SELECT * FROM outbox_messages WHERE message_type = 'orders.confirmation.v1'
        WITH LOCAL CHECK OPTION;
      ALTER TABLE digital_orders ENABLE ROW LEVEL SECURITY;
      ALTER TABLE digital_order_lines ENABLE ROW LEVEL SECURITY;
      CREATE POLICY f11_order_read ON digital_orders FOR SELECT USING (current_user = 'f02_app');
      CREATE POLICY f11_order_create ON digital_orders FOR INSERT
        WITH CHECK (current_user = 'f02_app' AND status = 'pending');
      CREATE POLICY f11_order_close ON digital_orders FOR UPDATE
        USING (current_user = 'f02_app' AND status = 'pending')
        WITH CHECK (current_user = 'f02_app' AND status IN ('completed', 'discarded'));
      CREATE POLICY f11_order_line_read ON digital_order_lines FOR SELECT USING (current_user = 'f02_app');
      CREATE POLICY f11_order_line_create ON digital_order_lines FOR INSERT
        WITH CHECK (current_user = 'f02_app' AND EXISTS (
          SELECT 1 FROM digital_orders WHERE id = order_id AND status = 'pending'
        ));
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          GRANT SELECT, INSERT ON digital_orders, digital_order_lines TO f02_app;
          GRANT UPDATE (status, sale_id, closed_at, closed_by) ON digital_orders TO f02_app;
          GRANT SELECT, UPDATE (status, available_at, lease_until, attempt_count, last_error_code, delivered_at)
            ON f11_mail_outbox TO f02_app;
        END IF;
      END $$;
    `.execute(db);
  },
  async down(db) {
    await sql`
      DROP VIEW f11_mail_outbox;
      DROP POLICY f11_order_line_create ON digital_order_lines;
      DROP POLICY f11_order_line_read ON digital_order_lines;
      DROP POLICY f11_order_close ON digital_orders;
      DROP POLICY f11_order_create ON digital_orders;
      DROP POLICY f11_order_read ON digital_orders;
      ALTER TABLE digital_order_lines DISABLE ROW LEVEL SECURITY;
      ALTER TABLE digital_orders DISABLE ROW LEVEL SECURITY;
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          REVOKE SELECT, INSERT ON digital_orders, digital_order_lines FROM f02_app;
          REVOKE UPDATE (status, sale_id, closed_at, closed_by) ON digital_orders FROM f02_app;
        END IF;
      END $$;
    `.execute(db);
  },
};
