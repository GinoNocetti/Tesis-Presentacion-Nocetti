import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DatabaseSchema } from "../types.js";

// Historical capability set. Later phases extend the constraint in a migration.
export const f02EmployeeCapabilities = [
  "suppliers.read",
  "inventory.manage",
  "sales.manage",
  "supplierPayout.manage",
  "supplierBalance.adjust",
  "supplierAccount.read",
  "supplierAccount.statement",
  "campaigns.manage",
  "priceList.manage",
  "catalog.manage",
  "providerLinks.manage",
  "cash.read",
  "cash.expense.manage",
  "cash.contribution.manage",
] as const;
const employeeCapabilitiesConstraint = sql`ARRAY[${sql.join(f02EmployeeCapabilities.map((name) => sql.lit(name)))}]::text[]`;

export const securityMigration: Migration = {
  async up(database: Kysely<DatabaseSchema>): Promise<void> {
    await database.schema
      .alterTable("outbox_messages")
      .addCheckConstraint(
        "outbox_leased_requires_expiry",
        sql`status <> 'leased' OR lease_until IS NOT NULL`,
      )
      .execute();

    await database.schema
      .createTable("staff_accounts")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("firebase_uid", "varchar(128)", (column) => column.notNull())
      .addColumn("email", "varchar(320)", (column) => column.notNull())
      .addColumn("email_normalized", "varchar(320)", (column) =>
        column.notNull(),
      )
      .addColumn("display_name", "varchar(120)")
      .addColumn("role", "varchar(16)", (column) => column.notNull())
      .addColumn("is_enabled", "boolean", (column) =>
        column.notNull().defaultTo(true),
      )
      .addColumn("capabilities", sql`text[]`, (column) =>
        column.notNull().defaultTo(sql`ARRAY[]::text[]`),
      )
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("created_by_staff_id", "uuid", (column) =>
        column.references("staff_accounts.id").onDelete("restrict"),
      )
      .addColumn("updated_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("updated_by_staff_id", "uuid", (column) =>
        column.references("staff_accounts.id").onDelete("restrict"),
      )
      .addUniqueConstraint("staff_accounts_firebase_uid_unique", [
        "firebase_uid",
      ])
      .addUniqueConstraint("staff_accounts_email_normalized_unique", [
        "email_normalized",
      ])
      .addCheckConstraint(
        "staff_accounts_email_normalized_matches",
        sql`email_normalized = lower(email)`,
      )
      .addCheckConstraint(
        "staff_accounts_identity_values_not_empty",
        sql`length(trim(firebase_uid)) > 0 AND length(trim(email)) > 0`,
      )
      .addCheckConstraint(
        "staff_accounts_role_valid",
        sql`role IN ('socia', 'empleada')`,
      )
      .addCheckConstraint(
        "staff_accounts_capabilities_are_employee_assignable",
        sql`capabilities <@ ${employeeCapabilitiesConstraint}`,
      )
      .addCheckConstraint(
        "staff_accounts_socia_capabilities_empty",
        sql`role = 'empleada' OR cardinality(capabilities) = 0`,
      )
      .execute();

    await database.schema
      .createTable("admin_sessions")
      .addColumn("session_token_hash", "char(64)", (column) =>
        column.primaryKey(),
      )
      .addColumn("staff_id", "uuid", (column) =>
        column.notNull().references("staff_accounts.id").onDelete("restrict"),
      )
      .addColumn("firebase_auth_time", "timestamptz", (column) =>
        column.notNull(),
      )
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("last_active_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("firebase_checked_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("expires_at", "timestamptz", (column) => column.notNull())
      .addColumn("revoked_at", "timestamptz")
      .addCheckConstraint(
        "admin_sessions_expiry_after_creation",
        sql`expires_at > created_at`,
      )
      .addCheckConstraint(
        "admin_sessions_activity_between_creation_and_expiry",
        sql`last_active_at >= created_at AND last_active_at <= expires_at`,
      )
      .execute();
    await database.schema
      .createIndex("admin_sessions_staff_active_idx")
      .on("admin_sessions")
      .columns(["staff_id", "revoked_at", "expires_at"])
      .execute();

    await database.schema
      .createTable("staff_audit_events")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("actor_staff_id", "uuid", (column) =>
        column.references("staff_accounts.id").onDelete("set null"),
      )
      .addColumn("target_staff_id", "uuid", (column) =>
        column.notNull().references("staff_accounts.id").onDelete("restrict"),
      )
      .addColumn("action", "varchar(16)", (column) => column.notNull())
      .addColumn("before_state", "jsonb")
      .addColumn("after_state", "jsonb", (column) => column.notNull())
      .addColumn("request_id", "uuid")
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addCheckConstraint(
        "staff_audit_events_action_valid",
        sql`action IN ('created', 'updated', 'enabled', 'disabled')`,
      )
      .execute();
    await database.schema
      .createIndex("staff_audit_events_target_created_idx")
      .on("staff_audit_events")
      .columns(["target_staff_id", "created_at"])
      .execute();

    await database
      .updateTable("system_schema_state")
      .set({ schema_version: "002_f02_security", applied_at: new Date() })
      .where("singleton_id", "=", 1)
      .execute();
  },

  async down(database: Kysely<DatabaseSchema>): Promise<void> {
    await database.schema
      .alterTable("outbox_messages")
      .dropConstraint("outbox_leased_requires_expiry")
      .execute();
    await database.schema.dropTable("staff_audit_events").execute();
    await database.schema.dropTable("admin_sessions").execute();
    await database.schema.dropTable("staff_accounts").execute();
    await database
      .updateTable("system_schema_state")
      .set({ schema_version: "001_f01_foundation", applied_at: new Date() })
      .where("singleton_id", "=", 1)
      .execute();
  },
};
