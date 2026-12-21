import { sql } from "kysely";
import type { Migration } from "kysely/migration";

const projections = [
  ["economic_sale_lines", "active, final_price"],
  [
    "credit_origins",
    "initial_amount, remaining_amount, purchased_amount, withdrawn_amount, benefit_budget, benefit_applied, benefit_removed",
  ],
  ["credit_applications", "active, debit, benefit, benefit_removed"],
  ["economic_line_complements", "amount"],
  [
    "economic_cash_movements",
    "active, amount, method, destination_method, concept",
  ],
  ["withdrawal_intents", "supplier_id, amount, method"],
] as const;

export const correctionsMigration: Migration = {
  async up(db) {
    await sql`
      ALTER TABLE credit_applications ADD COLUMN active boolean NOT NULL DEFAULT true,
        DROP CONSTRAINT credit_applications_debit_check,
        ADD CONSTRAINT credit_applications_positive CHECK (debit >= 0 AND (debit > 0 OR (sale_id IS NOT NULL AND benefit > 0)));
      ALTER TABLE economic_cash_movements ADD COLUMN active boolean NOT NULL DEFAULT true;
      ALTER TABLE economic_corrections ADD COLUMN cash_movement_id uuid REFERENCES economic_cash_movements(id),
        ADD COLUMN kind varchar(16) CHECK (kind IN ('void', 'price', 'exchange', 'opening', 'withdrawal', 'cash', 'blocked')),
        DROP CONSTRAINT economic_corrections_check,
        ADD CONSTRAINT economic_corrections_source CHECK
          (num_nonnulls(sale_line_id, withdrawal_id, opening_entry_id, cash_movement_id) = 1);
      CREATE INDEX f07_sale_history ON economic_corrections(sale_line_id, recorded_at DESC) WHERE sale_line_id IS NOT NULL;
      CREATE INDEX f07_withdrawal_history ON economic_corrections(withdrawal_id, recorded_at DESC) WHERE withdrawal_id IS NOT NULL;
      CREATE INDEX f07_opening_history ON economic_corrections(opening_entry_id, recorded_at DESC) WHERE opening_entry_id IS NOT NULL;
      CREATE INDEX f07_cash_history ON economic_corrections(cash_movement_id, recorded_at DESC) WHERE cash_movement_id IS NOT NULL;
      CREATE POLICY f07_history_read ON economic_corrections FOR SELECT USING (current_user = 'f02_app');
      CREATE POLICY f07_history_append ON economic_corrections FOR INSERT WITH CHECK (current_user = 'f02_app');
      CREATE POLICY f07_reversals_read ON economic_line_reversals FOR SELECT USING (current_user = 'f02_app');
      CREATE POLICY f07_reversals_append ON economic_line_reversals FOR INSERT WITH CHECK (current_user = 'f02_app');
      CREATE POLICY f07_key_access ON idempotency_records
        USING (current_user = 'f02_app' AND scope LIKE 'f07:%')
        WITH CHECK (current_user = 'f02_app' AND scope LIKE 'f07:%');
      CREATE FUNCTION f07_preserve_terminal_withdrawal() RETURNS trigger LANGUAGE plpgsql AS $body$
      BEGIN
        IF OLD.status = 'confirmed' AND (
          NEW.status IS DISTINCT FROM OLD.status OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
          OR NEW.resolved_by_staff_id IS DISTINCT FROM OLD.resolved_by_staff_id
        ) THEN
          RAISE EXCEPTION 'F07 preserves the physical confirmation of the withdrawal' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END;
      $body$;
      CREATE TRIGGER f07_terminal_withdrawal BEFORE UPDATE ON withdrawal_intents
        FOR EACH ROW EXECUTE FUNCTION f07_preserve_terminal_withdrawal();
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          GRANT SELECT, INSERT ON economic_corrections, economic_line_reversals TO f02_app;
          GRANT SELECT (source_reference) ON opening_balance_entries TO f02_app;
        END IF;
      END $$;
      UPDATE system_schema_state SET schema_version = '010_f07_corrections', applied_at = now() WHERE singleton_id = 1;
    `.execute(db);
    for (const [table, columns] of projections) {
      const scope =
        table === "withdrawal_intents" ? sql`AND status = 'confirmed'` : sql``;
      await sql`CREATE POLICY f07_projection_update ON ${sql.id(table)} FOR UPDATE
        USING (current_user = 'f02_app' ${scope}) WITH CHECK (current_user = 'f02_app' ${scope})`.execute(
        db,
      );
      await sql`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
        GRANT UPDATE (${sql.raw(columns)}) ON ${sql.id(table)} TO f02_app;
      END IF; END $$`.execute(db);
    }
  },
  async down(db) {
    await sql`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM economic_corrections WHERE kind IS NOT NULL)
        OR EXISTS (SELECT 1 FROM idempotency_records WHERE scope LIKE 'f07:%') THEN
        RAISE EXCEPTION 'F07 contains economic correction history';
      END IF;
    END $$`.execute(db);
    for (const [table, columns] of [
      ["economic_sale_lines", "active, final_price"],
      ["credit_origins", "initial_amount, benefit_budget"],
      ["credit_applications", "active, debit, benefit, benefit_removed"],
      ["economic_line_complements", "amount"],
      [
        "economic_cash_movements",
        "active, amount, method, destination_method, concept",
      ],
      ["withdrawal_intents", "supplier_id, amount, method"],
    ] as const) {
      await sql`DROP POLICY f07_projection_update ON ${sql.id(table)}`.execute(
        db,
      );
      await sql`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
        REVOKE UPDATE (${sql.raw(columns)}) ON ${sql.id(table)} FROM f02_app;
      END IF; END $$`.execute(db);
    }
    await sql`
      DROP POLICY f07_history_read ON economic_corrections;
      DROP POLICY f07_history_append ON economic_corrections;
      DROP POLICY f07_reversals_read ON economic_line_reversals;
      DROP POLICY f07_reversals_append ON economic_line_reversals;
      DROP POLICY f07_key_access ON idempotency_records;
      DROP TRIGGER IF EXISTS f07_terminal_withdrawal ON withdrawal_intents;
      DROP FUNCTION IF EXISTS f07_preserve_terminal_withdrawal();
      DROP INDEX f07_sale_history, f07_withdrawal_history, f07_opening_history, f07_cash_history;
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          REVOKE SELECT, INSERT ON economic_corrections, economic_line_reversals FROM f02_app;
          REVOKE SELECT (source_reference) ON opening_balance_entries FROM f02_app;
        END IF;
      END $$;
      ALTER TABLE economic_corrections DROP CONSTRAINT economic_corrections_source, DROP COLUMN cash_movement_id,
        DROP COLUMN kind, ADD CHECK (num_nonnulls(sale_line_id, withdrawal_id, opening_entry_id) = 1);
      ALTER TABLE credit_applications DROP CONSTRAINT credit_applications_positive, DROP COLUMN active,
        ADD CONSTRAINT credit_applications_debit_check CHECK (debit > 0);
      ALTER TABLE economic_cash_movements DROP COLUMN active;
      UPDATE system_schema_state SET schema_version = '009_f06_withdrawal_history', applied_at = now() WHERE singleton_id = 1;
    `.execute(db);
  },
};
