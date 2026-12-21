import { sql } from "kysely";
import type { Migration } from "kysely/migration";

export const orderRequestsMigration: Migration = {
  async up(db) {
    await sql`
      ALTER TABLE digital_orders
        ADD COLUMN customer_surname text CHECK (length(customer_surname) BETWEEN 1 AND 120),
        ADD COLUMN customer_dni text CHECK (customer_dni ~ '^[0-9]{7,8}$'),
        ADD CONSTRAINT digital_order_extra_contact_pair CHECK (
          (customer_surname IS NULL) = (customer_dni IS NULL)
        );
      CREATE TABLE digital_order_requests (
        id uuid PRIMARY KEY,
        attempt_hash text NOT NULL UNIQUE CHECK (length(attempt_hash) = 64),
        request_hash text NOT NULL CHECK (length(request_hash) = 64),
        customer_name text CHECK (length(customer_name) BETWEEN 1 AND 120),
        customer_surname text CHECK (length(customer_surname) BETWEEN 1 AND 120),
        customer_dni text CHECK (customer_dni ~ '^[0-9]{7,8}$'),
        customer_email text CHECK (length(customer_email) BETWEEN 3 AND 254),
        item_codes text[],
        original_revision text CHECK (length(original_revision) = 64),
        original_total_cents bigint CHECK (original_total_cents >= 0),
        mail_id uuid UNIQUE REFERENCES outbox_messages(id),
        order_id uuid UNIQUE REFERENCES digital_orders(id),
        expires_at timestamptz NOT NULL,
        last_requested_at timestamptz NOT NULL,
        generation integer NOT NULL CHECK (generation BETWEEN 1 AND 4),
        CHECK (
          (order_id IS NULL AND customer_name IS NOT NULL AND customer_surname IS NOT NULL
            AND customer_dni IS NOT NULL AND customer_email IS NOT NULL
            AND cardinality(item_codes) BETWEEN 1 AND 50 AND item_codes IS NOT NULL
            AND original_revision IS NOT NULL AND original_total_cents IS NOT NULL AND mail_id IS NOT NULL)
          OR
          (order_id IS NOT NULL AND customer_name IS NULL AND customer_surname IS NULL
            AND customer_dni IS NULL AND customer_email IS NULL AND item_codes IS NULL
            AND original_revision IS NULL AND original_total_cents IS NULL AND mail_id IS NULL)
        )
      );
      CREATE INDEX f11_requests_expiry ON digital_order_requests (expires_at) WHERE order_id IS NULL;
      CREATE INDEX f11_request_mail_pending ON outbox_messages (available_at, id)
        WHERE message_type = 'orders.request-confirmation.v1' AND status = 'pending';
      CREATE OR REPLACE VIEW f11_mail_outbox WITH (security_barrier = true) AS
        SELECT * FROM outbox_messages
        WHERE message_type IN ('orders.confirmation.v1', 'orders.request-confirmation.v1')
        WITH LOCAL CHECK OPTION;
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'f02_app') THEN
          GRANT SELECT, INSERT, DELETE ON digital_order_requests TO f02_app;
          GRANT UPDATE (customer_name, customer_surname, customer_dni, customer_email,
            item_codes, original_revision, original_total_cents, mail_id, order_id, last_requested_at, generation)
            ON digital_order_requests TO f02_app;
        END IF;
      END $$;
    `.execute(db);
  },
  async down(db) {
    await sql`
      DROP TABLE digital_order_requests;
      DROP INDEX f11_request_mail_pending;
      DELETE FROM outbox_messages WHERE message_type = 'orders.request-confirmation.v1';
      CREATE OR REPLACE VIEW f11_mail_outbox WITH (security_barrier = true) AS
        SELECT * FROM outbox_messages WHERE message_type = 'orders.confirmation.v1'
        WITH LOCAL CHECK OPTION;
      ALTER TABLE digital_orders DROP CONSTRAINT digital_order_extra_contact_pair,
        DROP COLUMN customer_surname, DROP COLUMN customer_dni;
    `.execute(db);
  },
};
