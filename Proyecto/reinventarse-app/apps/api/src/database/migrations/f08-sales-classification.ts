import { sql } from "kysely";
import type { Migration } from "kysely/migration";

export const salesClassificationMigration: Migration = {
  async up(db) {
    await sql`ALTER TABLE economic_sale_lines
      ADD COLUMN subcategory_name text,
      ADD COLUMN segment_name text`.execute(db);
  },
  async down(db) {
    await sql`ALTER TABLE economic_sale_lines
      DROP COLUMN subcategory_name,
      DROP COLUMN segment_name`.execute(db);
  },
};
