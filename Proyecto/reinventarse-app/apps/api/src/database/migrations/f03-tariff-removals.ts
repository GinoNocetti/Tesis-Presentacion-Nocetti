import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DatabaseSchema } from "../types.js";

export const tariffRemovalsMigration: Migration = {
  async up(database: Kysely<DatabaseSchema>) {
    await sql`
      CREATE TABLE tariff_removal_requests (
        id uuid PRIMARY KEY,
        requester_staff_id uuid NOT NULL REFERENCES staff_accounts(id),
        idempotency_key varchar(128) NOT NULL,
        request_hash text NOT NULL,
        tariff_keys text[] NOT NULL CHECK (cardinality(tariff_keys) BETWEEN 1 AND 200),
        snapshot jsonb NOT NULL,
        status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
        created_at timestamptz NOT NULL,
        resolved_by_staff_id uuid REFERENCES staff_accounts(id),
        resolved_at timestamptz,
        UNIQUE (requester_staff_id, idempotency_key),
        CHECK ((status = 'pending' AND resolved_by_staff_id IS NULL AND resolved_at IS NULL)
          OR (status <> 'pending' AND resolved_by_staff_id IS NOT NULL AND resolved_at IS NOT NULL))
      );
      CREATE INDEX tariff_removal_pending_order_idx
        ON tariff_removal_requests (created_at, id) WHERE status = 'pending';
      CREATE INDEX inventory_items_tariff_lookup_idx ON inventory_items (lower(tariff_label));
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          GRANT SELECT, INSERT, UPDATE ON tariff_removal_requests TO f02_app;
        END IF;
      END $$;
      UPDATE system_schema_state SET schema_version = '011_f03_tariff_removals', applied_at = now()
        WHERE singleton_id = 1;
    `.execute(database);
  },

  async down(database: Kysely<DatabaseSchema>) {
    await sql`
      DROP INDEX inventory_items_tariff_lookup_idx;
      DROP TABLE tariff_removal_requests;
      UPDATE system_schema_state SET schema_version = '010_f07_corrections', applied_at = now()
        WHERE singleton_id = 1;
    `.execute(database);
  },
};
