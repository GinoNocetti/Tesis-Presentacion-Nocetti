import { sql } from "kysely";
import type { Migration } from "kysely/migration";
import { f02EmployeeCapabilities } from "./f02-security.js";

const allowed = (extra: readonly string[]) =>
  sql`ARRAY[${sql.join([...f02EmployeeCapabilities, ...extra].map((name) => sql.lit(name)))}]::text[]`;

export const withdrawalsCashMigration: Migration = {
  async up(db) {
    await sql`
      ALTER TABLE staff_accounts DROP CONSTRAINT staff_accounts_capabilities_are_employee_assignable;
      ALTER TABLE staff_accounts ADD CONSTRAINT staff_accounts_capabilities_are_employee_assignable
        CHECK (capabilities <@ ${allowed(["cash.opening.manage", "balances.opening.manage", "cash.transfer.manage"])});
      ALTER TABLE withdrawal_intents ADD COLUMN delivery_until timestamptz
        CHECK (delivery_until > prepared_at),
        ADD COLUMN allocation_hash text CHECK (length(allocation_hash) = 64);
      CREATE TABLE withdrawal_events (
        id uuid PRIMARY KEY,
        intent_id uuid NOT NULL REFERENCES withdrawal_intents(id),
        actor_staff_id uuid NOT NULL REFERENCES staff_accounts(id),
        action text NOT NULL CHECK (action IN ('prepared','delivered','not-delivered','uncertain','contradiction')),
        note text CHECK (length(note) BETWEEN 1 AND 240),
        recorded_at timestamptz NOT NULL
      );
      CREATE INDEX withdrawal_events_intent_idx ON withdrawal_events(intent_id, recorded_at, id);
      CREATE INDEX withdrawal_intents_account_history_idx ON withdrawal_intents(supplier_id, prepared_at DESC, id DESC);
      ALTER TABLE withdrawal_events ENABLE ROW LEVEL SECURITY;
      ALTER TABLE economic_cash_movements
        DROP CONSTRAINT economic_cash_movements_check,
        ADD COLUMN direct_kind text,
        ADD COLUMN destination_method text,
        ADD COLUMN concept text,
        ADD COLUMN partner_staff_id uuid REFERENCES staff_accounts(id),
        ADD COLUMN partner_name text,
        ADD CONSTRAINT cash_movement_one_origin CHECK (num_nonnulls(sale_id, withdrawal_id, direct_kind) = 1),
        ADD CONSTRAINT cash_direct_kind_valid CHECK (direct_kind IN ('expense','contribution','partner-payout','internal-transfer')),
        ADD CONSTRAINT cash_destination_valid CHECK (destination_method IN ('cash','transfer') AND destination_method <> method),
        ADD CONSTRAINT cash_direct_fields_match CHECK (
          ((direct_kind IS NOT DISTINCT FROM 'expense') = (concept IS NOT NULL)) AND
          ((direct_kind IS NOT DISTINCT FROM 'internal-transfer') = (destination_method IS NOT NULL)) AND
          ((coalesce(direct_kind IN ('contribution','partner-payout'), false)) = (partner_staff_id IS NOT NULL)) AND
          ((partner_staff_id IS NULL) = (partner_name IS NULL)) AND
          (concept IS NULL OR length(trim(concept)) BETWEEN 1 AND 240)
        );
      CREATE POLICY f06_intent_insert ON withdrawal_intents FOR INSERT
        WITH CHECK (current_user = 'f02_app' AND status = 'protected' AND delivery_until IS NOT NULL AND allocation_hash IS NOT NULL);
      CREATE POLICY f06_intent_update ON withdrawal_intents FOR UPDATE
        USING (current_user = 'f02_app' AND status IN ('protected','uncertain'))
        WITH CHECK (current_user = 'f02_app' AND status IN ('uncertain','confirmed','cancelled'));
      CREATE POLICY f06_event_insert ON withdrawal_events FOR INSERT
        WITH CHECK (current_user = 'f02_app');
      CREATE POLICY f06_application_insert ON credit_applications FOR INSERT
        WITH CHECK (current_user = 'f02_app' AND withdrawal_id IS NOT NULL AND sale_id IS NULL);
      CREATE POLICY f06_cash_insert ON economic_cash_movements FOR INSERT
        WITH CHECK (current_user = 'f02_app' AND sale_id IS NULL AND (withdrawal_id IS NOT NULL OR direct_kind IS NOT NULL));
      CREATE POLICY f06_idempotency ON idempotency_records
        USING (current_user = 'f02_app' AND scope LIKE 'f06:%')
        WITH CHECK (current_user = 'f02_app' AND scope LIKE 'f06:%');
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          GRANT SELECT (actor_staff_id, amount, method, prepared_at, resolved_by_staff_id, delivery_until, allocation_hash),
            INSERT, UPDATE (status, resolved_at, resolved_by_staff_id) ON withdrawal_intents TO f02_app;
          GRANT INSERT ON withdrawal_events TO f02_app;
          GRANT UPDATE (withdrawn_amount, benefit_removed) ON credit_origins TO f02_app;
        END IF;
      END $$;
      UPDATE system_schema_state SET schema_version='008_f06_withdrawals_cash', applied_at=now()
        WHERE singleton_id=1
    `.execute(db);
  },
  async down(db) {
    await sql`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM withdrawal_events) OR EXISTS (SELECT 1 FROM economic_cash_movements WHERE direct_kind IS NOT NULL)
          OR EXISTS (SELECT 1 FROM idempotency_records WHERE scope LIKE 'f06:%')
          OR EXISTS (SELECT 1 FROM staff_accounts WHERE 'cash.transfer.manage' = ANY(capabilities)) THEN
          RAISE EXCEPTION 'F06 tiene historia económica o permisos asignados; restaurá una copia anterior si corresponde.';
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          REVOKE SELECT (actor_staff_id, amount, method, prepared_at, resolved_by_staff_id, delivery_until, allocation_hash),
            INSERT, UPDATE (status, resolved_at, resolved_by_staff_id) ON withdrawal_intents FROM f02_app;
          REVOKE UPDATE (withdrawn_amount, benefit_removed) ON credit_origins FROM f02_app;
        END IF;
      END $$;
      DROP POLICY f06_intent_insert ON withdrawal_intents;
      DROP POLICY f06_intent_update ON withdrawal_intents;
      DROP POLICY f06_application_insert ON credit_applications;
      DROP POLICY f06_cash_insert ON economic_cash_movements;
      DROP POLICY f06_idempotency ON idempotency_records;
      DROP TABLE withdrawal_events;
      DROP INDEX withdrawal_intents_account_history_idx;
      ALTER TABLE withdrawal_intents DROP COLUMN delivery_until, DROP COLUMN allocation_hash;
      ALTER TABLE economic_cash_movements DROP CONSTRAINT cash_movement_one_origin,
        DROP COLUMN direct_kind, DROP COLUMN destination_method, DROP COLUMN concept,
        DROP COLUMN partner_staff_id, DROP COLUMN partner_name,
        ADD CONSTRAINT economic_cash_movements_check CHECK (num_nonnulls(sale_id, withdrawal_id) = 1);
      ALTER TABLE staff_accounts DROP CONSTRAINT staff_accounts_capabilities_are_employee_assignable;
      ALTER TABLE staff_accounts ADD CONSTRAINT staff_accounts_capabilities_are_employee_assignable
        CHECK (capabilities <@ ${allowed(["cash.opening.manage", "balances.opening.manage"])});
      UPDATE system_schema_state SET schema_version='007_f05_sales', applied_at=now()
        WHERE singleton_id=1
    `.execute(db);
  },
};
