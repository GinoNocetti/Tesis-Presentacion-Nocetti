import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DatabaseSchema } from "../types.js";
import { f02EmployeeCapabilities } from "./f02-security.js";

const migrationName = "006_f04_economics";
const staffConstraint = "staff_accounts_capabilities_are_employee_assignable";
const economicTables = [
  "economic_conditions",
  "opening_fund",
  "opening_balance_batches",
  "opening_balance_entries",
  "economic_sales",
  "economic_sale_lines",
  "credit_origins",
  "economic_sale_funding",
  "economic_line_complements",
  "withdrawal_intents",
  "credit_applications",
  "economic_financing_cells",
  "economic_cash_movements",
  "economic_corrections",
  "economic_line_reversals",
] as const;

async function setStaffCapabilities(
  database: Kysely<DatabaseSchema>,
  names: readonly string[],
) {
  await sql`ALTER TABLE staff_accounts DROP CONSTRAINT ${sql.id(staffConstraint)}`.execute(
    database,
  );
  await database.schema
    .alterTable("staff_accounts")
    .addCheckConstraint(
      staffConstraint,
      sql`capabilities <@ ARRAY[${sql.join(names.map((name) => sql.lit(name)))}]::text[]`,
    )
    .execute();
}

export const economicsMigration: Migration = {
  async up(database: Kysely<DatabaseSchema>) {
    await setStaffCapabilities(database, [
      ...f02EmployeeCapabilities,
      "cash.opening.manage",
      "balances.opening.manage",
    ]);
    await sql`
      CREATE DOMAIN economic_money AS numeric(18,2)
        CHECK (VALUE BETWEEN 0 AND 9999999999999999.99);
      CREATE TABLE economic_conditions (
        version integer PRIMARY KEY CHECK (version > 0),
        monetary_supplier_bps integer NOT NULL CHECK (monetary_supplier_bps BETWEEN 1 AND 10000),
        reinvestment_supplier_bps integer NOT NULL CHECK (
          reinvestment_supplier_bps BETWEEN monetary_supplier_bps AND 10000
        ),
        algorithm varchar(32) NOT NULL CHECK (algorithm = 'f00-budget-v2'),
        effective_at timestamptz NOT NULL,
        actor_staff_id uuid REFERENCES staff_accounts(id),
        CHECK ((version = 1) = (actor_staff_id IS NULL))
      );

      INSERT INTO economic_conditions VALUES (1, 5000, 6000, 'f00-budget-v2', clock_timestamp(), NULL);

      CREATE TABLE opening_fund (
        singleton_id smallint PRIMARY KEY CHECK (singleton_id = 1),
        cash economic_money NOT NULL CHECK (cash >= 0),
        transfer economic_money NOT NULL CHECK (transfer >= 0),
        recorded_at timestamptz NOT NULL,
        actor_staff_id uuid NOT NULL REFERENCES staff_accounts(id),
        CHECK (cash + transfer <= 9999999999999999.99)
      );

      CREATE TABLE opening_balance_batches (
        id uuid PRIMARY KEY,
        source_key varchar(96) NOT NULL UNIQUE CHECK (length(trim(source_key)) > 0),
        actor_staff_id uuid NOT NULL REFERENCES staff_accounts(id),
        recorded_at timestamptz NOT NULL
      );

      CREATE TABLE opening_balance_entries (
        id uuid PRIMARY KEY,
        batch_id uuid NOT NULL REFERENCES opening_balance_batches(id),
        supplier_id uuid NOT NULL REFERENCES suppliers(id),
        source_reference varchar(96) NOT NULL CHECK (length(trim(source_reference)) > 0),
        amount economic_money CHECK (amount >= 0),
        UNIQUE (batch_id, source_reference),
        UNIQUE (batch_id, supplier_id),
        UNIQUE (id, supplier_id)
      );

      CREATE UNIQUE INDEX opening_balance_once_per_supplier
        ON opening_balance_entries (supplier_id) WHERE amount IS NOT NULL;

      CREATE TABLE economic_sales (
        id uuid PRIMARY KEY,
        actor_staff_id uuid NOT NULL REFERENCES staff_accounts(id),
        registered_at timestamptz NOT NULL,
        conditions_version integer NOT NULL REFERENCES economic_conditions(version),
        buyer_supplier_id uuid REFERENCES suppliers(id)
      );

      ALTER TABLE inventory_items ADD CONSTRAINT inventory_item_and_supplier_unique UNIQUE (id, supplier_id);

      CREATE TABLE economic_sale_lines (
        id uuid PRIMARY KEY,
        sale_id uuid NOT NULL REFERENCES economic_sales(id),
        ordinal integer NOT NULL CHECK (ordinal > 0),
        item_id uuid NOT NULL,
        supplier_id uuid NOT NULL REFERENCES suppliers(id),
        FOREIGN KEY (item_id, supplier_id) REFERENCES inventory_items(id, supplier_id),
        base_price economic_money NOT NULL CHECK (base_price >= 0),
        discount_bps integer NOT NULL CHECK (discount_bps BETWEEN 0 AND 10000),
        campaign_id uuid REFERENCES price_campaigns(id),
        final_price economic_money NOT NULL CHECK (final_price BETWEEN 0 AND base_price),
        active boolean NOT NULL DEFAULT true,
        UNIQUE (sale_id, ordinal),
        UNIQUE (id, sale_id),
        UNIQUE (id, supplier_id)
      );

      CREATE UNIQUE INDEX economic_single_active_sale_per_item
        ON economic_sale_lines (item_id) WHERE active;

      CREATE TABLE credit_origins (
        id uuid PRIMARY KEY,
        fifo_ordinal bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
        supplier_id uuid NOT NULL REFERENCES suppliers(id),
        sale_line_id uuid UNIQUE,
        opening_entry_id uuid UNIQUE,
        FOREIGN KEY (sale_line_id, supplier_id) REFERENCES economic_sale_lines(id, supplier_id),
        FOREIGN KEY (opening_entry_id, supplier_id) REFERENCES opening_balance_entries(id, supplier_id),
        factor_numerator integer NOT NULL,
        factor_denominator integer NOT NULL,
        initial_amount economic_money NOT NULL CHECK (initial_amount >= 0),
        remaining_amount economic_money NOT NULL CHECK (remaining_amount >= 0),
        purchased_amount economic_money NOT NULL DEFAULT 0 CHECK (purchased_amount >= 0),
        withdrawn_amount economic_money NOT NULL DEFAULT 0 CHECK (withdrawn_amount >= 0),
        benefit_budget economic_money NOT NULL CHECK (benefit_budget >= 0),
        benefit_applied economic_money NOT NULL DEFAULT 0 CHECK (benefit_applied >= 0),
        benefit_removed economic_money NOT NULL DEFAULT 0 CHECK (benefit_removed >= 0),
        withdrawal_at timestamptz,
        CHECK (num_nonnulls(sale_line_id, opening_entry_id) = 1),
        CHECK ((sale_line_id IS NOT NULL) = (withdrawal_at IS NOT NULL)),
        CHECK (factor_denominator BETWEEN 1 AND 10000 AND factor_numerator BETWEEN factor_denominator AND 10000),
        CHECK (sale_line_id IS NOT NULL OR (factor_numerator = 1 AND factor_denominator = 1 AND benefit_budget = 0)),
        CHECK (initial_amount = remaining_amount + purchased_amount + withdrawn_amount),
        CHECK (benefit_applied + benefit_removed <= benefit_budget)
      );

      CREATE INDEX credit_origins_by_supplier_fifo ON credit_origins (supplier_id, fifo_ordinal)
        WHERE remaining_amount > 0;

      CREATE TABLE economic_sale_funding (
        sale_id uuid PRIMARY KEY REFERENCES economic_sales(id),
        algorithm varchar(32) NOT NULL CHECK (algorithm = 'f00-budget-v2'),
        external_amount economic_money NOT NULL CHECK (external_amount >= 0),
        external_method varchar(16) CHECK (external_method IN ('cash', 'transfer')),
        CHECK ((external_amount = 0) = (external_method IS NULL))
      );

      CREATE TABLE economic_line_complements (
        line_id uuid PRIMARY KEY,
        sale_id uuid NOT NULL REFERENCES economic_sale_funding(sale_id),
        amount economic_money NOT NULL CHECK (amount >= 0),
        FOREIGN KEY (line_id, sale_id) REFERENCES economic_sale_lines(id, sale_id)
      );

      CREATE TABLE withdrawal_intents (
        id uuid PRIMARY KEY,
        supplier_id uuid NOT NULL REFERENCES suppliers(id),
        actor_staff_id uuid NOT NULL REFERENCES staff_accounts(id),
        amount economic_money NOT NULL CHECK (amount > 0),
        method varchar(16) NOT NULL CHECK (method IN ('cash', 'transfer')),
        status varchar(16) NOT NULL CHECK (status IN ('protected', 'uncertain', 'confirmed', 'cancelled')),
        prepared_at timestamptz NOT NULL,
        resolved_at timestamptz,
        resolved_by_staff_id uuid REFERENCES staff_accounts(id),
        CHECK ((status IN ('confirmed', 'cancelled')) = (resolved_at IS NOT NULL)),
        CHECK ((resolved_at IS NULL) = (resolved_by_staff_id IS NULL))
      );

      CREATE UNIQUE INDEX economic_single_protected_withdrawal
        ON withdrawal_intents (supplier_id) WHERE status IN ('protected', 'uncertain');

      CREATE TABLE credit_applications (
        id uuid PRIMARY KEY,
        origin_id uuid NOT NULL REFERENCES credit_origins(id),
        sale_id uuid REFERENCES economic_sale_funding(sale_id),
        withdrawal_id uuid REFERENCES withdrawal_intents(id),
        debit economic_money NOT NULL CHECK (debit > 0),
        benefit economic_money NOT NULL CHECK (benefit >= 0),
        benefit_removed economic_money NOT NULL CHECK (benefit_removed >= 0),
        CHECK (num_nonnulls(sale_id, withdrawal_id) = 1),
        CHECK ((sale_id IS NULL OR benefit_removed = 0) AND (withdrawal_id IS NULL OR benefit = 0)),
        UNIQUE (sale_id, origin_id),
        UNIQUE (withdrawal_id, origin_id),
        UNIQUE (id, sale_id)
      );
      CREATE INDEX credit_applications_by_origin ON credit_applications (origin_id);

      CREATE TABLE economic_financing_cells (
        application_id uuid NOT NULL,
        line_id uuid NOT NULL,
        sale_id uuid NOT NULL,
        debit economic_money NOT NULL CHECK (debit >= 0),
        benefit economic_money NOT NULL CHECK (benefit >= 0),
        PRIMARY KEY (application_id, line_id),
        FOREIGN KEY (application_id, sale_id) REFERENCES credit_applications(id, sale_id),
        FOREIGN KEY (line_id, sale_id) REFERENCES economic_sale_lines(id, sale_id),
        CHECK (debit > 0 OR benefit > 0)
      );

      CREATE TABLE economic_cash_movements (
        id uuid PRIMARY KEY,
        sale_id uuid UNIQUE REFERENCES economic_sale_funding(sale_id),
        withdrawal_id uuid UNIQUE REFERENCES withdrawal_intents(id),
        amount economic_money NOT NULL CHECK (amount > 0),
        method varchar(16) NOT NULL CHECK (method IN ('cash', 'transfer')),
        recorded_at timestamptz NOT NULL,
        actor_staff_id uuid NOT NULL REFERENCES staff_accounts(id),
        CHECK (num_nonnulls(sale_id, withdrawal_id) = 1)
      );

      CREATE TABLE economic_corrections (
        id uuid PRIMARY KEY,
        sale_line_id uuid REFERENCES economic_sale_lines(id),
        withdrawal_id uuid REFERENCES withdrawal_intents(id),
        opening_entry_id uuid REFERENCES opening_balance_entries(id),
        supersedes_id uuid UNIQUE REFERENCES economic_corrections(id),
        reason varchar(500) NOT NULL CHECK (length(trim(reason)) > 0),
        before_state jsonb NOT NULL,
        after_state jsonb NOT NULL,
        recorded_at timestamptz NOT NULL,
        actor_staff_id uuid NOT NULL REFERENCES staff_accounts(id),
        CHECK (num_nonnulls(sale_line_id, withdrawal_id, opening_entry_id) = 1),
        UNIQUE (id, sale_line_id)
      );

      CREATE TABLE economic_line_reversals (
        line_id uuid PRIMARY KEY,
        correction_id uuid NOT NULL,
        FOREIGN KEY (correction_id, line_id) REFERENCES economic_corrections(id, sale_line_id)
      );
    `.execute(database);
    for (const table of economicTables) {
      await sql`ALTER TABLE ${sql.id(table)} ENABLE ROW LEVEL SECURITY`.execute(
        database,
      );
    }
    await sql`
      CREATE POLICY economic_conditions_app_access ON economic_conditions
        USING (current_user = 'f02_app') WITH CHECK (current_user = 'f02_app');
      CREATE POLICY opening_fund_app_access ON opening_fund
        USING (current_user = 'f02_app') WITH CHECK (current_user = 'f02_app');
      ALTER TABLE idempotency_records ENABLE ROW LEVEL SECURITY;
      CREATE POLICY economic_idempotency_app_access ON idempotency_records
        USING (current_user = 'f02_app' AND scope LIKE 'f04:%')
        WITH CHECK (current_user = 'f02_app' AND scope LIKE 'f04:%');
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          GRANT SELECT, INSERT ON economic_conditions, opening_fund, idempotency_records TO f02_app;
        END IF;
      END $$;
    `.execute(database);
    await database
      .updateTable("system_schema_state")
      .set({ schema_version: migrationName, applied_at: new Date() })
      .where("singleton_id", "=", 1)
      .execute();
  },

  async down(database: Kysely<DatabaseSchema>) {
    // Refuse to drop anything once this migration contains economic history.
    await sql`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM economic_conditions WHERE version > 1)
          OR EXISTS (SELECT 1 FROM opening_fund)
          OR EXISTS (SELECT 1 FROM opening_balance_batches)
          OR EXISTS (SELECT 1 FROM economic_sales)
          OR EXISTS (SELECT 1 FROM withdrawal_intents)
          OR EXISTS (SELECT 1 FROM staff_accounts WHERE capabilities &&
            ARRAY['cash.opening.manage', 'balances.opening.manage']::text[])
        THEN RAISE EXCEPTION 'F04 contains history or assigned permissions'; END IF;
      END $$;

      DROP TABLE economic_line_reversals, economic_corrections, economic_cash_movements,
        economic_financing_cells, credit_applications, withdrawal_intents, economic_line_complements,
        economic_sale_funding, credit_origins, economic_sale_lines, economic_sales,
        opening_balance_entries, opening_balance_batches, opening_fund, economic_conditions;
      DROP DOMAIN economic_money;
      ALTER TABLE inventory_items DROP CONSTRAINT inventory_item_and_supplier_unique;
      DROP POLICY economic_idempotency_app_access ON idempotency_records;
      ALTER TABLE idempotency_records DISABLE ROW LEVEL SECURITY;
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          REVOKE SELECT, INSERT ON idempotency_records FROM f02_app;
        END IF;
      END $$;
    `.execute(database);
    await setStaffCapabilities(database, f02EmployeeCapabilities);
    await database
      .updateTable("system_schema_state")
      .set({
        schema_version: "005_f03_inventory_product_name",
        applied_at: new Date(),
      })
      .where("singleton_id", "=", 1)
      .execute();
  },
};
