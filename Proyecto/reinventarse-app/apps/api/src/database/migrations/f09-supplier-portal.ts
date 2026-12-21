import { sql } from "kysely";
import type { Migration } from "kysely/migration";

export const supplierPortalMigration: Migration = {
  async up(db) {
    await sql`CREATE TABLE supplier_portal_links (
      supplier_id uuid PRIMARY KEY REFERENCES suppliers(id) ON DELETE RESTRICT,
      firebase_uid varchar(128) NOT NULL UNIQUE,
      email_normalized varchar(320) NOT NULL,
      linked_at timestamptz NOT NULL,
      disabled_at timestamptz,
      disabled_by uuid REFERENCES staff_accounts(id) ON DELETE RESTRICT,
      CHECK ((disabled_at IS NULL) = (disabled_by IS NULL))
    )`.execute(db);
    await sql`CREATE UNIQUE INDEX supplier_portal_active_email
      ON supplier_portal_links (email_normalized) WHERE disabled_at IS NULL`.execute(
      db,
    );
    await sql`CREATE TABLE supplier_portal_invitations (
      token_hash char(64) PRIMARY KEY,
      supplier_id uuid NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
      email_normalized varchar(320) NOT NULL,
      issued_by uuid NOT NULL REFERENCES staff_accounts(id) ON DELETE RESTRICT,
      purpose text NOT NULL CHECK (purpose IN ('invite', 'recover')),
      previous_uid varchar(128),
      accepted_uid varchar(128),
      issued_at timestamptz NOT NULL,
      expires_at timestamptz NOT NULL CHECK (expires_at > issued_at),
      accepted_at timestamptz,
      cancelled_at timestamptz,
      CHECK ((purpose = 'recover') = (previous_uid IS NOT NULL)),
      CHECK ((accepted_at IS NULL) = (accepted_uid IS NULL)),
      CHECK (accepted_at IS NULL OR cancelled_at IS NULL)
    )`.execute(db);
    await sql`CREATE UNIQUE INDEX supplier_portal_one_pending
      ON supplier_portal_invitations (supplier_id)
      WHERE accepted_at IS NULL AND cancelled_at IS NULL`.execute(db);
    await sql`CREATE TABLE supplier_portal_sessions (
      token_hash char(64) PRIMARY KEY,
      supplier_id uuid NOT NULL REFERENCES supplier_portal_links(supplier_id) ON DELETE CASCADE,
      firebase_uid varchar(128) NOT NULL,
      auth_time timestamptz NOT NULL,
      expires_at timestamptz NOT NULL,
      active_at timestamptz NOT NULL,
      checked_at timestamptz NOT NULL
    )`.execute(db);
    await sql`CREATE INDEX supplier_portal_sessions_supplier
      ON supplier_portal_sessions (supplier_id)`.execute(db);
    for (const table of [
      "supplier_portal_links",
      "supplier_portal_invitations",
      "supplier_portal_sessions",
    ]) {
      await sql`ALTER TABLE ${sql.id(table)} ENABLE ROW LEVEL SECURITY`.execute(
        db,
      );
      await sql`CREATE POLICY portal_app_access ON ${sql.id(table)}
        USING (current_user = 'f02_app') WITH CHECK (current_user = 'f02_app')`.execute(
        db,
      );
    }
    await sql`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
        GRANT SELECT, INSERT, UPDATE ON supplier_portal_links, supplier_portal_invitations TO f02_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON supplier_portal_sessions TO f02_app;
      END IF;
    END $$`.execute(db);
  },
  async down(db) {
    await db.schema.dropTable("supplier_portal_sessions").execute();
    await db.schema.dropTable("supplier_portal_invitations").execute();
    await db.schema.dropTable("supplier_portal_links").execute();
  },
};
