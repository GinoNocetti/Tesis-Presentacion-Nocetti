import { sql } from "kysely";
import type { Migration } from "kysely/migration";

export const latestPortalVerificationMigration: Migration = {
  async up(db) {
    await sql`ALTER TABLE supplier_portal_invitations
      ADD COLUMN verification_token_hash char(64)`.execute(db);
  },
  async down(db) {
    await sql`ALTER TABLE supplier_portal_invitations
      DROP COLUMN verification_token_hash`.execute(db);
  },
};
