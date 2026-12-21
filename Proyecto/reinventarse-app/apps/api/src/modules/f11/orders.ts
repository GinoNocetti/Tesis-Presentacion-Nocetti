import { randomBytes, randomUUID } from "node:crypto";
import { sql, type Kysely, type RawBuilder } from "kysely";
import { OrderDiscardReasonLimit } from "@reinventarse/contracts";
import type {
  CreateOrder,
  OrderCart,
  OrderDetail,
  OrderManagementQuery,
  OrderReceipt,
  RecoveredOrder,
  OrdersPage,
  OrderSummary,
  PublicOrderDetail,
  RecentOrderReceipt,
} from "@reinventarse/contracts";
import { withCoordinatedTransaction } from "../../database/connection.js";
import type { DatabaseSchema } from "../../database/types.js";
import { HttpError } from "../../http/errors.js";
import { hashRequest } from "../../http/request-hash.js";
import { PricingService } from "../f03/application/pricing-service.js";
import {
  revalidateStaff,
  type EconomicActor,
} from "../f04/application/economic-service.js";
import { CatalogService } from "../f10/catalog-service.js";
import { orderMailEvent, orderMailState } from "./mail-policy.js";
import { ordersPermission } from "./sale-link.js";
import {
  orderExpiresAt,
  orderStatusAt,
  requirePendingOrder,
} from "./order-lifetime.js";

type Database = Kysely<DatabaseSchema>;
const pageSize = 25;

const comparisons = {
  gt: ">",
  lt: "<",
  gte: ">=",
  lte: "<=",
  eq: "=",
} as const;

function numericCondition(
  column: RawBuilder<unknown>,
  operator: keyof typeof comparisons | "between" | undefined,
  value: string | undefined,
  max: string | undefined,
) {
  if (operator === undefined && value === undefined && max === undefined)
    return;
  if (
    operator === undefined ||
    value === undefined ||
    (operator === "between"
      ? max === undefined || BigInt(value) > BigInt(max)
      : max !== undefined)
  )
    throw new HttpError(
      400,
      "ORDER_FILTER_INVALID",
      "Revisá los valores de la comparación.",
    );

  return operator === "between"
    ? sql<boolean>`${column} between ${value}::bigint and ${max}::bigint`
    : sql<boolean>`${column} ${sql.raw(comparisons[operator])} ${value}::bigint`;
}

const notFound = () =>
  new HttpError(404, "ORDER_NOT_FOUND", "No encontramos ese pedido.");

export async function currentCart(
  db: Database,
  codes: readonly string[],
  now: Date,
) {
  const offer = await new CatalogService(db, () => now).selectOffer(codes);
  const items = offer.map(({ item, promotionName }) => ({
    ...item,
    promotionName,
  }));
  const available = new Set(items.map(({ code }) => code));
  const unavailable = codes.filter((code) => !available.has(code));
  const cart: OrderCart = {
    items,
    unavailable,
    totalCents: items.reduce((total, item) => total + item.finalPriceCents, 0),
    revision: hashRequest({
      unavailable,
      lines: offer.map(({ id, promotionId, promotionName, item }) => ({
        id,
        promotionId,
        promotionName,
        code: item.code,
        name: item.name,
        base: item.basePriceCents,
        price: item.finalPriceCents,
        discount: item.discountBasisPoints,
      })),
    }),
  };
  return { cart, offer };
}

export async function recordOrder(
  tx: Database,
  contact: { name: string; email: string; surname?: string; dni?: string },
  { cart, offer }: Awaited<ReturnType<typeof currentCart>>,
  attemptHash: string,
  requestHash: string,
  now: Date,
) {
  const id = randomUUID();
  const mailId = randomUUID();
  await tx
    .insertInto("outbox_messages")
    .values({
      id: mailId,
      message_type: orderMailEvent,
      payload: { orderId: id },
      status: "pending",
      available_at: now,
      lease_until: null,
      last_error_code: null,
      created_at: now,
      delivered_at: null,
    })
    .execute();
  for (let attemptNumber = 0; attemptNumber < 3; attemptNumber++) {
    const code = `P-${randomBytes(6).toString("hex").toUpperCase()}`;
    const inserted = await tx
      .insertInto("digital_orders")
      .values({
        id,
        code,
        attempt_hash: attemptHash,
        request_hash: requestHash,
        customer_name: contact.name,
        customer_surname: contact.surname ?? null,
        customer_dni: contact.dni ?? null,
        customer_email: contact.email,
        mail_id: mailId,
        created_at: now,
        total_cents: cart.totalCents,
        sale_id: null,
        closed_by: null,
      })
      .onConflict((conflict) => conflict.column("code").doNothing())
      .returning("id")
      .executeTakeFirst();
    if (!inserted) continue;
    await tx
      .insertInto("digital_order_lines")
      .values(
        offer.map(({ id: itemId, item }, ordinal) => ({
          order_id: id,
          ordinal,
          item_id: itemId,
          item_code: item.code,
          item_name: item.name,
          informed_cents: item.finalPriceCents,
        })),
      )
      .execute();
    const order: OrderReceipt = {
      code,
      mail: "pending",
      status: "pending",
      createdAt: now.toISOString(),
      expiresAt: orderExpiresAt(now).toISOString(),
      quantity: offer.length,
      totalCents: cart.totalCents,
    };
    return { id, order };
  }
  throw new HttpError(
    503,
    "ORDER_CODE_UNAVAILABLE",
    "No pudimos asignar un código. Reintentá la misma solicitud.",
  );
}

const orderQuantity = sql<number>`(select count(*)::integer from digital_order_lines line where line.order_id = o.id)`;

function receiptQuery(db: Database, now: Date) {
  return db
    .selectFrom("digital_orders as o")
    .innerJoin("f11_mail_outbox as mail", "mail.id", "o.mail_id")
    .select([
      "o.code",
      "o.id",
      "o.request_hash",
      "o.created_at",
      "o.total_cents",
      "mail.status as mail_status",
      "mail.last_error_code",
    ])
    .select([orderStatusAt(now).as("status"), orderQuantity.as("quantity")]);
}

function publicReceipt(
  row: Awaited<
    ReturnType<ReturnType<typeof receiptQuery>["executeTakeFirstOrThrow"]>
  >,
): OrderReceipt {
  return {
    code: row.code,
    mail: orderMailState(row.mail_status, row.last_error_code),
    status: row.status,
    createdAt: row.created_at.toISOString(),
    expiresAt: orderExpiresAt(row.created_at).toISOString(),
    quantity: row.quantity,
    totalCents: Number(row.total_cents),
  };
}

async function receiptWithCodes(
  db: Database,
  row: Parameters<typeof publicReceipt>[0] & { id: string },
): Promise<RecoveredOrder> {
  const lines = await db
    .selectFrom("digital_order_lines")
    .select("item_code")
    .where("order_id", "=", row.id)
    .orderBy("ordinal")
    .execute();
  return { ...publicReceipt(row), codes: lines.map((line) => line.item_code) };
}

function summaries(db: Database, now: Date) {
  return db
    .selectFrom("digital_orders as o")
    .innerJoin("f11_mail_outbox as mail", "mail.id", "o.mail_id")
    .select([
      "o.id",
      "o.code",
      "o.customer_name",
      "o.total_cents",
      "o.sale_id",
      "o.created_at",
      "mail.status as mail_status",
      "mail.last_error_code",
    ])
    .select([orderStatusAt(now).as("status"), orderQuantity.as("quantity")]);
}

function summary(
  row: Awaited<
    ReturnType<ReturnType<typeof summaries>["executeTakeFirstOrThrow"]>
  >,
): OrdersPage["items"][number] {
  return {
    id: row.id,
    code: row.code,
    name: row.customer_name,
    status: row.status,
    totalCents: Number(row.total_cents),
    quantity: row.quantity,
    saleId: row.sale_id,
    createdAt: row.created_at.toISOString(),
    expiresAt: orderExpiresAt(row.created_at).toISOString(),
    mail: orderMailState(row.mail_status, row.last_error_code),
  };
}

export class OrdersService {
  constructor(
    private readonly db: Database,
    private readonly clock = () => new Date(),
  ) {}

  async cart(codes: readonly string[]): Promise<OrderCart> {
    return (await currentCart(this.db, codes, this.clock())).cart;
  }

  async recover(attempt: string): Promise<RecoveredOrder> {
    return this.db.transaction().execute(async (tx) => {
      const key = hashRequest(attempt);
      await lockAttempt(tx, key);
      const row = await receiptQuery(tx, this.clock())
        .where("o.attempt_hash", "=", key)
        .executeTakeFirst();
      if (!row) throw notFound();
      return receiptWithCodes(tx, row);
    });
  }

  async recent(attempts: readonly string[]): Promise<RecentOrderReceipt[]> {
    const codes = attempts.filter((value) => value.startsWith("P-"));
    const keys = attempts.filter((value) => !value.startsWith("P-"));
    const rows = await receiptQuery(this.db, this.clock())
      .where((eb) =>
        eb.or([
          ...(keys.length
            ? [eb("o.attempt_hash", "in", keys.map(hashRequest))]
            : []),
          ...(codes.length ? [eb("o.code", "in", codes)] : []),
        ]),
      )
      .select("o.attempt_hash")
      .orderBy("o.created_at", "desc")
      .orderBy("o.code")
      .execute();
    const authorized = new Set(keys.map(hashRequest));
    return rows.map((row) => {
      const { mail, ...details } = publicReceipt(row);
      return authorized.has(row.attempt_hash) ? { ...details, mail } : details;
    });
  }

  async receipt(id: string): Promise<RecoveredOrder> {
    const row = await receiptQuery(this.db, this.clock())
      .where("o.id", "=", id)
      .executeTakeFirst();
    if (!row) throw notFound();
    return receiptWithCodes(this.db, row);
  }

  async lookup(code: string): Promise<PublicOrderDetail> {
    return this.db
      .transaction()
      .setIsolationLevel("repeatable read")
      .setAccessMode("read only")
      .execute(async (tx) => {
        const row = await receiptQuery(tx, this.clock())
          .where("o.code", "=", code)
          .executeTakeFirst();
        if (!row) throw notFound();
        const { status, createdAt, expiresAt, totalCents } = publicReceipt(row);
        const lines = await tx
          .selectFrom("digital_order_lines as line")
          .innerJoin("inventory_items as item", "item.id", "line.item_id")
          .select([
            "line.item_code",
            "line.item_name",
            "line.informed_cents",
            "item.status",
          ])
          .select(
            sql<boolean>`exists (
          select 1 from digital_orders linked join economic_sale_lines sold on sold.sale_id = linked.sale_id
          where linked.id = line.order_id and sold.item_id = line.item_id
        )`.as("included"),
          )
          .where("line.order_id", "=", row.id)
          .orderBy("line.ordinal")
          .execute();
        return {
          code,
          status,
          createdAt,
          expiresAt,
          totalCents,
          lines: lines.map((line) => ({
            code: line.item_code,
            name: line.item_name,
            informedCents: line.informed_cents,
            available: line.status === "available",
            includedInSale: line.included,
          })),
        };
      });
  }

  create(attempt: string, input: CreateOrder): Promise<OrderReceipt> {
    const name = input.name.trim().normalize("NFC");
    const email = input.email.trim();
    if (!name || /\p{Cc}/u.test(name))
      throw new HttpError(
        422,
        "ORDER_NAME_INVALID",
        "Ingresá un nombre válido.",
      );
    const attemptHash = hashRequest(attempt);
    const requestHash = hashRequest({ ...input, name, email });
    return this.db.transaction().execute(async (tx) => {
      await lockAttempt(tx, attemptHash);
      const now = this.clock();
      const previous = await receiptQuery(tx, now)
        .where("o.attempt_hash", "=", attemptHash)
        .executeTakeFirst();
      if (previous) {
        if (previous.request_hash !== requestHash)
          throw new HttpError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Este intento ya tiene un pedido. Recuperá su código antes de continuar.",
          );
        return publicReceipt(previous);
      }
      const { cart, offer } = await currentCart(tx, input.codes, now);
      if (cart.unavailable.length || cart.revision !== input.revision)
        throw new HttpError(
          409,
          "ORDER_CART_CHANGED",
          "Cambió el precio, la promoción o la disponibilidad. Revisá el carrito y confirmá nuevamente.",
        );

      return (
        await recordOrder(
          tx,
          { name, email },
          { cart, offer },
          attemptHash,
          requestHash,
          now,
        )
      ).order;
    });
  }

  async summarize(): Promise<OrderSummary> {
    const {
      rows: [summary],
    } = await sql<
      Omit<OrderSummary, "nextExpiry"> & { nextPending: Date | null }
    >`
      WITH effective AS (
        SELECT created_at, ${orderStatusAt(this.clock())} AS status
        FROM digital_orders AS o
      )
      SELECT count(*)::int AS total,
        (count(*) FILTER (WHERE status = 'pending'))::int AS pending,
        (count(*) FILTER (WHERE status = 'completed'))::int AS completed,
        (count(*) FILTER (WHERE status = 'partially_completed'))::int AS "partiallyCompleted",
        (count(*) FILTER (WHERE status = 'discarded'))::int AS discarded,
        (count(*) FILTER (WHERE status = 'expired'))::int AS expired,
        min(created_at) FILTER (WHERE status = 'pending') AS "nextPending"
      FROM effective
    `.execute(this.db);
    if (!summary) throw new Error("Order summary did not return totals");
    const { nextPending, ...counts } = summary;
    return {
      ...counts,
      nextExpiry: nextPending
        ? orderExpiresAt(nextPending).toISOString()
        : null,
    };
  }

  async list(filters: OrderManagementQuery): Promise<OrdersPage> {
    const { from, to } = filters;
    if (from && to && from > to)
      throw new HttpError(
        400,
        "ORDER_FILTER_INVALID",
        "La fecha Hasta debe ser igual o posterior a Desde.",
      );
    const amount = numericCondition(
      sql.ref("o.total_cents"),
      filters.amountOperator,
      filters.amountCents,
      filters.amountMaxCents,
    );
    const quantity = numericCondition(
      orderQuantity,
      filters.quantityOperator,
      filters.quantity,
      filters.quantityMax,
    );
    return this.db
      .transaction()
      .setIsolationLevel("repeatable read")
      .setAccessMode("read only")
      .execute(async (tx) => {
        const now = this.clock();
        const limit = filters.pageSize ? Number(filters.pageSize) : pageSize;
        let query = summaries(tx, now);
        if (filters.code)
          query = query.where("o.code", "=", filters.code.trim().toUpperCase());
        if (filters.status)
          query = query.where(orderStatusAt(now), "=", filters.status);
        if (from)
          query = query.where(
            "o.created_at",
            ">=",
            sql<Date>`(${from}::date::timestamp AT TIME ZONE 'America/Argentina/Cordoba')`,
          );
        if (to)
          query = query.where(
            "o.created_at",
            "<",
            sql<Date>`((${to}::date + 1)::timestamp AT TIME ZONE 'America/Argentina/Cordoba')`,
          );
        if (amount) query = query.where(amount);
        if (quantity) query = query.where(quantity);
        const { total } = await query
          .clearSelect()
          .select(sql<number>`count(*)::integer`.as("total"))
          .executeTakeFirstOrThrow();
        if (filters.after) {
          query = query.where(sql<boolean>`(o.created_at, o.id) < (
          select created_at, id from digital_orders where id = ${filters.after}
        )`);
        }
        const rows = await query
          .orderBy("o.created_at", "desc")
          .orderBy("o.id", "desc")
          .limit(limit + 1)
          .execute();
        const shown = rows.slice(0, limit);
        return {
          items: shown.map(summary),
          total,
          next: rows.length > limit ? (shown.at(-1)?.id ?? null) : null,
        };
      });
  }

  detail(id: string, canInventory = false): Promise<OrderDetail> {
    return this.db
      .transaction()
      .setIsolationLevel("repeatable read")
      .setAccessMode("read only")
      .execute(async (tx) => {
        const now = this.clock();
        const order = await summaries(tx, now)
          .leftJoin("staff_accounts as staff", "staff.id", "o.closed_by")
          .select([
            "o.customer_email",
            "o.customer_surname",
            "o.customer_dni",
            "o.closed_at",
            "o.discard_reason",
            "staff.display_name",
            "staff.role",
          ])
          .where("o.id", "=", id)
          .executeTakeFirst();
        if (!order) throw notFound();
        const lines = await tx
          .selectFrom("digital_order_lines as line")
          .innerJoin("inventory_items as item", "item.id", "line.item_id")
          .select([
            "line.item_code",
            "line.item_name",
            "line.informed_cents",
            "line.item_id",
            "item.status",
          ])
          .select(
            sql<boolean>`exists (
            select 1 from economic_sale_lines sold where sold.sale_id = ${order.sale_id} and sold.item_id = line.item_id
          )`.as("included_in_sale"),
          )
          .where("line.order_id", "=", id)
          .orderBy("line.ordinal")
          .execute();
        const pricing = new PricingService(tx);
        return {
          ...summary(order),
          email: order.customer_email,
          surname: order.customer_surname,
          dni: order.customer_dni,
          closedAt:
            order.status === "expired"
              ? orderExpiresAt(order.created_at).toISOString()
              : (order.closed_at?.toISOString() ?? null),
          closedBy:
            order.display_name ||
            (order.role === "socia" ? "Socia" : order.role ? "Empleada" : null),
          discardReason: order.discard_reason,
          lines: await Promise.all(
            lines.map(async (line) => {
              const info = {
                code: line.item_code,
                name: line.item_name,
                informedCents: line.informed_cents,
                includedInSale: line.included_in_sale,
                ...(canInventory ? { inventoryItemId: line.item_id } : {}),
              };
              if (order.status !== "pending" || line.status !== "available")
                return { ...info, current: null };
              try {
                const price = await pricing.quote(line.item_id, undefined, now);
                return {
                  ...info,
                  current: {
                    baseCents: price.basePriceCents,
                    finalCents: price.finalPriceCents,
                    campaign: price.appliedCampaignName,
                  },
                };
              } catch (error) {
                if (
                  !(error instanceof HttpError) ||
                  error.code !== "TARIFF_NOT_CONFIGURED"
                )
                  throw error;
                return { ...info, current: null };
              }
            }),
          ),
        };
      });
  }

  discard(actor: EconomicActor, id: string, reason: string) {
    return withCoordinatedTransaction(this.db, async (tx) => {
      const now = this.clock();
      await revalidateStaff(tx, actor, ordersPermission, now);
      const discardReason = reason.trim().normalize("NFC");
      if (
        !discardReason ||
        discardReason.includes("\u0000") ||
        [...discardReason].length > OrderDiscardReasonLimit
      )
        throw new HttpError(
          422,
          "ORDER_DISCARD_REASON_INVALID",
          "Ingresá un motivo de descarte de hasta 500 caracteres.",
        );
      const row = await tx
        .selectFrom("digital_orders")
        .select(["status", "created_at"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!row) throw notFound();
      if (row.status === "discarded") return;
      requirePendingOrder(row, this.clock());
      await tx
        .updateTable("digital_orders")
        .set({
          status: "discarded",
          closed_at: now,
          closed_by: actor.id,
          discard_reason: discardReason,
        })
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
    });
  }
}

export async function lockAttempt(db: Database, hash: string) {
  await sql`select set_config('lock_timeout', '4s', true), set_config('statement_timeout', '5s', true)`.execute(
    db,
  );
  await sql`select pg_advisory_xact_lock(1101, hashtext(${hash}))`.execute(db);
}
