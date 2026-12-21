import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DatabaseSchema } from "../types.js";

const protectedTables = [
  "suppliers",
  "supplier_history",
  "inventory_categories",
  "inventory_subcategories",
  "inventory_segments",
  "inventory_items",
  "inventory_item_history",
  "inventory_photos",
  "inventory_media_upload_intents",
  "f03_request_deduplication",
  "price_tariffs",
  "price_campaigns",
] as const;

export const operationsMigration: Migration = {
  async up(database: Kysely<DatabaseSchema>): Promise<void> {
    await database.schema
      .createTable("suppliers")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("name", "varchar(160)", (column) => column.notNull())
      .addColumn("name_normalized", "varchar(160)", (column) =>
        column.notNull(),
      )
      .addColumn("email", "varchar(320)")
      .addColumn("phone", "varchar(40)")
      .addColumn("donation_consent", "varchar(8)", (column) =>
        column.notNull().defaultTo("unknown"),
      )
      .addColumn("archived_at", "timestamptz")
      .addColumn("version", "integer", (column) =>
        column.notNull().defaultTo(1),
      )
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("updated_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addCheckConstraint(
        "suppliers_name_not_blank",
        sql`length(trim(name)) > 0 AND name_normalized = lower(trim(name))`,
      )
      .addCheckConstraint(
        "suppliers_donation_consent_valid",
        sql`donation_consent IN ('yes', 'no', 'unknown')`,
      )
      .addCheckConstraint("suppliers_version_positive", sql`version > 0`)
      .execute();
    await database.schema
      .createIndex("suppliers_name_normalized_idx")
      .on("suppliers")
      .column("name_normalized")
      .execute();
    await database.schema
      .createIndex("suppliers_active_updated_idx")
      .on("suppliers")
      .columns(["archived_at", "updated_at"])
      .execute();

    await database.schema
      .createTable("supplier_history")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("supplier_id", "uuid", (column) =>
        column.notNull().references("suppliers.id").onDelete("cascade"),
      )
      .addColumn("actor_staff_id", "uuid", (column) =>
        column.notNull().references("staff_accounts.id").onDelete("restrict"),
      )
      .addColumn("action", "varchar(16)", (column) => column.notNull())
      .addColumn("before_state", "jsonb")
      .addColumn("after_state", "jsonb", (column) => column.notNull())
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addCheckConstraint(
        "supplier_history_action_valid",
        sql`action IN ('created', 'updated', 'archived', 'restored')`,
      )
      .execute();
    await database.schema
      .createIndex("supplier_history_supplier_created_idx")
      .on("supplier_history")
      .columns(["supplier_id", "created_at"])
      .execute();

    await database.schema
      .createTable("inventory_categories")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("name", "varchar(120)", (column) => column.notNull())
      .addColumn("name_normalized", "varchar(120)", (column) =>
        column.notNull(),
      )
      .addColumn("is_active", "boolean", (column) =>
        column.notNull().defaultTo(true),
      )
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("updated_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addCheckConstraint(
        "inventory_categories_name_not_blank",
        sql`length(trim(name)) > 0 AND name_normalized = lower(trim(name))`,
      )
      .addUniqueConstraint("inventory_categories_name_normalized_unique", [
        "name_normalized",
      ])
      .execute();

    await database.schema
      .createTable("inventory_subcategories")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("category_id", "uuid", (column) =>
        column
          .notNull()
          .references("inventory_categories.id")
          .onDelete("restrict"),
      )
      .addColumn("name", "varchar(120)", (column) => column.notNull())
      .addColumn("name_normalized", "varchar(120)", (column) =>
        column.notNull(),
      )
      .addColumn("is_active", "boolean", (column) =>
        column.notNull().defaultTo(true),
      )
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("updated_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addCheckConstraint(
        "inventory_subcategories_name_not_blank",
        sql`length(trim(name)) > 0 AND name_normalized = lower(trim(name))`,
      )
      .addUniqueConstraint("inventory_subcategories_category_name_unique", [
        "category_id",
        "name_normalized",
      ])
      .addUniqueConstraint("inventory_subcategories_id_category_unique", [
        "id",
        "category_id",
      ])
      .execute();

    await database.schema
      .createTable("inventory_segments")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("name", "varchar(120)", (column) => column.notNull())
      .addColumn("name_normalized", "varchar(120)", (column) =>
        column.notNull(),
      )
      .addColumn("is_active", "boolean", (column) =>
        column.notNull().defaultTo(true),
      )
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("updated_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addCheckConstraint(
        "inventory_segments_name_not_blank",
        sql`length(trim(name)) > 0 AND name_normalized = lower(trim(name))`,
      )
      .addUniqueConstraint("inventory_segments_name_normalized_unique", [
        "name_normalized",
      ])
      .execute();

    await sql`CREATE SEQUENCE inventory_item_code_seq AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE`.execute(
      database,
    );
    await database.schema
      .createTable("inventory_items")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("code", "bigint", (column) =>
        column.notNull().defaultTo(sql`nextval('inventory_item_code_seq')`),
      )
      .addColumn("supplier_id", "uuid", (column) =>
        column.notNull().references("suppliers.id").onDelete("restrict"),
      )
      .addColumn("category_id", "uuid", (column) =>
        column.references("inventory_categories.id").onDelete("restrict"),
      )
      .addColumn("subcategory_id", "uuid", (column) =>
        column.references("inventory_subcategories.id").onDelete("restrict"),
      )
      .addColumn("segment_id", "uuid", (column) =>
        column.references("inventory_segments.id").onDelete("restrict"),
      )
      .addColumn("tariff_label", "varchar(80)", (column) => column.notNull())
      .addColumn("color", "varchar(80)")
      .addColumn("size", "varchar(80)")
      .addColumn("brand", "varchar(120)")
      .addColumn("received_on", "date")
      .addColumn("status", "varchar(16)", (column) =>
        column.notNull().defaultTo("available"),
      )
      .addColumn("version", "integer", (column) =>
        column.notNull().defaultTo(1),
      )
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("updated_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addUniqueConstraint("inventory_items_code_unique", ["code"])
      .addForeignKeyConstraint(
        "inventory_items_subcategory_matches_category",
        ["subcategory_id", "category_id"],
        "inventory_subcategories",
        ["id", "category_id"],
        (constraint) => constraint.onDelete("restrict"),
      )
      .addCheckConstraint(
        "inventory_items_status_valid",
        sql`status IN ('available', 'returned', 'donated')`,
      )
      .addCheckConstraint("inventory_items_version_positive", sql`version > 0`)
      .addCheckConstraint(
        "inventory_items_tariff_label_not_blank",
        sql`length(trim(tariff_label)) > 0`,
      )
      .execute();
    await database.schema
      .createIndex("inventory_items_status_created_idx")
      .on("inventory_items")
      .columns(["status", "created_at"])
      .execute();
    await database.schema
      .createIndex("inventory_items_supplier_idx")
      .on("inventory_items")
      .column("supplier_id")
      .execute();
    await database.schema
      .createIndex("inventory_items_received_on_idx")
      .on("inventory_items")
      .column("received_on")
      .execute();

    await database.schema
      .createTable("inventory_item_history")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("inventory_item_id", "uuid", (column) =>
        column.notNull().references("inventory_items.id").onDelete("restrict"),
      )
      .addColumn("actor_staff_id", "uuid", (column) =>
        column.notNull().references("staff_accounts.id").onDelete("restrict"),
      )
      .addColumn("action", "varchar(24)", (column) => column.notNull())
      .addColumn("reason", "varchar(500)")
      .addColumn("before_state", "jsonb")
      .addColumn("after_state", "jsonb", (column) => column.notNull())
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addCheckConstraint(
        "inventory_item_history_action_valid",
        sql`action IN ('received', 'updated', 'returned', 'donated', 'photo_added', 'photo_replaced', 'photo_removed', 'photos_reordered', 'price_override_blocked')`,
      )
      .execute();
    await database.schema
      .createIndex("inventory_item_history_item_created_idx")
      .on("inventory_item_history")
      .columns(["inventory_item_id", "created_at"])
      .execute();

    await database.schema
      .createTable("inventory_photos")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("inventory_item_id", "uuid", (column) =>
        column.notNull().references("inventory_items.id").onDelete("restrict"),
      )
      .addColumn("object_key", "varchar(512)", (column) => column.notNull())
      .addColumn("position", "integer", (column) => column.notNull())
      .addColumn("content_type", "varchar(32)", (column) => column.notNull())
      .addColumn("byte_size", "integer", (column) => column.notNull())
      .addColumn("width", "integer", (column) => column.notNull())
      .addColumn("height", "integer", (column) => column.notNull())
      .addColumn("generation", "varchar(64)")
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addUniqueConstraint("inventory_photos_item_position_unique", [
        "inventory_item_id",
        "position",
      ])
      .addUniqueConstraint("inventory_photos_object_key_unique", ["object_key"])
      .addCheckConstraint(
        "inventory_photos_constraints",
        sql`content_type = 'image/jpeg' AND byte_size BETWEEN 1 AND 10485760 AND width BETWEEN 1 AND 24000 AND height BETWEEN 1 AND 24000 AND position > 0`,
      )
      .execute();
    await database.schema
      .createIndex("inventory_photos_item_position_idx")
      .on("inventory_photos")
      .columns(["inventory_item_id", "position"])
      .execute();

    await database.schema
      .createTable("inventory_media_upload_intents")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("inventory_item_id", "uuid", (column) =>
        column.notNull().references("inventory_items.id").onDelete("restrict"),
      )
      .addColumn("actor_staff_id", "uuid", (column) =>
        column.notNull().references("staff_accounts.id").onDelete("restrict"),
      )
      .addColumn("object_key", "varchar(512)", (column) => column.notNull())
      .addColumn("status", "varchar(24)", (column) =>
        column.notNull().defaultTo("pending"),
      )
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("updated_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addCheckConstraint(
        "inventory_media_upload_intents_status_valid",
        sql`status IN ('pending', 'associated', 'cleanup_pending', 'cleaned')`,
      )
      .addUniqueConstraint("inventory_media_upload_intents_key_unique", [
        "object_key",
      ])
      .execute();
    await database.schema
      .createIndex("inventory_media_upload_intents_pending_idx")
      .on("inventory_media_upload_intents")
      .columns(["status", "created_at"])
      .execute();

    await database.schema
      .createTable("f03_request_deduplication")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("actor_staff_id", "uuid", (column) =>
        column.notNull().references("staff_accounts.id").onDelete("restrict"),
      )
      .addColumn("scope", "varchar(96)", (column) => column.notNull())
      .addColumn("idempotency_key", "varchar(128)", (column) =>
        column.notNull(),
      )
      .addColumn("request_hash", "char(64)", (column) => column.notNull())
      .addColumn("response_body", "jsonb", (column) => column.notNull())
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("expires_at", "timestamptz", (column) => column.notNull())
      .addUniqueConstraint("f03_request_deduplication_scope_key_unique", [
        "actor_staff_id",
        "scope",
        "idempotency_key",
      ])
      .addCheckConstraint(
        "f03_request_deduplication_expiry_valid",
        sql`expires_at > created_at`,
      )
      .execute();
    await database.schema
      .createIndex("f03_request_deduplication_expiry_idx")
      .on("f03_request_deduplication")
      .column("expires_at")
      .execute();

    await database.schema
      .createTable("price_tariffs")
      .addColumn("label", "varchar(80)", (column) => column.primaryKey())
      .addColumn("label_normalized", "varchar(80)", (column) =>
        column.notNull(),
      )
      .addColumn("price_cents", "integer", (column) => column.notNull())
      .addColumn("version", "integer", (column) =>
        column.notNull().defaultTo(1),
      )
      .addColumn("updated_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addUniqueConstraint("price_tariffs_label_normalized_unique", [
        "label_normalized",
      ])
      .addCheckConstraint(
        "price_tariffs_values_valid",
        sql`length(trim(label)) > 0 AND label_normalized = lower(trim(label)) AND price_cents >= 0 AND version > 0`,
      )
      .execute();

    await database.schema
      .createTable("price_campaigns")
      .addColumn("id", "uuid", (column) => column.primaryKey())
      .addColumn("name", "varchar(120)", (column) => column.notNull())
      .addColumn("scope", "varchar(16)", (column) => column.notNull())
      .addColumn("category_id", "uuid", (column) =>
        column.references("inventory_categories.id").onDelete("restrict"),
      )
      .addColumn("segment_id", "uuid", (column) =>
        column.references("inventory_segments.id").onDelete("restrict"),
      )
      .addColumn("percent_basis_points", "integer", (column) =>
        column.notNull(),
      )
      .addColumn("starts_on", "date", (column) => column.notNull())
      .addColumn("ends_on", "date", (column) => column.notNull())
      .addColumn("is_active", "boolean", (column) =>
        column.notNull().defaultTo(true),
      )
      .addColumn("version", "integer", (column) =>
        column.notNull().defaultTo(1),
      )
      .addColumn("created_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addColumn("updated_at", "timestamptz", (column) =>
        column.notNull().defaultTo(sql`now()`),
      )
      .addCheckConstraint(
        "price_campaigns_scope_valid",
        sql`scope IN ('all', 'category', 'segment')`,
      )
      .addCheckConstraint(
        "price_campaigns_scope_target_valid",
        sql`(scope = 'all' AND category_id IS NULL AND segment_id IS NULL) OR (scope = 'category' AND category_id IS NOT NULL AND segment_id IS NULL) OR (scope = 'segment' AND segment_id IS NOT NULL AND category_id IS NULL)`,
      )
      .addCheckConstraint(
        "price_campaigns_values_valid",
        sql`length(trim(name)) > 0 AND percent_basis_points BETWEEN 1 AND 10000 AND ends_on > starts_on AND version > 0`,
      )
      .execute();
    await database.schema
      .createIndex("price_campaigns_dates_active_idx")
      .on("price_campaigns")
      .columns(["is_active", "starts_on", "ends_on"])
      .execute();

    for (const table of protectedTables) {
      await sql
        .raw(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`)
        .execute(database);
      await sql
        .raw(
          `CREATE POLICY ${table}_app_access ON ${table} USING (current_user = 'f02_app') WITH CHECK (current_user = 'f02_app')`,
        )
        .execute(database);
    }

    await sql`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON suppliers, supplier_history, inventory_categories, inventory_subcategories, inventory_segments, inventory_items, inventory_item_history, inventory_photos, inventory_media_upload_intents, f03_request_deduplication, price_tariffs, price_campaigns TO f02_app';
        EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE inventory_item_code_seq TO f02_app';
        EXECUTE 'GRANT INSERT ON outbox_messages TO f02_app';
      END IF;
    END $$`.execute(database);

    await database
      .updateTable("system_schema_state")
      .set({ schema_version: "003_f03_operations", applied_at: new Date() })
      .where("singleton_id", "=", 1)
      .execute();
  },

  async down(database: Kysely<DatabaseSchema>): Promise<void> {
    await sql`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
        EXECUTE 'REVOKE INSERT ON outbox_messages FROM f02_app';
        EXECUTE 'REVOKE ALL PRIVILEGES ON suppliers, supplier_history, inventory_categories, inventory_subcategories, inventory_segments, inventory_items, inventory_item_history, inventory_photos, inventory_media_upload_intents, f03_request_deduplication, price_tariffs, price_campaigns FROM f02_app';
        EXECUTE 'REVOKE ALL PRIVILEGES ON SEQUENCE inventory_item_code_seq FROM f02_app';
      END IF;
    END $$`.execute(database);
    await database.schema.dropTable("price_campaigns").execute();
    await database.schema.dropTable("price_tariffs").execute();
    await database.schema.dropTable("f03_request_deduplication").execute();
    await database.schema.dropTable("inventory_media_upload_intents").execute();
    await database.schema.dropTable("inventory_photos").execute();
    await database.schema.dropTable("inventory_item_history").execute();
    await database.schema.dropTable("inventory_items").execute();
    await sql`DROP SEQUENCE inventory_item_code_seq`.execute(database);
    await database.schema.dropTable("inventory_segments").execute();
    await database.schema.dropTable("inventory_subcategories").execute();
    await database.schema.dropTable("inventory_categories").execute();
    await database.schema.dropTable("supplier_history").execute();
    await database.schema.dropTable("suppliers").execute();
    await database
      .updateTable("system_schema_state")
      .set({ schema_version: "002_f02_security", applied_at: new Date() })
      .where("singleton_id", "=", 1)
      .execute();
  },
};
