import { randomUUID } from "node:crypto";
import type { Kysely, Selectable } from "kysely";
import type {
  CreateOrderRequest,
  OrderConfirmationPreview,
  OrderRequestStatus,
  RecoveredOrder,
} from "@reinventarse/contracts";
import { withCoordinatedTransaction } from "../../database/connection.js";
import type { DatabaseSchema } from "../../database/types.js";
import { HttpError } from "../../http/errors.js";
import { hashRequest } from "../../http/request-hash.js";
import { orderMailState, orderRequestMailEvent } from "./mail-policy.js";
import {
  orderMaxResends,
  orderRequestValidityMs,
  orderResendDelayMs,
  readOrderLink,
} from "./order-link.js";
import {
  currentCart,
  lockAttempt,
  OrdersService,
  recordOrder,
} from "./orders.js";

type Database = Kysely<DatabaseSchema>;
type RequestRow = Selectable<DatabaseSchema["digital_order_requests"]>;

function reviewItems(offer: Awaited<ReturnType<typeof currentCart>>["offer"]) {
  return offer.map(({ item, promotionId, promotionName }) => ({
    code: item.code,
    name: item.name,
    priceRevision: hashRequest({
      promotionId,
      promotionName,
      base: item.basePriceCents,
      final: item.finalPriceCents,
      discount: item.discountBasisPoints,
    }),
  }));
}

const missing = () =>
  new HttpError(
    404,
    "ORDER_REQUEST_NOT_FOUND",
    "No encontramos una solicitud vigente con ese enlace.",
  );
const expired = () =>
  new HttpError(
    410,
    "ORDER_REQUEST_EXPIRED",
    "La solicitud venció. Volvé al carrito para solicitar un nuevo enlace.",
  );
const changed = () =>
  new HttpError(
    409,
    "ORDER_CART_CHANGED",
    "Cambió el precio, la promoción o la disponibilidad. Revisá las prendas y confirmá nuevamente.",
  );

async function enqueue(tx: Database, now: Date) {
  const id = randomUUID();
  await tx
    .insertInto("outbox_messages")
    .values({
      id,
      message_type: orderRequestMailEvent,
      payload: {},
      status: "pending",
      available_at: now,
      lease_until: null,
      last_error_code: null,
      created_at: now,
      delivered_at: null,
    })
    .execute();
  return id;
}

function pending(row: RequestRow, now: Date) {
  if (!row.order_id && row.expires_at <= now) throw expired();
  return row;
}

export class OrderRequests {
  constructor(
    private readonly db: Database,
    private readonly linkSecret: string,
    private readonly clock = () => new Date(),
  ) {}

  private async statusFor(
    db: Database,
    row: RequestRow,
    now: Date,
  ): Promise<OrderRequestStatus> {
    pending(row, now);
    if (row.order_id)
      return {
        state: "confirmed",
        order: await new OrdersService(db, () => now).receipt(row.order_id),
      };
    const mail = await db
      .selectFrom("f11_mail_outbox")
      .select(["status", "last_error_code"])
      .where("id", "=", row.mail_id)
      .executeTakeFirstOrThrow();
    return {
      state: "awaiting_confirmation",
      codes: row.item_codes!,
      expiresAt: row.expires_at.toISOString(),
      mail: orderMailState(mail.status, mail.last_error_code),
      resendAt: new Date(
        row.last_requested_at.getTime() + orderResendDelayMs,
      ).toISOString(),
      remainingResends: orderMaxResends + 1 - row.generation,
    };
  }

  async create(attempt: string, input: CreateOrderRequest) {
    const name = input.name.trim().normalize("NFC");
    const surname = input.surname.trim().normalize("NFC");
    const email = input.email.trim();
    if (
      [name, surname].some(
        (part) => !/\p{L}/u.test(part) || /\p{Cc}/u.test(part),
      )
    )
      throw new HttpError(
        422,
        "ORDER_NAME_INVALID",
        "Ingresá un nombre y apellido válidos.",
      );
    const attemptHash = hashRequest(attempt);
    const requestHash = hashRequest({ ...input, name, surname, email });
    return this.db.transaction().execute(async (tx) => {
      await lockAttempt(tx, attemptHash);
      const now = this.clock();
      const previous = await tx
        .selectFrom("digital_order_requests")
        .selectAll()
        .where("attempt_hash", "=", attemptHash)
        .executeTakeFirst();
      if (previous) {
        if (previous.request_hash !== requestHash)
          throw new HttpError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Este intento ya tiene una solicitud. Consultá su estado.",
          );
        return this.statusFor(tx, previous, now);
      }
      const legacy = await tx
        .selectFrom("digital_orders")
        .select("id")
        .where("attempt_hash", "=", attemptHash)
        .executeTakeFirst();
      if (legacy)
        return {
          state: "confirmed",
          order: await new OrdersService(tx, () => now).receipt(legacy.id),
        };
      const { cart, offer } = await currentCart(tx, input.codes, now);
      if (cart.unavailable.length || cart.revision !== input.revision)
        throw changed();
      const mailId = await enqueue(tx, now);
      const row = await tx
        .insertInto("digital_order_requests")
        .values({
          id: randomUUID(),
          attempt_hash: attemptHash,
          request_hash: requestHash,
          customer_name: name,
          customer_surname: surname,
          customer_dni: input.dni,
          customer_email: email,
          item_codes: input.codes,
          original_items: JSON.stringify(reviewItems(offer)),
          original_revision: cart.revision,
          original_total_cents: cart.totalCents,
          generation: 1,
          mail_id: mailId,
          order_id: null,
          last_requested_at: now,
          expires_at: new Date(now.getTime() + orderRequestValidityMs),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return this.statusFor(tx, row, now);
    });
  }

  async status(attempt: string) {
    return this.db.transaction().execute(async (tx) => {
      const hash = hashRequest(attempt);
      await lockAttempt(tx, hash);
      const row = await tx
        .selectFrom("digital_order_requests")
        .selectAll()
        .where("attempt_hash", "=", hash)
        .executeTakeFirst();
      if (!row) throw missing();
      return this.statusFor(tx, row, this.clock());
    });
  }

  resend(attempt: string) {
    return this.db.transaction().execute(async (tx) => {
      const row = await tx
        .selectFrom("digital_order_requests")
        .selectAll()
        .where("attempt_hash", "=", hashRequest(attempt))
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw missing();
      const now = this.clock();
      pending(row, now);
      if (row.order_id) return this.statusFor(tx, row, now);
      if (
        row.generation > orderMaxResends ||
        now.getTime() < row.last_requested_at.getTime() + orderResendDelayMs
      )
        throw new HttpError(
          429,
          "ORDER_RESEND_LIMIT",
          "Todavía no podés pedir otro enlace para esta solicitud.",
        );
      const mailId = await enqueue(tx, now);
      const updated = await tx
        .updateTable("digital_order_requests")
        .set({
          generation: row.generation + 1,
          mail_id: mailId,
          last_requested_at: now,
        })
        .where("id", "=", row.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      return this.statusFor(tx, updated, now);
    });
  }

  private async findLink(db: Database, token: string, now: Date, lock = false) {
    const proof = readOrderLink(this.linkSecret, token);
    if (!proof) throw missing();
    let query = db
      .selectFrom("digital_order_requests")
      .selectAll()
      .where("id", "=", proof.id)
      .where("generation", "=", proof.generation);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row) throw missing();
    return pending(row, now);
  }

  preview(token: string): Promise<OrderConfirmationPreview> {
    return this.db
      .transaction()
      .setIsolationLevel("repeatable read")
      .setAccessMode("read only")
      .execute(async (tx) => {
        const now = this.clock();
        const row = await this.findLink(tx, token, now);
        if (row.order_id)
          return {
            state: "confirmed",
            order: await new OrdersService(tx, () => now).receipt(row.order_id),
          };
        const { cart, offer } = await currentCart(tx, row.item_codes!, now);
        const original = new Map(row.original_items?.map((item) => [item.code, item]));
        const changed = row.original_revision !== cart.revision;
        return {
          state: "review",
          cart,
          originalTotalCents: Number(row.original_total_cents),
          changed,
          pricesChanged: row.original_items
            ? reviewItems(offer).some(
                (item) => original.get(item.code)?.priceRevision !== item.priceRevision,
              )
            : changed && cart.unavailable.length === 0,
          unavailableLines: cart.unavailable.map((code) => ({
            code,
            name: original.get(code)?.name ?? null,
          })),
        };
      });
  }

  confirm(token: string, revision: string): Promise<RecoveredOrder> {
    return withCoordinatedTransaction(this.db, async (tx) => {
      const now = this.clock();
      const row = await this.findLink(tx, token, now, true);
      if (row.order_id)
        return new OrdersService(tx, () => now).receipt(row.order_id);
      const offer = await currentCart(tx, row.item_codes!, now);
      if (offer.cart.items.length === 0 || offer.cart.revision !== revision)
        throw changed();
      const { id, order } = await recordOrder(
        tx,
        {
          name: row.customer_name!,
          surname: row.customer_surname!,
          email: row.customer_email!,
          dni: row.customer_dni!,
        },
        offer,
        row.attempt_hash,
        row.request_hash,
        now,
      );
      await tx
        .updateTable("digital_order_requests")
        .set({
          order_id: id,
          customer_name: null,
          customer_surname: null,
          customer_dni: null,
          customer_email: null,
          item_codes: null,
          original_items: null,
          original_revision: null,
          original_total_cents: null,
          mail_id: null,
        })
        .where("id", "=", row.id)
        .executeTakeFirstOrThrow();
      return { ...order, codes: offer.cart.items.map(({ code }) => code) };
    });
  }

  cancel(token: string): Promise<void> {
    return this.db.transaction().execute(async (tx) => {
      const row = await this.findLink(tx, token, this.clock(), true);
      if (row.order_id)
        throw new HttpError(
          409,
          "ORDER_REQUEST_ALREADY_CONFIRMED",
          "El pedido ya se confirmó y quedó registrado.",
        );
      await tx
        .deleteFrom("digital_order_requests")
        .where("id", "=", row.id)
        .executeTakeFirstOrThrow();
    });
  }
}
