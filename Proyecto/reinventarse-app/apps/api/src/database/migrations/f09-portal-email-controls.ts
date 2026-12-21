import { sql } from "kysely";
import type { Migration } from "kysely/migration";

export const portalEmailControlsMigration: Migration = {
  async up(db) {
    await sql`ALTER TABLE supplier_portal_invitations
      ADD COLUMN verification_requests smallint NOT NULL DEFAULT 0
        CHECK (verification_requests BETWEEN 0 AND 3),
      ADD COLUMN verification_requested_at timestamptz,
      ADD COLUMN notice_resent_at timestamptz`.execute(db);
    await sql`ALTER TABLE supplier_portal_links
      ADD COLUMN sign_in_requested_at timestamptz`.execute(db);
  },
  async down(db) {
    await sql`ALTER TABLE supplier_portal_links
      DROP COLUMN sign_in_requested_at`.execute(db);
    await sql`ALTER TABLE supplier_portal_invitations
      DROP COLUMN notice_resent_at, DROP COLUMN verification_requested_at,
      DROP COLUMN verification_requests`.execute(db);
  },
};
