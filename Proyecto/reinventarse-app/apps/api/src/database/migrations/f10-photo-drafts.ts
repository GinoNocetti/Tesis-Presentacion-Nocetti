import { sql, type Kysely } from "kysely";

export const catalogPhotoDraftMigration = {
  async up(db: Kysely<unknown>) {
    await sql`alter table inventory_media_upload_intents add column draft_metadata jsonb`.execute(
      db,
    );
  },
  async down(db: Kysely<unknown>) {
    await sql`alter table inventory_media_upload_intents drop column draft_metadata`.execute(
      db,
    );
  },
};
