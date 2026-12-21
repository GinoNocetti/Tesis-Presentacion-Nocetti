import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { buildApp } from "../apps/api/src/app/build-app.js";
import type { Kysely } from "kysely";
import type { SaleQuoteRequest } from "@reinventarse/contracts";
import type { DatabaseSchema } from "../apps/api/src/database/types.js";
import { PricingService } from "../apps/api/src/modules/f03/application/pricing-service.js";
import { dispatchSaleAnalytics } from "../apps/api/src/modules/f05/application/analytics-outbox.js";
import { SalesService } from "../apps/api/src/modules/f05/application/sales-service.js";
import { measurementBody } from "../apps/api/src/modules/f08/google-analytics.js";
import {
  startOrderMailWorker,
  type OrderMailTransport,
  type OrderMailLinks,
} from "../apps/api/src/modules/f11/mail.js";
import { OrdersService } from "../apps/api/src/modules/f11/orders.js";
import type { StaffActor } from "../apps/api/src/modules/security/application/admin-session-service.js";

type Database = Kysely<DatabaseSchema>;
const fixtures = [
  ["total", "Compra total", [1, 2]],
  ["parcial", "Compra parcial · una prenda ya vendida", [3, 4]],
  ["agotado", "Sin prendas disponibles", [5]],
  ["precio", "Importe informado distinto del vigente", [8]],
  ["rechazo", "Correo rechazado", [9]],
  ["incierto", "Correo aceptado con respuesta perdida", [10]],
  ["cuota", "Cuota temporal · reintento automático", [11]],
  ["concretado", "Pedido ya concretado", [13]],
  ["descartado", "Pedido ya descartado", [14]],
  ["competencia-a", "Dos pedidos por la misma prenda · A", [15]],
  ["competencia-b", "Dos pedidos por la misma prenda · B", [15]],
] as const;

export async function seedF11Orders(
  db: Database,
  actor: StaffActor,
  output: string,
) {
  const orders = new OrdersService(db);
  const sales = new SalesService(db);
  const entries = [];
  let needsPriceChange = false;
  for (const [index, [alias, description, itemNumbers]] of fixtures.entries()) {
    const codes = itemNumbers.map(String);
    const email = `${alias}@example.invalid`;
    const existing = await db
      .selectFrom("digital_orders")
      .select(["id", "code", "status"])
      .where("customer_email", "=", email)
      .executeTakeFirst();
    const key = `11000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
    const code =
      existing?.code ??
      (
        await orders.create(key, {
          codes,
          name: `Pedido sintético · ${alias}`,
          email,
          revision: (await orders.cart(codes)).revision,
        })
      ).code;
    const { id } =
      existing ??
      (await db
        .selectFrom("digital_orders")
        .select("id")
        .where("code", "=", code)
        .executeTakeFirstOrThrow());
    entries.push({
      escenario: description,
      prendas: codes,
      codigo: code,
      gestion: `/gestion/pedidos/${id}`,
    });
    if (alias === "precio") needsPriceChange = true;
    if (alias === "descartado" && existing?.status !== "discarded")
      await orders.discard(actor, id, "Descarte de ejemplo para la demo");
    if (alias === "concretado" && existing?.status !== "completed")
      await sell(codes, "sale-from-order", id);
  }

  async function sell(codes: string[], attempt: string, orderId?: string) {
    const remaining = await db
      .selectFrom("inventory_items")
      .select("code")
      .where("code", "in", codes)
      .where("status", "=", "available")
      .execute();
    if (remaining.length !== codes.length) return;
    const input: SaleQuoteRequest = {
      codes,
      funding: { kind: "external" },
      ...(orderId ? { orderId } : {}),
    };
    const quote = await sales.quote(actor, input);
    await sales.confirm(actor, `f11-fixture-${attempt}`, {
      ...input,
      revision: quote.revision,
      external: { amount: quote.external, method: "cash" },
    });
  }
  await sell(["4"], "physical-partial");
  await sell(["5"], "physical-all");
  if (needsPriceChange) {
    const pricing = new PricingService(db);
    const label = "F10 · Lila";
    const tariff = (await pricing.listTariffs()).find(
      (entry) => entry.label === label,
    );
    if (tariff?.priceCents === 2430000)
      await pricing.upsertTariff(
        { label, priceCents: 2630000, expectedVersion: tariff.version },
        new Date(),
      );
  }
  await writeFile(
    path.join(output, "escenarios.json"),
    JSON.stringify(entries, null, 2),
  );
}

async function readLines(filename: string): Promise<unknown[]> {
  const data = await readFile(filename, "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return "";
    },
  );
  // Ignore a line that an active worker has not finished writing yet.
  return data.split("\n").slice(0, -1).filter(Boolean)
    .map((line) => JSON.parse(line) as unknown);
}

export function isSyntheticOrderRecipient(email: string) {
  const address = email.trim().toLowerCase();
  return address.endsWith("@example.invalid") || address.endsWith("@outlook.test");
}

export function localF11OrderMail(
  db: Database,
  output: string,
  onError: () => void,
  links?: OrderMailLinks,
  externalMail?: OrderMailTransport,
) {
  const mailFile = path.join(output, "correo.jsonl");
  const quota = new Set<string>();
  const capture: OrderMailTransport = async (message) => {
    if (!isSyntheticOrderRecipient(message.to))
      return externalMail ? externalMail(message) : "rejected";
    if (message.to === "rechazo@example.invalid") return "rejected";
    if (message.to === "cuota@example.invalid" && !quota.has(message.code)) {
      quota.add(message.code);
      return "retry";
    }
    await appendFile(mailFile, JSON.stringify(message) + "\n");
    return message.to === "incierto@example.invalid" ? "uncertain" : "accepted";
  };
  return {
    mail: () => readLines(mailFile),
    stop: startOrderMailWorker(db, capture, onError, links),
  };
}

export function registerLocalF11Mailbox(
  app: Pick<Awaited<ReturnType<typeof buildApp>>, "get">,
  selector: string,
  mail: () => Promise<unknown[]>,
) {
  app.get(`${selector}/correo`, { config: { isPublic: true } }, async (_request, reply) =>
    reply.header("Cache-Control", "no-store").send(await mail()));
  app.get(`${selector}/correo/visor`, { config: { isPublic: true } }, async (_request, reply) => {
    const escape = (value: string) => value.replace(/[&<>"']/g, (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
    );
    const items = (await mail()).slice(-20).reverse().map((raw) => {
      const message = raw as { subject: string; text: string; to: string; html?: string };
      const link = message.text.match(/\/tienda\/pedidos\/confirmar#[a-f0-9-]{36}\.[1-4]\.[A-Za-z0-9_-]{43}(?=\s|$)/u)?.[0];
      return `<article><h2>${escape(message.subject)}</h2><p>${escape(message.to)}</p>
        ${link ? `<a href="${escape(link)}">Abrir confirmación del pedido</a>` : ""}
        <pre style="white-space:pre-wrap;overflow-wrap:anywhere">${escape(message.text)}</pre>
        ${message.html ? `<details><summary>Ver versión HTML</summary><iframe
          sandbox loading="lazy" title="Versión HTML del correo"
          style="width:100%;height:26rem;max-height:65vh;box-sizing:border-box"
          srcdoc="${escape(message.html)}"></iframe></details>` : ""}
      </article>`;
    });
    return reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer")
      .type("text/html; charset=utf-8").send(`<!doctype html><html lang="es-AR"><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1"><title>Buzón simulado</title>
        <main><h1>Buzón simulado</h1><p><a href="${selector}/correo/visor">Actualizar buzón</a></p>
        ${items.length ? items.join("<hr>") : "<p>Todavía no hay correos.</p>"}</main></html>`);
  });
}

export function localF11Workers(
  db: Database,
  output: string,
  onError: () => void,
  links?: OrderMailLinks,
  personalMail?: { recipient: string; send: OrderMailTransport },
) {
  const local = localF11OrderMail(db, output, onError, links, async (message) =>
    personalMail && message.to.trim().toLowerCase() === personalMail.recipient
      ? personalMail.send(message)
      : "rejected",
  );
  const analyticsFile = path.join(output, "ventas-analitica.jsonl");
  let work: Promise<unknown> | undefined;
  function drain() {
    work ??= (async () => {
      for (let count = 0; count < 10; count++) {
        const processed = await dispatchSaleAnalytics(db, {
          async send(payload) {
            await appendFile(
              analyticsFile,
              JSON.stringify(measurementBody(payload, "808.110")) + "\n",
            );
            return "delivered";
          },
        });
        if (!processed) break;
      }
    })()
      .catch(onError)
      .finally(() => {
        work = undefined;
      });
  }
  const timer = setInterval(drain, 4000).unref();
  drain();
  return {
    mail: local.mail,
    analytics: () => readLines(analyticsFile),
    async stop() {
      clearInterval(timer);
      await Promise.all([local.stop(), work]);
    },
  };
}
