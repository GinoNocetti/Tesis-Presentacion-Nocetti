import { sql } from "kysely";
import type { Migration } from "kysely/migration";

export const transitionMigration: Migration = {
  async up(db) {
    await sql`
      CREATE TABLE f08_transition_batches (
        source_key varchar(64) NOT NULL,
        lot_number integer NOT NULL CHECK (lot_number > 0),
        fingerprint char(64) NOT NULL,
        cutoff timestamptz NOT NULL,
        actor_staff_id uuid NOT NULL REFERENCES staff_accounts(id),
        applied_at timestamptz NOT NULL,
        receipt jsonb NOT NULL,
        PRIMARY KEY (source_key, lot_number)
      );
      ALTER TABLE f08_transition_batches ENABLE ROW LEVEL SECURITY;
    `.execute(db);
  },
  async down(db) {
    await sql`
      DO $$ BEGIN
        IF EXISTS (SELECT FROM f08_transition_batches) THEN
          RAISE EXCEPTION 'El historial de transición requiere conservarse en una copia restaurable.';
        END IF;
      END $$;
      DROP TABLE f08_transition_batches;
    `.execute(db);
  },
};
