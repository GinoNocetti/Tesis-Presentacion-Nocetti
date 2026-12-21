import { sql } from "kysely";
import type { Migration } from "kysely/migration";

export const correctionTariffMigration: Migration = {
  async up(db) {
    await sql`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
        GRANT UPDATE (base_price) ON economic_sale_lines TO f02_app;
      END IF;
    END $$`.execute(db);
  },
  async down(db) {
    await sql`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
        REVOKE UPDATE (base_price) ON economic_sale_lines FROM f02_app;
      END IF;
    END $$`.execute(db);
  },
};
