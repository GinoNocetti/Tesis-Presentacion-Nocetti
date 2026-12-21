import { sql } from "kysely";
import type { Migration } from "kysely/migration";

export const withdrawalHistoryMigration: Migration = {
  async up(db) {
    await sql`
      CREATE POLICY f06_resolution_read ON withdrawal_events FOR SELECT
        USING (current_user = 'f02_app' AND action IN ('delivered', 'not-delivered'));
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          GRANT SELECT (intent_id, actor_staff_id, recorded_at, action, note) ON withdrawal_events TO f02_app;
        END IF;
      END $$;
      UPDATE system_schema_state SET schema_version = '009_f06_withdrawal_history', applied_at = now()
        WHERE singleton_id = 1
    `.execute(db);
  },
  async down(db) {
    await sql`
      DROP POLICY f06_resolution_read ON withdrawal_events;
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          REVOKE SELECT (intent_id, actor_staff_id, recorded_at, action, note) ON withdrawal_events FROM f02_app;
        END IF;
      END $$;
      UPDATE system_schema_state SET schema_version = '008_f06_withdrawals_cash', applied_at = now()
        WHERE singleton_id = 1
    `.execute(db);
  },
};
