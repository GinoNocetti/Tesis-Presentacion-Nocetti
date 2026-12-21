import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { sql } from "kysely";
import { createDatabase } from "../apps/api/src/database/connection.js";
import { parseConfig } from "../apps/api/src/config.js";
import { saleConfirmedEvent } from "../apps/api/src/modules/f05/application/analytics-outbox.js";
import { formatOrderConfirmation } from "../apps/api/src/modules/f11/mail.js";
import { orderMailUncertain } from "../apps/api/src/modules/f11/mail-policy.js";

const demo = "http://127.0.0.1:43254";
const prefix = "/__f11";
const url = URL.parse(process.env.F11_UAT_DATABASE_URL ?? "");
if (
  process.env.NODE_ENV === "production" ||
  !url ||
  url.protocol !== "postgresql:" ||
  url.hostname !== "127.0.0.1" ||
  url.port !== "55944" ||
  url.pathname !== "/reinventarse_f11_demo" ||
  url.username !== "reinventarse" ||
  url.search ||
  url.hash
)
  throw new Error("La revisión requiere la base sintética local de F11.");

const runtime = createDatabase(
  parseConfig({
    NODE_ENV: "test",
    DATABASE_URL: url.href,
    DATABASE_POOL_MAX: "2",
  }),
);
const db = runtime.database;
const output = new URL("../../f11/.runtime/", import.meta.url);
const tokens = await readFile(
  new URL("../apps/web/src/color-tokens.css", import.meta.url),
  "utf8",
);
const date = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "short",
  timeStyle: "medium",
  timeZone: "America/Argentina/Buenos_Aires",
});
const currency = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
});
const esc = (value: string | number) =>
  String(value).replace(
    /[&<>"']/gu,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ] ?? char,
  );
const badge = (text: string, tone = "neutral") =>
  `<span class="tag ${tone}">${esc(text)}</span>`;

async function captures<T>(filename: string): Promise<T[]> {
  const data = await readFile(new URL(filename, output), "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return "";
    },
  );
  // El receptor agrega cada registro con un salto final. La última línea puede estar en escritura.
  return data
    .split("\n")
    .slice(0, -1)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);
}

function page(title: string, content: string) {
  return `<!doctype html><html lang="es-AR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Demo F11</title>
<style>
${tokens}
* { box-sizing: border-box; } body { margin: 0; background: var(--color-canvas); color: var(--color-text); font: 1rem/1.55 system-ui,sans-serif; }
main { max-width: 67rem; margin: auto; padding: clamp(1rem,4vw,2.5rem); }
nav,form,.row,.tags { display: flex; flex-wrap: wrap; gap: .55rem 1rem; align-items: center; }
nav { padding-bottom: 1rem; border-bottom: 1px solid var(--color-border-subtle); }
a { color: var(--color-link); text-underline-offset: .2em; } [aria-current] { font-weight: 700; }
h1 { margin-bottom: .35rem; font-size: clamp(1.7rem,5vw,2.4rem); line-height: 1.2; }
h2 { font-size: 1.1rem; } .muted, dt { color: var(--color-text-muted); } p { margin-block: .5rem 1rem; }
.card { margin-block: .7rem; padding: .9rem 1rem; background: var(--color-surface); border: 1px solid var(--color-border-subtle); border-radius: .75rem; overflow-wrap: anywhere; }
.group { margin-block: 1.4rem; } summary { cursor: pointer; padding-block: .25rem; }
summary .row { display: inline-flex; vertical-align: middle; } .tag { display: inline-block; border-radius: .4rem; padding: .15rem .55rem; background: var(--color-surface-neutral); font-size: .85rem; font-weight: 600; }
.ok { color: var(--color-success-text); background: var(--color-success-surface); } .warn { color: var(--color-warning-accent); background: var(--color-warning-surface); } .bad { color: var(--color-error-text); background: var(--color-error-surface); }
dl { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,13rem),1fr)); gap: .65rem; } dd { margin: 0; }
.message { padding: 1rem; border: 1px solid var(--color-border-subtle); border-radius: .5rem; background: var(--color-surface-subdued); white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
.money { font-variant-numeric: tabular-nums; } ul { padding-inline-start: 1.15rem; }
label { display: grid; gap: .3rem; } input,select,button { font: inherit; min-height: 2.75rem; max-width: 100%; padding: .35rem .65rem; border: 1px solid var(--color-border-control); border-radius: .4rem; background: var(--color-surface); color: inherit; }
button { align-self: end; background: var(--color-action-primary); color: var(--color-action-primary-text); cursor: pointer; }
:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 3px; }
</style></head><body><main>
<nav aria-label="Validación F11"><a href="${demo}${prefix}">Perfiles de prueba</a>
<a href="${prefix}/correo"${title === "Correo de confirmación" ? ' aria-current="page"' : ""}>Correo</a>
<a href="${prefix}/analitica"${title === "Analítica de ventas" ? ' aria-current="page"' : ""}>Analytics</a>
<a href="${demo}/gestion/pedidos">Pedidos en Gestión</a></nav>
<h1>${esc(title)}</h1>${content}</main></body></html>`;
}

type MailState = "accepted" | "failed" | "uncertain" | "retry" | "pending";
const mailLabels: Record<MailState, string> = {
  accepted: "Aceptado",
  failed: "Fallido",
  uncertain: "Resultado incierto",
  retry: "Reintento programado",
  pending: "Pendiente",
};
type Mail = ReturnType<typeof formatOrderConfirmation>;

async function mailPage(params: URLSearchParams) {
  const readModel = db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (tx) => {
      const orders = await tx
        .selectFrom("digital_orders as o")
        .innerJoin("f11_mail_outbox as m", "m.id", "o.mail_id")
        .select([
          "o.id",
          "o.code",
          "o.customer_email",
          "o.total_cents",
          "m.status",
          "m.last_error_code",
          "m.attempt_count",
          "m.available_at",
          "m.delivered_at",
          "m.created_at",
        ])
        .orderBy("m.created_at", "desc")
        .orderBy("o.code")
        .execute();
      const lines = await tx
        .selectFrom("digital_order_lines")
        .select(["order_id", "item_name", "informed_cents"])
        .orderBy("order_id")
        .orderBy("ordinal")
        .execute();
      return { orders, lines };
    });
  const [{ orders, lines }, received] = await Promise.all([
    readModel,
    captures<Mail>("correo.jsonl"),
  ]);
  const captured = new Map(received.map((message) => [message.code, message]));
  const linesByOrder = Map.groupBy(lines, (line) => line.order_id);
  const search = (params.get("q") ?? "").trim().slice(0, 120);
  const filter = params.get("estado") ?? "";
  const entries = orders.map((order) => {
    const recorded = captured.get(order.code);
    const mail =
      recorded ??
      formatOrderConfirmation(order, linesByOrder.get(order.id) ?? []);
    const to = mail.to.toLowerCase().endsWith("@example.invalid")
      ? mail.to
      : "Dirección fuera del dominio de prueba";
    const quota =
      order.customer_email === "cuota@example.invalid" &&
      order.attempt_count > 0;
    const state: MailState =
      order.status === "delivered"
        ? "accepted"
        : order.last_error_code === orderMailUncertain
          ? "uncertain"
          : order.status === "failed"
            ? "failed"
            : order.last_error_code === "order_mail_retry"
              ? "retry"
              : "pending";
    return { order, recorded, mail, to, quota, state };
  });
  const shown = entries.filter(
    ({ order, to, quota, state }) =>
      ((!Object.hasOwn(mailLabels, filter) && filter !== "quota") ||
        (filter === "quota" ? quota : filter === state)) &&
      `${order.code} ${to}`.toLowerCase().includes(search.toLowerCase()),
  );
  return page(
    "Correo de confirmación",
    `
<p class="muted">Buzón sintético de solo lectura. Abrí un pedido para ver el asunto y el mensaje en el formato de texto plano implementado.</p>
<form method="get">
<label>Código o destinatario<input type="search" name="q" value="${esc(search)}"></label>
<label>Estado o escenario<select name="estado">
<option value="">Todos</option>
${Object.entries({ ...mailLabels, quota: "Reintento por cuota" })
  .map(
    ([key, label]) =>
      `<option value="${key}"${filter === key ? " selected" : ""}>${label}</option>`,
  )
  .join("")}
</select></label><button>Filtrar</button><a href="${prefix}/correo">Limpiar filtros y actualizar</a></form>
<p class="muted">${shown.length} de ${orders.length} pedidos</p>
${
  shown
    .map(
      ({
        order,
        recorded,
        mail,
        to,
        quota,
        state,
      }) => `<details class="card"${shown.length === 1 ? " open" : ""}>
<summary><span class="row"><strong>${esc(order.code)}</strong>${esc(to)}
${badge(mailLabels[state], state === "accepted" ? "ok" : state === "failed" ? "bad" : "warn")}
${quota ? badge("Cuota temporal", "warn") : ""}</span></summary>
<dl><div><dt>Destinatario</dt><dd>${esc(to)}</dd></div>
<div><dt>Intentos</dt><dd>${order.attempt_count}${quota && state === "accepted" && order.attempt_count > 1 ? " · aceptado tras reintento" : ""}</dd></div>
<div><dt>En cola desde</dt><dd>${date.format(order.created_at)}</dd></div>
${order.delivered_at ? `<div><dt>Aceptado a las</dt><dd>${date.format(order.delivered_at)}</dd></div>` : ""}
${state === "retry" ? `<div><dt>Próximo intento</dt><dd>${date.format(order.available_at)}</dd></div>` : ""}</dl>
<p><strong>Asunto</strong> · ${esc(mail.subject)}</p>
<p><strong>${recorded ? "Mensaje capturado" : "Vista previa del mensaje"}</strong>${recorded && state === "uncertain" ? " · el envío sigue registrado como incierto" : recorded ? "" : " · el buzón todavía no tiene una copia capturada"}</p>
<pre class="message">${esc(mail.text)}</pre>
<a href="${demo}/gestion/pedidos/${esc(order.id)}">Abrir pedido en Gestión</a></details>`,
    )
    .join("") || '<p class="card">No hay pedidos para esos filtros.</p>'
}`,
  );
}

interface EventParams {
  event_id: string;
  transaction_id: string;
  currency: "ARS";
  value: number;
  rv_units: number;
  rv_channel?: "order";
}
interface Receipt {
  timestamp_micros: number;
  events: { name: string; params: EventParams }[];
}

async function analyticsPage() {
  const readModel = db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (tx) => {
      const sales = await tx
        .selectFrom("economic_sales as s")
        .leftJoin("digital_orders as o", "o.sale_id", "s.id")
        .select(["s.id", "s.registered_at", "o.code as order_code"])
        .select(
          sql<boolean>`exists (
        select 1 from economic_corrections as c where c.kind = 'exchange'
        and c.after_state #>> '{data,saleId}' = s.id::text
      )`.as("replacement"),
        )
        .orderBy("s.registered_at", "desc")
        .orderBy("s.id")
        .execute();
      const tasks = await tx
        .selectFrom("outbox_messages")
        .select(["payload", "status"])
        .where("message_type", "=", saleConfirmedEvent)
        .orderBy("created_at")
        .execute();
      return { sales, tasks };
    });
  const [{ sales, tasks }, receipts] = await Promise.all([
    readModel,
    captures<Receipt>("ventas-analitica.jsonl"),
  ]);
  const events = receipts.flatMap(({ timestamp_micros, events }) =>
    events.map((event) => ({
      ...event,
      at: new Date(timestamp_micros / 1000),
    })),
  );
  const confirmations = events.filter(
    ({ name }) => name === "rv_sale_confirmed",
  );
  const bySale = Map.groupBy(
    confirmations,
    ({ params }) => params.transaction_id,
  );
  const tasksBySale = Map.groupBy(tasks, ({ payload }) =>
    String(payload.transactionId),
  );
  const known = new Set(sales.map(({ id }) => id));
  const unmatched = confirmations.filter(
    ({ params }) => !known.has(params.transaction_id),
  );
  const audited = sales.filter(
    ({ replacement, id }) =>
      !replacement || bySale.has(id) || tasksBySale.has(id),
  );
  const once = audited.filter(({ id }) => bySale.get(id)?.length === 1).length;
  const duplicates = audited.filter(
    ({ id }) => (bySale.get(id)?.length ?? 0) > 1,
  ).length;
  const revisions = events.filter(({ name }) => name !== "rv_sale_confirmed");
  const eventList = (items: typeof events) =>
    `<ul>${items
      .map(
        ({ name, at, params }) => `<li>
  <strong>${esc(name)}</strong> · ${date.format(at)} · <span class="money">${currency.format(params.value)}</span>
  · ${esc(params.rv_units)} unidades<br><small>ID del evento <code>${esc(params.event_id)}</code></small></li>`,
      )
      .join("")}</ul>`;
  const saleCards = (records: typeof sales) =>
    records
      .map(({ id, order_code, registered_at }) => {
        const captured = bySale.get(id) ?? [];
        const queued = tasksBySale.get(id) ?? [];
        const count = captured.length;
        const amount = captured[0]?.params.value ?? queued[0]?.payload.value;
        const wrongChannel = captured.some(
          ({ params }) =>
            (params.rv_channel === "order") !== Boolean(order_code),
        );
        return `<details class="card">
<summary><span class="row"><strong>Venta ${esc(id.slice(0, 8))}</strong>${order_code ? esc(order_code) : ""}
${typeof amount === "number" || typeof amount === "string" ? `<span class="money">${currency.format(Number(amount))}</span>` : ""}
${badge(`${count} ${count === 1 ? "confirmación capturada" : "confirmaciones capturadas"}`, count === 1 ? "ok" : count > 1 ? "bad" : "warn")}
${wrongChannel ? badge("Canal del evento inconsistente", "bad") : ""}</span></summary>
<p>${date.format(registered_at)} · ID de venta <code>${esc(id)}</code></p>
<p>${queued.length} ${queued.length === 1 ? "tarea de confirmación" : "tareas de confirmación"} en cola histórica
${queued.length ? `· ${queued.map(({ status }) => ({ delivered: "entregada", pending: "pendiente", leased: "en proceso", failed: "fallida" })[status]).join(", ")}` : ""}</p>
${count ? eventList(captured) : ""}
<a href="${demo}/gestion/ventas?vista=historial&amp;detalle=venta&amp;referencia=${esc(id)}">Abrir venta en Gestión</a></details>`;
      })
      .join("") || '<p class="card">Todavía no hay ventas para este canal.</p>';

  return page(
    "Analítica de ventas",
    `
<p class="muted">Comparación entre ventas registradas y eventos de confirmación que recibió el colector local. El importe del evento corresponde a la venta en el momento de confirmar.</p>
<p class="tags">${badge(`${once} de ${audited.length} ventas con un evento`, once === audited.length && !unmatched.length ? "ok" : "warn")}
${badge(`${duplicates} con duplicados`, duplicates ? "bad" : "neutral")}
${badge(`${audited.length - once - duplicates} sin evento`, audited.length - once - duplicates ? "warn" : "neutral")}</p>
<p><a href="${prefix}/analitica">Actualizar eventos</a></p>
<section class="group"><h2>Ventas presenciales</h2>${saleCards(audited.filter(({ order_code }) => !order_code))}</section>
<section class="group"><h2>Ventas originadas desde pedidos</h2>${saleCards(audited.filter(({ order_code }) => Boolean(order_code)))}</section>
${unmatched.length ? `<section class="group"><h2>Confirmaciones sin venta asociada</h2>${eventList(unmatched)}</section>` : ""}
<section class="group"><h2>Eventos de correcciones y cambios</h2>
<p class="muted">Se registran por separado y quedan fuera del conteo de confirmaciones de venta. Los reemplazos generados por un cambio pertenecen a este grupo.</p>
${revisions.length ? eventList(revisions.toReversed()) : "<p>Todavía no se capturaron correcciones ni cambios.</p>"}</section>`,
  );
}

const server = createServer(async (request, response) => {
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  );
  if (request.method !== "GET") {
    response.writeHead(405, { Allow: "GET" }).end();
    return;
  }
  try {
    const route = new URL(request.url ?? "/", "http://127.0.0.1:43255");
    if (route.pathname === `${prefix}/correo`)
      response.end(await mailPage(route.searchParams));
    else if (route.pathname === `${prefix}/analitica`)
      response.end(await analyticsPage());
    else
      response
        .writeHead(404)
        .end(
          page(
            "Página no encontrada",
            "<p>Elegí Correo o Analytics para seguir con la validación.</p>",
          ),
        );
  } catch {
    response
      .writeHead(503)
      .end(
        page(
          "No pudimos cargar la revisión",
          "<p>Volvé a abrir Correo o Analytics para reintentar.</p>",
        ),
      );
  }
});
server.listen(43255, "127.0.0.1", () =>
  console.log(
    "Vistas de F11 disponibles en http://127.0.0.1:43255/__f11/correo y /__f11/analitica",
  ),
);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => server.close(() => void runtime.close()));
}
