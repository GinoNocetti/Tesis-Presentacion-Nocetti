import { sql, type Kysely } from "kysely";
import type { DatabaseSchema } from "../../database/types.js";
import {
  orderMailEvent,
  orderMailEvents,
  orderMailUncertain,
} from "./mail-policy.js";
import { orderLinkToken } from "./order-link.js";
import { formatOrderDateTime, OrderValidityDays } from "@reinventarse/contracts";
import { orderExpiresAt } from "./order-lifetime.js";

interface OrderMail {
  code: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type OrderMailOutcome = "accepted" | "retry" | "rejected" | "uncertain";
export type OrderMailTransport = (
  message: OrderMail,
) => Promise<OrderMailOutcome>;

export type OrderMailLinks = { origin: string; secret: string };

export function removeExpiredOrderRequests(
  db: Kysely<DatabaseSchema>,
  now: Date,
) {
  return db
    .deleteFrom("digital_order_requests")
    .where("order_id", "is", null)
    .where("expires_at", "<=", now)
    .execute();
}

const currency = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
});
const leaseMs = 60_000;
const maxAttempts = 5;

function escapeMailHtml(value: string) {
  return value.replace(/[&<>"']/gu, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  );
}

const paragraph = (text: string) => `<p>${escapeMailHtml(text)}</p>`;
const mailLink = (url: string, label: string) =>
  `<p><a href="${escapeMailHtml(url)}">${escapeMailHtml(label)}</a></p>`;

function mailHtml(paragraphs: readonly string[]) {
  return `<!doctype html><html lang="es-AR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="font:16px/1.5 Arial,sans-serif;color:#24332c;margin:16px">${paragraphs.join("")}</body></html>`;
}

function formatOrderRequest(code: string, to: string, link: string, expiresAt: Date): OrderMail {
  const instruction = "Para generar tu pedido, abrí el enlace y presioná el botón";
  const deadline = `Podés confirmar hasta el ${formatOrderDateTime(expiresAt)}.`;
  const ignore = "Si no hiciste esta solicitud, podés ignorar este correo.";
  return {
    code,
    to,
    subject: "Confirmá tu solicitud de pedido · Reinventarse",
    text: [
      `${instruction} «Confirmar pedido» en la tienda.`,
      link,
      deadline,
      ignore,
    ].join("\n\n"),
    html: mailHtml([
      `<p>${instruction} <strong>Confirmar pedido</strong> en la tienda.</p>`,
      mailLink(link, "Abrir confirmación del pedido"),
      paragraph(deadline),
      paragraph(ignore),
    ]),
  };
}

export function formatOrderConfirmation(
  order: {
    code: string;
    customer_email: string;
    total_cents: string;
    created_at: Date;
  },
  lines: readonly { item_name: string; informed_cents: number }[],
  origin?: string,
): OrderMail {
  const intro = "Tu pedido fue generado correctamente.";
  const code = `Tu código de pedido es ${order.code}.`;
  const items = lines.map(
    (line) => `${line.item_name} · ${currency.format(line.informed_cents / 100)}`,
  );
  const total = `Total informado: ${currency.format(Number(order.total_cents) / 100)}`;
  const present = "Presentá este código en el local. Puede presentarlo otra persona.";
  const consultation = "Consultá el pedido con tu código en el siguiente enlace:";
  const link = origin ? `${origin}/tienda/carrito#consultar-pedido` : undefined;
  const deadline = `El pedido tiene una vigencia de ${OrderValidityDays} días corridos desde su confirmación. Vence el ${formatOrderDateTime(orderExpiresAt(order.created_at))}.`;
  const payment = "El pedido no reserva prendas ni congela precios. Revisamos disponibilidad y precios al momento de la compra. El pago se realiza en el local.";
  return {
    code: order.code,
    to: order.customer_email,
    subject: `Pedido ${order.code} · Reinventarse`,
    text: [
      intro,
      code,
      items.map((item) => `- ${item}`).join("\n"),
      total,
      present,
      ...(link ? [consultation, link] : []),
      deadline,
      payment,
    ].filter(Boolean).join("\n\n"),
    html: mailHtml([
      paragraph(intro),
      paragraph(code),
      `<ul>${items.map((item) => `<li>${escapeMailHtml(item)}</li>`).join("")}</ul>`,
      paragraph(total),
      paragraph(present),
      ...(link ? [paragraph(consultation), mailLink(link, "Consultar pedido")] : []),
      paragraph(deadline),
      paragraph(payment),
    ]),
  };
}

export async function dispatchOrderMail(
  db: Kysely<DatabaseSchema>,
  send: OrderMailTransport,
  clock = () => new Date(),
  links?: OrderMailLinks,
): Promise<boolean> {
  const now = clock();
  const expiry = new Date(now.getTime() + leaseMs);
  // An expired lease can represent a message already accepted by the provider.
  await db
    .updateTable("f11_mail_outbox")
    .set({
      status: "failed",
      lease_until: null,
      last_error_code: orderMailUncertain,
    })
    .where("message_type", "in", orderMailEvents)
    .where("status", "=", "leased")
    .where("lease_until", "<=", now)
    .execute();

  const job = await db.transaction().execute(async (tx) => {
    const entry = await tx
      .selectFrom("f11_mail_outbox")
      .select(["id", "message_type"])
      .where("message_type", "in", links ? orderMailEvents : [orderMailEvent])
      .where("status", "=", "pending")
      .where("available_at", "<=", now)
      .orderBy("available_at")
      .orderBy("id")
      .limit(1)
      .forUpdate()
      .skipLocked()
      .executeTakeFirst();
    if (!entry) return null;
    if (entry.message_type !== orderMailEvent) {
      const request = await tx
        .selectFrom("digital_order_requests")
        .select(["id", "generation", "customer_email", "expires_at"])
        .where("mail_id", "=", entry.id)
        .where("expires_at", ">", now)
        .executeTakeFirst();
      if (!request?.customer_email) {
        await tx
          .updateTable("f11_mail_outbox")
          .set({ status: "failed", last_error_code: "order_request_inactive" })
          .where("id", "=", entry.id)
          .execute();
        return { skipped: true } as const;
      }
      const token = orderLinkToken(
        links!.secret,
        request.id,
        request.generation,
      );
      const { attempt_count: attempt } = await tx
        .updateTable("f11_mail_outbox")
        .set({
          status: "leased",
          lease_until: expiry,
          attempt_count: sql`attempt_count + 1`,
        })
        .where("id", "=", entry.id)
        .returning("attempt_count")
        .executeTakeFirstOrThrow();
      const message = formatOrderRequest(
        `solicitud-${entry.id}`,
        request.customer_email,
        `${links!.origin}/tienda/pedidos/confirmar#${token}`,
        request.expires_at,
      );
      return { id: entry.id, attempt, message };
    }
    const { attempt_count: attempt } = await tx
      .updateTable("f11_mail_outbox")
      .set({
        status: "leased",
        lease_until: expiry,
        attempt_count: sql`attempt_count + 1`,
      })
      .where("id", "=", entry.id)
      .returning("attempt_count")
      .executeTakeFirstOrThrow();

    const order = await tx
      .selectFrom("digital_orders")
      .select(["id", "code", "customer_email", "total_cents", "created_at"])
      .where("mail_id", "=", entry.id)
      .executeTakeFirstOrThrow();
    const lines = await tx
      .selectFrom("digital_order_lines")
      .select(["item_name", "informed_cents"])
      .where("order_id", "=", order.id)
      .orderBy("ordinal")
      .execute();
    const message = formatOrderConfirmation(order, lines, links?.origin);
    return { id: entry.id, attempt, message };
  });
  if (!job) return false;
  if ("skipped" in job) return true;

  let outcome: OrderMailOutcome = "uncertain";
  try {
    outcome = await send(job.message);
  } catch {
    // A network failure can happen after acceptance.
  }
  const resolvedAt = clock();
  const retry = outcome === "retry" && job.attempt < maxAttempts;
  await db
    .updateTable("f11_mail_outbox")
    .set({
      status:
        outcome === "accepted" ? "delivered" : retry ? "pending" : "failed",
      lease_until: null,
      ...(retry
        ? {
            available_at: new Date(
              resolvedAt.getTime() + 60_000 * 2 ** (job.attempt - 1),
            ),
          }
        : {}),
      delivered_at: outcome === "accepted" ? resolvedAt : null,
      last_error_code:
        outcome === "accepted"
          ? null
          : outcome === "uncertain"
            ? orderMailUncertain
            : retry
              ? "order_mail_retry"
              : outcome === "retry"
                ? "order_mail_retry_exhausted"
                : "order_mail_rejected",
    })
    .where("id", "=", job.id)
    .where("status", "=", "leased")
    .where("lease_until", "=", expiry)
    .execute();
  return true;
}

export function startOrderMailWorker(
  db: Kysely<DatabaseSchema>,
  send: OrderMailTransport | undefined,
  onError: () => void,
  links?: OrderMailLinks,
) {
  let work: Promise<void> | undefined;
  let nextCleanup = 0;
  function tick() {
    if (work) return;
    work = (async () => {
      const now = Date.now();
      if (links && now >= nextCleanup) {
        await removeExpiredOrderRequests(db, new Date(now));
        nextCleanup = now + 60_000;
      }
      if (!send) return;
      for (
        let count = 0;
        count < 10 && (await dispatchOrderMail(db, send, undefined, links));
        count++
      ) {
        // Drain a bounded batch so shutdown only waits on active work.
      }
    })()
      .catch(onError)
      .finally(() => {
        work = undefined;
      });
  }
  const timer = setInterval(tick, 5000).unref();
  tick();
  return async () => {
    clearInterval(timer);
    await work;
  };
}
