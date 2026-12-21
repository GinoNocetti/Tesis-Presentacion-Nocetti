import { sql } from "kysely";
import type { Migration } from "kysely/migration";
import { f02EmployeeCapabilities } from "./f02-security.js";

const previous = [
  ...f02EmployeeCapabilities,
  "cash.opening.manage",
  "balances.opening.manage",
  "cash.transfer.manage",
];
const allowed = (capabilities: readonly string[]) =>
  sql`ARRAY[${sql.join(capabilities.map((name) => sql.lit(name)))}]::text[]`;

export const ordersMigration: Migration = {
  async up(db) {
    await sql`
      ALTER TABLE staff_accounts DROP CONSTRAINT staff_accounts_capabilities_are_employee_assignable;
      ALTER TABLE staff_accounts ADD CONSTRAINT staff_accounts_capabilities_are_employee_assignable
        CHECK (capabilities <@ ${allowed([...previous, "orders.manage"])});
      CREATE TABLE digital_orders (
        id uuid PRIMARY KEY,
        code text UNIQUE NOT NULL CHECK (code ~ '^P-[A-F0-9]{12}$'),
        attempt_hash text UNIQUE NOT NULL CHECK (length(attempt_hash) = 64),
        request_hash text NOT NULL CHECK (length(request_hash) = 64),
        customer_name text NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 120),
        customer_email text NOT NULL CHECK (length(customer_email) BETWEEN 3 AND 254),
        total_cents bigint NOT NULL CHECK (total_cents >= 0),
        mail_id uuid NOT NULL UNIQUE REFERENCES outbox_messages(id),
        created_at timestamptz NOT NULL,
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'discarded')),
        sale_id uuid UNIQUE REFERENCES economic_sales(id),
        closed_at timestamptz,
        closed_by uuid REFERENCES staff_accounts(id),
        CHECK ((status = 'completed') = (sale_id IS NOT NULL)),
        CHECK ((status = 'pending' AND closed_at IS NULL AND closed_by IS NULL)
          OR (status <> 'pending' AND closed_at IS NOT NULL AND closed_by IS NOT NULL))
      );
      CREATE INDEX digital_orders_recency_idx ON digital_orders (created_at DESC, id DESC);
      CREATE INDEX digital_orders_status_idx ON digital_orders (status, created_at DESC, id DESC);
      CREATE INDEX digital_orders_email_rate_idx ON digital_orders (lower(customer_email), created_at);
      CREATE INDEX f11_outbox_pending_mail ON outbox_messages (available_at, id)
        WHERE message_type = 'orders.confirmation.v1' AND status = 'pending';
      CREATE TABLE digital_order_lines (
        order_id uuid NOT NULL REFERENCES digital_orders(id),
        ordinal integer NOT NULL CHECK (ordinal BETWEEN 0 AND 49),
        item_id uuid NOT NULL REFERENCES inventory_items(id),
        item_code text NOT NULL,
        item_name text NOT NULL,
        informed_cents integer NOT NULL CHECK (informed_cents >= 0),
        PRIMARY KEY (order_id, ordinal),
        UNIQUE (order_id, item_id),
        UNIQUE (order_id, item_code)
      );
    `.execute(db);
  },
  async down(db) {
    await sql`
      DROP INDEX f11_outbox_pending_mail;
      DROP TABLE digital_order_lines;
      DROP TABLE digital_orders;
      DELETE FROM outbox_messages WHERE message_type = 'orders.confirmation.v1';
      UPDATE staff_accounts SET capabilities = array_remove(capabilities, 'orders.manage')
        WHERE 'orders.manage' = ANY(capabilities);
      ALTER TABLE staff_accounts DROP CONSTRAINT staff_accounts_capabilities_are_employee_assignable;
      ALTER TABLE staff_accounts ADD CONSTRAINT staff_accounts_capabilities_are_employee_assignable
        CHECK (capabilities <@ ${allowed(previous)});
    `.execute(db);
  },
};
