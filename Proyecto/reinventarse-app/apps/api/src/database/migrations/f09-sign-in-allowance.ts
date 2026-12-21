import { sql } from "kysely";
import type { Migration } from "kysely/migration";

export const portalSignInAllowanceMigration: Migration = {
  async up(db) {
    await sql`CREATE TABLE supplier_portal_sign_in_allowance (
      address_hash char(64) PRIMARY KEY,
      requested_at timestamptz[] NOT NULL DEFAULT '{}'
        CHECK (cardinality(requested_at) <= 3),
      expires_at timestamptz NOT NULL
    )`.execute(db);
    await sql`CREATE INDEX supplier_portal_sign_in_allowance_expiry
      ON supplier_portal_sign_in_allowance (expires_at)`.execute(db);
    await sql`ALTER TABLE supplier_portal_sign_in_allowance
      ENABLE ROW LEVEL SECURITY`.execute(db);
    await sql`CREATE POLICY portal_app_access ON supplier_portal_sign_in_allowance
      USING (current_user = 'f02_app') WITH CHECK (current_user = 'f02_app')`.execute(
      db,
    );
    await sql`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON supplier_portal_sign_in_allowance TO f02_app;
      END IF;
    END $$`.execute(db);
  },
  async down(db) {
    await db.schema.dropTable("supplier_portal_sign_in_allowance").execute();
  },
};
