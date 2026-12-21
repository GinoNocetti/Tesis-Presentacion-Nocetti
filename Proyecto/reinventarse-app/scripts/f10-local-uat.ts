import { randomBytes } from "node:crypto";
import { access, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildApp } from "../apps/api/src/app/build-app.js";
import {
  loadF08AnalyticsReader,
  loadF10Analytics,
  parseConfig,
} from "../apps/api/src/config.js";
import { createDatabase } from "../apps/api/src/database/connection.js";
import { createGmailTransport } from "../apps/api/src/mail/gmail.js";
import {
  listPendingMigrations,
  runMigrations,
  verifyDatabaseConnection,
} from "../apps/api/src/database/migrate.js";
import { InventoryService } from "../apps/api/src/modules/f03/application/inventory-service.js";
import { processF03MediaOutbox } from "../apps/api/src/modules/f03/application/media-cleanup.js";
import { PricingService } from "../apps/api/src/modules/f03/application/pricing-service.js";
import { SupplierService } from "../apps/api/src/modules/f03/application/supplier-service.js";
import { businessDate } from "../apps/api/src/modules/f03/domain/rules.js";
import type { PrivateMediaStore } from "../apps/api/src/modules/f03/infrastructure/media-store.js";
import {
  readClient,
  type CatalogAnalyticsReader,
} from "../apps/api/src/modules/f08/google-analytics.js";
import {
  catalogNavigationSender,
  type NavigationEvent,
} from "../apps/api/src/modules/f10/navigation.js";
import { setPublication } from "../apps/api/src/modules/f10/publication.js";
import { gmailOrderTransport } from "../apps/api/src/modules/f11/gmail-orders.js";
import { seedFrontendDemo, seedFrontendFund } from "./frontend-demo-fixtures.js";
import { localF11Workers, registerLocalF11Mailbox, seedF11Orders } from "./f11-demo-scenarios.js";
import { f11FunctionalFixtures } from "./f11-functional-fixtures.js";
import { AdminSessionService } from "../apps/api/src/modules/security/application/admin-session-service.js";
import {
  InvalidFirebaseIdentityError,
  type FirebaseIdentityProvider,
} from "../apps/api/src/modules/security/application/identity-provider.js";

const frontendDemo = process.argv.includes("--frontend-demo");
const phase = frontendDemo || process.argv.includes("--f11") ? "f11" : "f10";
const isF11 = phase === "f11";
const resumeF11 = isF11 && process.argv.includes("--resume");
const gmailOrders = process.argv.includes("--gmail-orders");
const browserTest = process.argv.includes("--browser-test");
const analyticsReadOnly = process.argv.includes("--analytics-readonly");
if (browserTest && (!isF11 || frontendDemo))
  throw new Error("La prueba de navegador requiere --f11 sin --frontend-demo.");
if (gmailOrders && (!frontendDemo || !resumeF11))
  throw new Error("La prueba Gmail requiere --frontend-demo --resume.");
if (analyticsReadOnly && (isF11 || process.env.F10_GA_TEST_NAVIGATION === "true"))
  throw new Error("La consulta de Analytics en solo lectura requiere la demo F10 sin envío a Google.");
const port = browserTest ? 43257 : frontendDemo ? 43256 : isF11 ? 43254 : 43243;
const databasePort = isF11 ? "55944" : "55943";
const origin = `http://127.0.0.1:${port}`;
const selector = frontendDemo ? "/__demo" : `/__${phase}`;
const databaseName = analyticsReadOnly ? "reinventarse_f10_analytics_review"
  : browserTest ? "reinventarse_f11_browser_test"
  : frontendDemo ? "reinventarse_frontend_demo" : `reinventarse_${phase}_demo`;
const url = URL.parse((frontendDemo ? process.env.FRONTEND_DEMO_DATABASE_URL : isF11 ? process.env.F11_UAT_DATABASE_URL : process.env.F10_UAT_DATABASE_URL) ?? "");

if (
  process.env.NODE_ENV === "production" ||
  !url ||
  url.protocol !== "postgresql:" ||
  url.hostname !== "127.0.0.1" ||
  url.port !== databasePort ||
  url.username !== "reinventarse" ||
  url.pathname !== `/${databaseName}` ||
  url.search ||
  url.hash
) {
  throw new Error(
    `${phase.toUpperCase()} requiere la base sintética local ${databaseName} en 127.0.0.1:${databasePort}.`,
  );
}
const config = parseConfig({
  NODE_ENV: "test",
  LOG_LEVEL: "warn",
  APP_ORIGIN: origin,
  DATABASE_URL: url.href,
});
const destination = isF11 ? undefined : loadF10Analytics(config);
const remoteRead = destination || analyticsReadOnly ? loadF08AnalyticsReader() : undefined;
if (analyticsReadOnly && (remoteRead?.propertyId !== "563442918" || !remoteRead.availableFrom))
  throw new Error("Configurá la lectura de la propiedad sintética autorizada con su fecha de inicio.");
const runtime = createDatabase(config);
const db = runtime.database;
const output = path.resolve(analyticsReadOnly ? "../f10/.runtime/analytics-review"
  : browserTest ? "../f11/.runtime/browser-test"
  : frontendDemo ? "../evidence/frontend-consolidado/.runtime" : `../${phase}/.runtime`);
const mediaRoot = path.join(output, "media");
const web = isF11 || analyticsReadOnly ? path.join(output, "web") : path.resolve("apps/web/dist");
const seedMarker = path.join(output, "seed-complete.txt");
const csrfSecret = randomBytes(40).toString("base64url");

const profiles = {
  socia: {
    id: "10000000-0000-4000-8000-000000000001",
    name: "Socia de prueba",
    role: "socia",
    capabilities: [],
  },
  catalog: {
    id: "10000000-0000-4000-8000-000000000002",
    name: "Catálogo",
    role: "empleada",
    capabilities: ["catalog.manage"],
  },
  read: {
    id: "10000000-0000-4000-8000-000000000003",
    name: "Consulta",
    role: "empleada",
    capabilities: ["suppliers.read"],
  },
  ...(isF11 ? {
    orders: {
      id: "10000000-0000-4000-8000-000000000004",
      name: "Atención de pedidos",
      role: "empleada",
      capabilities: ["orders.manage"],
    },
    sales: {
      id: "10000000-0000-4000-8000-000000000005",
      name: "Pedidos y Ventas",
      role: "empleada",
      capabilities: ["orders.manage", "sales.manage"],
    },
  } as const : {}),
} as const;
const actor = profiles.socia.id;
type Profile = keyof typeof profiles;
const orderProfiles = new Set(["socia", "orders", "sales"]);
const emailFor = (profile: Profile) => `${phase}-${profile}@synthetic.invalid`;
const uidFor = (profile: Profile) => `local-${phase}-${profile}`;

const identity: FirebaseIdentityProvider = {
  async verifyGoogleIdToken() {
    throw new InvalidFirebaseIdentityError();
  },
  async findGoogleUserByVerifiedEmail() {
    return null;
  },
  async getUserByUid(uid) {
    const profile = (Object.keys(profiles) as Profile[]).find(
      (key) => uidFor(key) === uid,
    );
    return profile
      ? {
          uid,
          email: emailFor(profile),
          displayName: profiles[profile]!.name,
          emailVerified: true,
          disabled: false,
          isGoogleAccount: true,
          tokensValidAfterTime: null,
        }
      : null;
  },
};

function mediaFile(key: string) {
  if (!/^inventory\/[\da-f-]{36}\/[\da-f-]{36}\.jpg$/u.test(key))
    throw new Error("Clave local de foto inválida.");
  return path.join(mediaRoot, ...key.split("/"));
}
const media: PrivateMediaStore = {
  async upload(key, bytes) {
    const file = mediaFile(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes, { flag: "wx" });
    return { generation: null };
  },
  async delete(key) {
    await unlink(mediaFile(key)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  },
  async createReadUrl(key, expiresAt) {
    if (+expiresAt <= Date.now()) throw new Error("La lectura local venció.");
    return (
      "data:image/jpeg;base64," +
      (await readFile(mediaFile(key))).toString("base64")
    );
  },
};

const sample = [
  ["Zapatillas de lona", "Calzado", "Zapatillas", "Blanco", "38", "zapatillas"],
  ["Botas cortas", "Calzado", "Botas", "Marrón", "39", "botas"],
  ["Sandalias de tiras", "Calzado", "Sandalias", "Suela", "37", "sandalias"],
  ["Mocasines clásicos", "Calzado", "Mocasines", "Negro", "40", "mocasines"],
  ["Jean recto Índigo", "Pantalones", "Jeans", "Azul", "42", "jean"],
  ["Pantalón cargo", "Pantalones", "Cargo", "Verde oliva", "40", "cargo"],
  ["Pantalón de vestir", "Pantalones", "De vestir", "Arena", "44", "sastrero"],
  ["Camisa de lino", "Camisas", "Lino", "Blanco", "M", "lino"],
  ["Camisa a rayas", "Camisas", "Algodón", "Celeste", "L", "rayas"],
  [
    "Sobrecamisa terracota",
    "Camisas",
    "Sobrecamisas",
    "Terracota",
    "XL",
    "sobrecamisa",
  ],
  ["Suéter de punto", "Abrigos", "Tejidos", "Crudo", "S", "tejido"],
  [
    "Campera matelaseada",
    "Abrigos",
    "Camperas",
    "Verde oscuro",
    "M",
    "campera",
  ],
  ["Zapatillas urbanas", "Calzado", "Zapatillas", "Blanco", "36", "zapatillas"],
  ["Botas de caña baja", "Calzado", "Botas", "Marrón", "37", "botas"],
  ["Sandalias de verano", "Calzado", "Sandalias", "Suela", "39", "sandalias"],
  ["Mocasines de cuero", "Calzado", "Mocasines", "Negro", "41", "mocasines"],
  ["Camisa de lino liviana", "Camisas", "Lino", "Blanco", "S", "lino"],
  ["Camisa celeste Oxford", "Camisas", "Algodón", "Celeste", "M", "rayas"],
  [
    "Pantalón Oxford arena",
    "Pantalones",
    "De vestir",
    "Arena",
    "38",
    "sastrero",
  ],
  [
    "Cargo verde con bolsillos",
    "Pantalones",
    "Cargo",
    "Verde oliva",
    "44",
    "cargo",
  ],
  [
    "Tejido crudo cuello redondo",
    "Abrigos",
    "Tejidos",
    "Crudo",
    null,
    "tejido",
  ],
  [
    "Campera de entretiempo",
    "Abrigos",
    "Camperas",
    "Verde oscuro",
    "L",
    "campera",
  ],
  ["Camisa lista para publicar", "Camisas", "Algodón", "Celeste", "M", "rayas"],
  [
    "Pantalón pendiente de fotos",
    "Pantalones",
    "Cargo",
    "Verde oliva",
    "42",
    null,
  ],
  ["Bota devuelta de ensayo", "Calzado", "Botas", "Marrón", "36", "botas"],
] as const;
const tariffs = [
  { label: "F10 · Rosa", priceCents: 890000 },
  { label: "F10 · Azul", priceCents: 1250000 },
  { label: "F10 · Verde", priceCents: 1765055 },
  { label: "F10 · Lila", priceCents: 2430000 },
];

async function seed() {
  for (const key of Object.keys(profiles) as Profile[]) {
    const entry = profiles[key]!;
    await db
      .insertInto("staff_accounts")
      .values({
        id: entry.id,
        role: entry.role,
        capabilities: [...entry.capabilities],
        is_enabled: true,
        firebase_uid: uidFor(key),
        display_name: entry.name,
        email: emailFor(key),
        email_normalized: emailFor(key),
      })
      .onConflict((conflict) => conflict.column("id").doNothing())
      .execute();
  }
  const completed = await access(seedMarker).then(
    () => true,
    () => false,
  );
  if (
    completed &&
    (await db.selectFrom("inventory_items").select("id").executeTakeFirst())
  )
    return;
  const now = new Date();
  const inventory = new InventoryService(db, media);
  const pricing = new PricingService(db);
  const suppliers = new SupplierService(db);
  const supplier = await suppliers.create(
    { name: "Proveedora sintética F10", donationConsent: "yes" },
    actor,
    "f10-demo-supplier-20261207",
    now,
  );
  const existingTariffs = await pricing.listTariffs();
  for (const tariff of tariffs)
    if (!existingTariffs.some((entry) => entry.label === tariff.label))
      await pricing.upsertTariff(tariff, now);
  async function classification(
    kind: "category" | "subcategory" | "segment",
    name: string,
    parent?: string,
  ) {
    const existing = (await inventory.listClassifications(kind, parent)).find(
      (value) => value.name === name,
    );
    return existing ?? inventory.createClassification(kind, name, parent, now);
  }
  const segments = await Promise.all(
    ["Mujer", "Hombre", "Unisex"].map((name) =>
      classification("segment", name),
    ),
  );
  const codes: { code: string; name: string; scenario: string }[] = [];
  for (const [
    index,
    [productName, categoryName, subcategoryName, color, size, photo],
  ] of sample.entries()) {
    const category = await classification("category", categoryName);
    const subcategory = await classification(
      "subcategory",
      subcategoryName,
      category.id,
    );
    const stamp = new Date(+now - (sample.length - index) * 3600_000);
    const created = await inventory.create(
      {
        supplierId: supplier.id,
        categoryId: category.id,
        subcategoryId: subcategory.id,
        segmentId: segments[index % segments.length]!.id,
        productName,
        color,
        size,
        brand: index % 3 === 0 ? "Edición sintética" : null,
        tariffLabel: tariffs[index % tariffs.length]!.label,
        receivedOn: businessDate(stamp),
      },
      actor,
      `f10-demo-item-20261207-${index}`,
      now,
    );
    const initial = await inventory.get(created.id);
    if (
      photo &&
      initial.item.status === "available" &&
      initial.photos.length === 0
    ) {
      const bytes = await readFile(
        path.resolve("scripts/fixtures/f10-photos", photo + ".jpg"),
      );
      await inventory.addPhoto(created.id, bytes, "image/jpeg", actor);
      if (index === 7) {
        for (const fixture of ["lino-detalle.jpg", "lino-espalda.jpg"]) {
          const image = await readFile(
            path.resolve("scripts/fixtures/f10-photos", fixture),
          );
          await inventory.addPhoto(created.id, image, "image/jpeg", actor);
        }
      }
    }
    if (index < 22)
      await setPublication(
        db,
        created.id,
        true,
        initial.item.version,
        actor,
        stamp,
      );
    if (index === 24 && initial.item.status === "available")
      await inventory.transition(
        created.id,
        "returned",
        "Salida sintética de demostración F10",
        actor,
        "f10-demo-return-20261207",
        now,
      );
    codes.push({
      code: created.code,
      name: productName,
      scenario:
        index < 22
          ? "Publicada"
          : ["Lista para publicar", "Sin foto", "Devuelta"][index - 22]!,
    });
  }
  const calzado = await classification("category", "Calzado");
  const abrigos = await classification("category", "Abrigos");
  const nowDate = businessDate(now);
  const dateInDays = (days: number) =>
    businessDate(new Date(+now + days * 86400_000));
  const campaigns = [
    {
      name: "F10 · Calzado -20 %",
      scope: "category",
      categoryId: calzado.id,
      percentBasisPoints: 2000,
      startsOn: dateInDays(-2),
      endsOn: dateInDays(90),
    },
    {
      name: "F10 · Unisex -12,5 %",
      scope: "segment",
      segmentId: segments[2]!.id,
      percentBasisPoints: 1250,
      startsOn: nowDate,
      endsOn: dateInDays(90),
    },
    {
      name: "F10 · Abrigos (vencida)",
      scope: "category",
      categoryId: abrigos.id,
      percentBasisPoints: 4000,
      startsOn: dateInDays(-30),
      endsOn: dateInDays(-1),
    },
  ] as const;
  const existing = await pricing.listCampaigns();
  for (const campaign of campaigns)
    if (!existing.some((entry) => entry.name === campaign.name))
      await pricing.createCampaign(campaign, now);
  await writeFile(
    path.join(output, "prendas.json"),
    JSON.stringify(codes, null, 2),
  );
  await writeFile(seedMarker, "F10\n");
}

async function seedProgressiveCatalog() {
  const marker = path.join(output, "seed-progressive-catalog.txt");
  if (
    await access(marker).then(
      () => true,
      () => false,
    )
  )
    return;
  const inventory = new InventoryService(db, media);
  const templates = await db
    .selectFrom("inventory_items")
    .select([
      "supplier_id",
      "category_id",
      "subcategory_id",
      "segment_id",
      "tariff_label",
      "product_name",
      "color",
      "size",
      "first_published_at",
    ])
    .where(
      "code",
      "in",
      sample.slice(0, 12).map((_, index) => String(index + 1)),
    )
    .orderBy("code")
    .execute();
  if (templates.length !== 12)
    throw new Error(
      "Faltan prendas base para preparar los bloques de catálogo.",
    );
  const first = Math.min(
    ...templates.flatMap(({ first_published_at }) =>
      first_published_at ? [+first_published_at] : [],
    ),
  );
  const now = new Date();
  const variants = ["de temporada", "clásica", "liviana"];
  const bytes = await Promise.all(
    sample
      .slice(0, 12)
      .map(([, , , , , photo]) =>
        readFile(path.resolve("scripts/fixtures/f10-photos", `${photo}.jpg`)),
      ),
  );
  for (let index = 0; index < 33; index++) {
    const slot = index % templates.length;
    const template = templates[slot]!;
    const stamp = new Date(
      (Number.isFinite(first) ? first : +now) - (33 - index) * 3600_000,
    );
    const created = await inventory.create(
      {
        supplierId: template.supplier_id,
        categoryId: template.category_id,
        subcategoryId: template.subcategory_id,
        segmentId: template.segment_id,
        productName: `${template.product_name} · ${variants[Math.floor(index / templates.length)]}`,
        color: template.color,
        size: template.size,
        brand: "Muestra sintética F10",
        tariffLabel: template.tariff_label,
        receivedOn: businessDate(stamp),
      },
      actor,
      `f10-progressive-catalog-20261208-${index}`,
      now,
    );
    const { item, photos } = await inventory.get(created.id);
    if (item.status !== "available") continue;
    if (!photos.length)
      await inventory.addPhoto(created.id, bytes[slot]!, "image/jpeg", actor);
    await setPublication(db, created.id, true, item.version, actor, stamp);
  }
  await writeFile(marker, "F10 · 50 prendas por bloque\n");
}

const events: {
  date: string;
  event:
    | Omit<Extract<NavigationEvent, { event: "view" }>, "clientId">
    | { event: "visit" };
}[] = [];
const localAnalytics: CatalogAnalyticsReader = {
  availableFrom: businessDate(new Date()),
  async read({ startDate, endDate }) {
    const range = events.filter(
      ({ date }) => date >= startDate && date <= endDate,
    );
    const counts = new Map<string, number>();
    const days = new Map<string, { on: string; visits: number; views: number }>();
    let visits = 0,
      views = 0;
    for (const { event, date } of range) {
      const day = days.get(date) ?? { on: date, visits: 0, views: 0 };
      if (event.event === "visit") {
        visits++;
        day.visits++;
      }
      else {
        views++;
        day.views++;
        counts.set(event.itemId, (counts.get(event.itemId) ?? 0) + 1);
      }
      days.set(date, day);
    }
    return {
      visits,
      views,
      previous: null,
      timeline: [...days.values()].sort((a, b) => a.on.localeCompare(b.on)),
      items: [...counts.entries()]
        .sort(([idA, a], [idB, b]) => b - a || idA.localeCompare(idB))
        .map(([id, views]) => ({ id, views })),
      itemsTruncated: false,
    };
  },
};

try {
  await mkdir(mediaRoot, { recursive: true });
  await access(path.join(web, "index.html"));
  if (process.argv.includes("--prepare")) await runMigrations(runtime);
  if ((await listPendingMigrations(runtime)).length)
    throw new Error(
      "Ejecutá el ensayo con --prepare para migrar la base sintética.",
    );
  if (!resumeF11 && !analyticsReadOnly) await seed();
  if (!isF11 && !analyticsReadOnly) await seedProgressiveCatalog();
  const send = destination ? catalogNavigationSender(destination) : undefined;
  const shared = { database: db, appOrigin: origin };
  let personalMail;
  if (gmailOrders) {
    const recipient = process.env.DP03_GMAIL_RECIPIENTS?.split(",")[0]?.trim().toLowerCase();
    const sender = process.env.DP03_GMAIL_SENDER;
    const credentialsFile = process.env.DP03_GMAIL_CREDENTIALS_FILE;
    if (!recipient || !/^[^\s@]+@gmail\.com$/u.test(recipient) || recipient === sender || !sender || !credentialsFile)
      throw new Error("El primer buzón y la credencial definitiva de DP-03 son necesarios para la prueba Gmail.");
    personalMail = { recipient, send: gmailOrderTransport(await createGmailTransport(sender, credentialsFile)) };
  }
  const personalRecipient = personalMail?.recipient;
  const acceptsRecipient = personalRecipient
    ? (email: string) => {
        const address = email.trim().toLowerCase();
        return address === personalRecipient || address.endsWith("@example.invalid");
      }
    : undefined;
  const app = await buildApp({
    config,
    loggerEnabled: true,
    webDistDir: web,
    security: {
      ...shared,
      identity,
      csrfSecret,
      production: false,
      firebaseWebApiKey: "",
      firebaseWebAppId: "",
    },
    f03: { ...shared, mediaStore: media },
    economics: shared,
    sales: shared,
    ...(isF11 ? { orders: {
      ...shared,
      accepting: true,
      linkSecret: config.sessionCsrfSecret,
      ...(acceptsRecipient ? { acceptsRecipient } : {}),
    } } : {}),
    cashOperations: shared,
    catalogAnalytics: remoteRead?.availableFrom
      ? {
          availableFrom: remoteRead.availableFrom,
          read: readClient(remoteRead).navigation,
        }
      : localAnalytics,
    async catalogNavigation(event) {
      if (events.length >= 10000) events.shift();
      events.push({
        date: businessDate(new Date()),
        event:
          event.event === "view"
            ? { event: "view", itemId: event.itemId }
            : { event: "visit" },
      });
      return send ? send(event) : true;
    },
    checkDatabase: () => verifyDatabaseConnection(runtime.pool),
  });
  const session = new AdminSessionService(db, identity, csrfSecret);
  const login = (profile: Profile) => {
    const now = new Date();
    return session.create({
      uid: uidFor(profile), email: emailFor(profile), authTime: now,
      displayName: profiles[profile]!.name,
    }, now);
  };
  if (isF11 && !resumeF11) {
    const signed = (await login("socia")).session.actor;
    if (frontendDemo) await seedFrontendFund(db, signed);
    await seedF11Orders(db, signed, output);
    if (frontendDemo) await seedFrontendDemo(db, signed);
  }
  const functional = isF11 ? await f11FunctionalFixtures(db, media, actor) : null;
  const local = isF11 ? localF11Workers(db, output, () => app.log.warn("error en el receptor de correo de F11"), { origin, secret: config.sessionCsrfSecret }, personalMail) : null;
  if (local) {
    app.get(`${selector}/escenarios`, { config: { isPublic: true } }, async (_request, reply) =>
      reply.type("application/json").send(await readFile(path.join(output, "escenarios.json"), "utf8")));
    registerLocalF11Mailbox(app, selector, local.mail);
    app.get(`${selector}/analitica`, { config: { isPublic: true } }, async () => local.analytics());
  }
  if (functional) {
    app.get(`${selector}/revision-funcional`, { config: { isPublic: true } }, async (_request, reply) =>
      reply.header("Cache-Control", "no-store").type("text/html; charset=utf-8").send(`<!doctype html>
      <html lang="es-AR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Comprobaciones funcionales de F11</title><main><h1>Comprobaciones funcionales de F11</h1>
      <ul><li><a href="/tienda/prendas/${functional.garment}">Prenda sintética para cambio de precio</a></li>
      <li><a href="/gestion/tarifario">Tarifario</a> · ${functional.tariff}</li>
      <li><a href="/gestion/pedidos/${functional.expired.id}">Pedido vencido ${functional.expired.code}</a></li>
      <li><a href="/gestion/pedidos?estado=expired">Filtrar pedidos vencidos</a></li>
      <li><a href="${selector}">Elegir perfil de prueba</a></li></ul></main></html>`));
  }
  app.get<{ Querystring: { destino?: string } }>(selector, { config: { isPublic: true } }, async (request, reply) => {
    const showOrders = isF11 && request.query.destino === "pedidos";
    const availableProfiles = Object.entries(profiles).filter(([key]) =>
      !showOrders || orderProfiles.has(key),
    );
    return reply
      .header("Referrer-Policy", "same-origin")
      .header("Cache-Control", "no-store")
      .type("text/html; charset=utf-8")
      .send(`<!doctype html><html lang="es-AR"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1"><title>Ensayo local ${phase.toUpperCase()}</title>
      <main><h1>Reinventarse · Ensayo local ${phase.toUpperCase()}</h1><p>Inventario y tienda con datos sintéticos compartidos.</p>
      <p><a href="/tienda">Abrir tienda sin sesión</a></p>
      ${personalMail ? "<p>Gmail API está habilitada para el buzón autorizado de DP-03. Las direcciones de ejemplo siguen usando el buzón simulado.</p>" : ""}
      ${showOrders ? "<h2>Entrar a Gestión de Pedidos</h2>" : isF11 ? `<p><a href="${selector}?destino=pedidos">Entrar a Gestión de Pedidos</a></p>` : ""}
      <form method="post" action="${selector}/staff">
        ${showOrders ? '<input name="destino" type="hidden" value="pedidos">' : ""}
        ${availableProfiles.map(([key, profile]) => `<button name="profile" value="${key}">Entrar como ${profile.name}</button>`).join("\n")}
      </form>
      ${isF11 ? `<p><a href="${selector}/escenarios">Escenarios precargados</a> ·
        <a href="${selector}/correo/visor">Buzón simulado</a> ·
        <a href="${selector}/analitica">Eventos de ventas</a> ·
        <a href="${selector}/revision-funcional">Comprobaciones funcionales</a></p>` : ""}
      </main></html>`);
    },
  );
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string", bodyLimit: 1024 },
    (_request, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(String(body))));
    },
  );
  app.post<{ Body: { profile?: string; destino?: string } }>(
    `${selector}/staff`,
    {
      config: {
        isPublic: true,
        rateLimit: { max: 20, timeWindow: "1 minute" },
      },
      bodyLimit: 1024,
    },
    async (request, reply) => {
      const key = request.body?.profile;
      const ordersDestination = isF11 && request.body?.destino === "pedidos";
      if (
        request.headers.origin !== origin ||
        !key || !Object.hasOwn(profiles, key) ||
        (ordersDestination && !orderProfiles.has(key))
      )
        return reply.code(403).send();
      const { token } = await login(key as Profile);
      return reply
        .setCookie("rv_session", token, {
          httpOnly: true,
          path: "/",
          sameSite: "lax",
          maxAge: 28800,
        })
        .redirect(ordersDestination ? "/gestion/pedidos"
          : frontendDemo || key === "read" || (isF11 && key === "catalog") ? "/gestion"
          : isF11 ? "/gestion/pedidos" : "/gestion/catalogo", 303);
    },
  );
  let mediaRecovery: Promise<void> | undefined;
  const mediaRecoveryTimer = setInterval(() => {
    if (mediaRecovery) return;
    mediaRecovery = new InventoryService(db, media)
      .processExpiredUploadIntents()
      .then(() => processF03MediaOutbox(db, media))
      .then(() => undefined)
      .catch(() =>
        app.log.warn("No se pudo completar la limpieza de fotos sintéticas"),
      )
      .finally(() => {
        mediaRecovery = undefined;
      });
  }, 60_000).unref();
  app.addHook("onClose", async () => {
    clearInterval(mediaRecoveryTimer);
    await mediaRecovery;
    await local?.stop();
    await runtime.close();
  });
  try {
    await app.listen({ host: "127.0.0.1", port });
  } catch (error) {
    await app.close();
    throw error;
  }
  console.log(
    `${phase.toUpperCase()} operativo: ${origin}/tienda · ${origin}/gestion · ${origin}${selector} · Analytics ${analyticsReadOnly ? "GA solo lectura" : destination ? "GA prueba" : "local"}`,
  );
  process.once("SIGINT", () => void app.close());
  process.once("SIGTERM", () => void app.close());
} catch (error) {
  await runtime.close();
  throw error;
}
