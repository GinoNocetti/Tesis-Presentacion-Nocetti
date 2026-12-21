import { sql } from "kysely";
import type { Migration } from "kysely/migration";

export const analyticsMigration: Migration = {
  async up(db) {
    await sql`
      CREATE VIEW f08_analytics_outbox WITH (security_barrier = true) AS
        SELECT * FROM outbox_messages
        WHERE message_type IN ('analytics.sale-confirmed.v1', 'analytics.sale-revised.v1')
        WITH LOCAL CHECK OPTION;
      CREATE INDEX f08_outbox_pending_analytics ON outbox_messages(available_at, id)
        WHERE status = 'pending'
          AND message_type IN ('analytics.sale-confirmed.v1', 'analytics.sale-revised.v1');
      DO $$ BEGIN
        IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'f08_analytics_worker') THEN
          GRANT SELECT, UPDATE (status, available_at, lease_until, attempt_count, last_error_code, delivered_at)
            ON f08_analytics_outbox TO f08_analytics_worker;
        END IF;
      END $$;
    `.execute(db);
  },
  async down(db) {
    await sql`DROP VIEW f08_analytics_outbox; DROP INDEX f08_outbox_pending_analytics`.execute(
      db,
    );
  },
};
