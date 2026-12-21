import type { ColumnType, Generated } from "kysely";

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
type NullableTimestamp = ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
type JsonDocument = ColumnType<
  Record<string, unknown>,
  Record<string, unknown> | string,
  Record<string, unknown> | string
>;
type PaymentMethod = "cash" | "transfer";

export interface DatabaseSchema {
  digital_orders: {
    id: string;
    code: string;
    attempt_hash: string;
    request_hash: string;
    customer_name: string;
    customer_surname: Generated<string | null>;
    customer_dni: Generated<string | null>;
    customer_email: string;
    total_cents: ColumnType<string, number, number>;
    mail_id: string;
    created_at: Timestamp;
    status: Generated<"pending" | "completed" | "discarded">;
    sale_id: string | null;
    closed_at: NullableTimestamp;
    closed_by: string | null;
    discard_reason: Generated<string | null>;
  };
  digital_order_requests: {
    id: string;
    attempt_hash: string;
    request_hash: string;
    customer_name: string | null;
    customer_surname: string | null;
    customer_dni: string | null;
    customer_email: string | null;
    item_codes: string[] | null;
    original_items: ColumnType<
      { code: string; name: string; priceRevision: string }[] | null,
      string | null | undefined,
      null
    >;
    original_revision: string | null;
    original_total_cents: ColumnType<string | null, number | null, number | null>;
    mail_id: string | null;
    order_id: string | null;
    expires_at: Timestamp;
    last_requested_at: Timestamp;
    generation: number;
  };
  digital_order_lines: {
    order_id: string;
    ordinal: number;
    item_id: string;
    item_code: string;
    item_name: string;
    informed_cents: number;
  };
  supplier_portal_links: {
    supplier_id: string;
    firebase_uid: string;
    email_normalized: string;
    linked_at: Timestamp;
    disabled_at: Timestamp | null;
    disabled_by: string | null;
    sign_in_requested_at: NullableTimestamp;
  };
  supplier_portal_sign_in_allowance: {
    address_hash: string;
    requested_at: Generated<Date[]>;
    expires_at: Timestamp;
  };
  supplier_portal_invitations: {
    token_hash: string;
    supplier_id: string;
    email_normalized: string;
    issued_by: string;
    purpose: "invite" | "recover";
    previous_uid: string | null;
    accepted_uid: string | null;
    issued_at: Timestamp;
    expires_at: Timestamp;
    accepted_at: Timestamp | null;
    cancelled_at: Timestamp | null;
    verification_requests: Generated<number>;
    verification_requested_at: NullableTimestamp;
    verification_token_hash: string | null;
    notice_resent_at: NullableTimestamp;
  };
  supplier_portal_sessions: {
    token_hash: string;
    supplier_id: string;
    firebase_uid: string;
    auth_time: Timestamp;
    expires_at: Timestamp;
    active_at: Timestamp;
    checked_at: Timestamp;
  };
  system_schema_state: {
    singleton_id: Generated<number>;
    schema_version: string;
    applied_at: Timestamp;
  };
  system_write_coordinator: {
    singleton_id: Generated<number>;
    revision: Generated<number | string>;
    updated_at: Timestamp;
  };
  idempotency_records: {
    id: string;
    scope: string;
    idempotency_key: string;
    request_hash: string;
    status: "processing" | "completed" | "failed";
    response_status: number | null;
    response_body: JsonDocument | null;
    created_at: Timestamp;
    expires_at: Timestamp;
  };
  outbox_messages: {
    id: string;
    message_type: string;
    payload: JsonDocument;
    status: "pending" | "leased" | "delivered" | "failed";
    available_at: Timestamp;
    lease_until: Timestamp | null;
    attempt_count: Generated<number>;
    last_error_code: string | null;
    created_at: Timestamp;
    delivered_at: Timestamp | null;
  };
  f08_analytics_outbox: DatabaseSchema["outbox_messages"];
  f11_mail_outbox: DatabaseSchema["outbox_messages"];
  f08_transition_batches: {
    source_key: string;
    lot_number: number;
    fingerprint: string;
    cutoff: Timestamp;
    actor_staff_id: string;
    applied_at: Timestamp;
    receipt: JsonDocument;
  };
  staff_accounts: {
    id: string;
    firebase_uid: string;
    email: string;
    email_normalized: string;
    display_name: string | null;
    role: "socia" | "empleada";
    is_enabled: boolean;
    capabilities: string[];
    created_at: Timestamp;
    created_by_staff_id: string | null;
    updated_at: Timestamp;
    updated_by_staff_id: string | null;
  };
  admin_sessions: {
    session_token_hash: string;
    staff_id: string;
    firebase_auth_time: Timestamp;
    created_at: Timestamp;
    last_active_at: Timestamp;
    firebase_checked_at: Timestamp;
    expires_at: Timestamp;
    revoked_at: Timestamp | null;
  };
  staff_audit_events: {
    id: string;
    actor_staff_id: string | null;
    target_staff_id: string;
    action: "created" | "updated" | "enabled" | "disabled";
    before_state: JsonDocument | null;
    after_state: JsonDocument;
    request_id: string | null;
    created_at: Timestamp;
  };
  suppliers: {
    id: string;
    name: string;
    name_normalized: string;
    email: string | null;
    phone: string | null;
    donation_consent: "yes" | "no" | "unknown";
    archived_at: Timestamp | null;
    version: Generated<number>;
    created_at: Timestamp;
    updated_at: Timestamp;
  };
  supplier_history: {
    id: string;
    supplier_id: string;
    actor_staff_id: string;
    action: "created" | "updated" | "archived" | "restored";
    before_state: JsonDocument | null;
    after_state: JsonDocument;
    created_at: Timestamp;
  };
  inventory_categories: {
    id: string;
    name: string;
    name_normalized: string;
    is_active: boolean;
    created_at: Timestamp;
    updated_at: Timestamp;
  };
  inventory_subcategories: {
    id: string;
    category_id: string;
    name: string;
    name_normalized: string;
    is_active: boolean;
    created_at: Timestamp;
    updated_at: Timestamp;
  };
  inventory_segments: {
    id: string;
    name: string;
    name_normalized: string;
    is_active: boolean;
    created_at: Timestamp;
    updated_at: Timestamp;
  };
  inventory_items: {
    id: string;
    code: Generated<string>;
    supplier_id: string;
    category_id: string | null;
    subcategory_id: string | null;
    segment_id: string | null;
    product_name: Generated<string | null>;
    tariff_label: string;
    color: string | null;
    size: string | null;
    brand: string | null;
    received_on: string | null;
    status: "available" | "returned" | "donated" | "sold";
    catalog_published: Generated<boolean>;
    first_published_at: NullableTimestamp;
    version: Generated<number>;
    created_at: Timestamp;
    updated_at: Timestamp;
  };
  inventory_item_history: {
    id: string;
    inventory_item_id: string;
    actor_staff_id: string;
    action:
      | "received"
      | "sold"
      | "updated"
      | "returned"
      | "donated"
      | "photo_added"
      | "photo_replaced"
      | "photo_removed"
      | "photos_reordered"
      | "price_override_blocked";
    reason: string | null;
    before_state: JsonDocument | null;
    after_state: JsonDocument;
    created_at: Timestamp;
  };
  inventory_photos: {
    id: string;
    inventory_item_id: string;
    object_key: string;
    position: number;
    content_type: "image/jpeg";
    byte_size: number;
    width: number;
    height: number;
    generation: string | null;
    created_at: Timestamp;
  };
  inventory_media_upload_intents: {
    id: string;
    inventory_item_id: string;
    actor_staff_id: string;
    object_key: string;
    status: "pending" | "associated" | "cleanup_pending" | "cleaned";
    draft_metadata: ColumnType<{
      byteSize: number;
      width: number;
      height: number;
      generation: string | null;
    } | null, {
      byteSize: number;
      width: number;
      height: number;
      generation: string | null;
    } | null | undefined>;
    created_at: Timestamp;
    updated_at: Timestamp;
  };
  f03_request_deduplication: {
    id: string;
    actor_staff_id: string;
    scope: string;
    idempotency_key: string;
    request_hash: string;
    response_body: JsonDocument;
    created_at: Timestamp;
    expires_at: Timestamp;
  };
  inventory_receipt_commands: {
    id: string;
    actor_staff_id: string;
    idempotency_key: string;
    request_hash: string;
    result_item_ids: string[];
    created_at: Timestamp;
  };
  price_tariffs: {
    label: string;
    label_normalized: string;
    price_cents: number;
    version: Generated<number>;
    updated_at: Timestamp;
  };
  tariff_removal_requests: {
    id: string;
    requester_staff_id: string;
    idempotency_key: string;
    request_hash: string;
    tariff_keys: string[];
    snapshot: JsonDocument;
    status: "pending" | "approved" | "rejected";
    created_at: Timestamp;
    resolved_by_staff_id: string | null;
    resolved_at: Timestamp | null;
  };
  price_campaigns: {
    id: string;
    name: string;
    scope: "all" | "category" | "segment";
    category_id: string | null;
    segment_id: string | null;
    percent_basis_points: number;
    starts_on: string;
    ends_on: string;
    is_active: boolean;
    version: Generated<number>;
    created_at: Timestamp;
    updated_at: Timestamp;
  };
  economic_conditions: {
    version: number;
    monetary_supplier_bps: number;
    reinvestment_supplier_bps: number;
    algorithm: "f00-budget-v2";
    effective_at: Timestamp;
    actor_staff_id: string | null;
  };
  opening_fund: {
    singleton_id: 1;
    cash: string;
    transfer: string;
    recorded_at: Timestamp;
    actor_staff_id: string;
  };
  opening_balance_batches: {
    id: string;
    source_key: string;
    actor_staff_id: string;
    recorded_at: Timestamp;
  };
  opening_balance_entries: {
    id: string;
    batch_id: string;
    supplier_id: string;
    source_reference: string;
    amount: string | null;
  };
  economic_sales: {
    id: string;
    actor_staff_id: string;
    registered_at: Timestamp;
    conditions_version: number;
    buyer_supplier_id: string | null;
    actor_name: Generated<string | null>;
    buyer_name: Generated<string | null>;
    sale_ordinal: Generated<string>;
  };
  economic_sale_lines: {
    id: string;
    sale_id: string;
    ordinal: number;
    item_id: string;
    supplier_id: string;
    base_price: string;
    discount_bps: number;
    campaign_id: string | null;
    final_price: string;
    active: Generated<boolean>;
    item_code: Generated<string | null>;
    product_name: Generated<string | null>;
    supplier_name: Generated<string | null>;
    category_name: Generated<string | null>;
    subcategory_name: Generated<string | null>;
    segment_name: Generated<string | null>;
    campaign_name: Generated<string | null>;
  };
  credit_origins: {
    id: string;
    fifo_ordinal: Generated<string>;
    supplier_id: string;
    sale_line_id: string | null;
    opening_entry_id: string | null;
    factor_numerator: number;
    factor_denominator: number;
    initial_amount: string;
    remaining_amount: string;
    purchased_amount: Generated<string>;
    withdrawn_amount: Generated<string>;
    benefit_budget: string;
    benefit_applied: Generated<string>;
    benefit_removed: Generated<string>;
    withdrawal_at: Timestamp | null;
  };
  economic_sale_funding: {
    sale_id: string;
    algorithm: "f00-budget-v2";
    external_amount: string;
    external_method: PaymentMethod | null;
  };
  economic_line_complements: {
    line_id: string;
    sale_id: string;
    amount: string;
  };
  withdrawal_intents: {
    id: string;
    supplier_id: string;
    actor_staff_id: string;
    amount: string;
    method: PaymentMethod;
    status: "protected" | "uncertain" | "confirmed" | "cancelled";
    prepared_at: Timestamp;
    resolved_at: Timestamp | null;
    resolved_by_staff_id: string | null;
    delivery_until: Timestamp | null;
    allocation_hash: string | null;
  };
  withdrawal_events: {
    id: string;
    intent_id: string;
    actor_staff_id: string;
    action: string;
    note: string | null;
    recorded_at: Timestamp;
  };
  credit_applications: {
    id: string;
    active: Generated<boolean>;
    origin_id: string;
    sale_id: string | null;
    withdrawal_id: string | null;
    debit: string;
    benefit: string;
    benefit_removed: string;
  };
  economic_financing_cells: {
    application_id: string;
    line_id: string;
    sale_id: string;
    debit: string;
    benefit: string;
  };
  economic_cash_movements: {
    id: string;
    active: Generated<boolean>;
    sale_id: string | null;
    withdrawal_id: string | null;
    amount: string;
    method: PaymentMethod;
    recorded_at: Timestamp;
    actor_staff_id: string;
    direct_kind:
      | "expense"
      | "contribution"
      | "partner-payout"
      | "internal-transfer"
      | null;
    destination_method: PaymentMethod | null;
    concept: string | null;
    partner_staff_id: string | null;
    partner_name: string | null;
  };
  economic_corrections: {
    id: string;
    cash_movement_id: Generated<string | null>;
    kind: Generated<
      | "void"
      | "price"
      | "exchange"
      | "opening"
      | "withdrawal"
      | "cash"
      | "blocked"
      | null
    >;
    sale_line_id: string | null;
    withdrawal_id: string | null;
    opening_entry_id: string | null;
    supersedes_id: string | null;
    reason: string;
    before_state: JsonDocument;
    after_state: JsonDocument;
    recorded_at: Timestamp;
    actor_staff_id: string;
  };
  economic_line_reversals: {
    line_id: string;
    correction_id: string;
  };
}
