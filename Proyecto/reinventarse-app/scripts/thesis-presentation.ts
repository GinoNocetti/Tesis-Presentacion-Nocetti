import { randomBytes } from "node:crypto";
import { access, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseEnv } from "node:util";
import {
  F09_PRESENTATION_ORIGIN,
  F09_TEST_PROJECT_ID,
  PublicFirebaseConfigSchema,
  SUPPLIER_EMAIL_PATTERN,
} from "@reinventarse/contracts";
import { Value } from "@sinclair/typebox/value";
import { sql } from "kysely";
import { OAuth2Client } from "google-auth-library";
import { buildApp } from "../apps/api/src/app/build-app.js";
import { loadF08AnalyticsReader, parseConfig } from "../apps/api/src/config.js";
import { createDatabase } from "../apps/api/src/database/connection.js";
import {
  listPendingMigrations,
  runMigrations,
  verifyDatabaseConnection,
} from "../apps/api/src/database/migrate.js";
import {
  createGmailTransport,
  loadGmailCredentials,
} from "../apps/api/src/mail/gmail.js";
import { processF03MediaOutbox } from "../apps/api/src/modules/f03/application/media-cleanup.js";
import { readClient } from "../apps/api/src/modules/f08/google-analytics.js";
import type { PrivateMediaStore } from "../apps/api/src/modules/f03/infrastructure/media-store.js";
import { createPortalMail } from "../apps/api/src/modules/f09/gmail-portal-mail.js";
import { gmailOrderTransport } from "../apps/api/src/modules/f11/gmail-orders.js";
import {
  isSyntheticOrderRecipient,
  localF11OrderMail,
  registerLocalF11Mailbox,
} from "./f11-demo-scenarios.js";
import { bootstrapFirstSocia } from "../apps/api/src/modules/security/application/bootstrap-first-socia.js";
import { FirebaseAdminIdentityProvider } from "../apps/api/src/modules/security/infrastructure/firebase-identity.js";
import { f09LocalFirebaseCredential } from "../apps/api/src/modules/security/infrastructure/f09-local-credential.js";
import { seedPresentation, writePortalInvitation } from "./thesis-fixtures.js";
import { polishDefense, seedDefense, verifyDefense } from "./thesis-defense-fixtures.js";

const defense = process.argv.includes("--defensa");
const root = path.resolve("presentation-runtime", defense ? "defensa" : ".");
const web = path.join(root, "web");
const project = "reinventarse---demo";
const port = 43257;
const origin = F09_PRESENTATION_ORIGIN;
const preparing = process.argv.includes("--prepare");
const inviting = process.argv.includes("--portal-invitation");
const polishing = process.argv.includes("--ajustar-defensa");
if (polishing && !defense) throw new Error("El ajuste es exclusivo de la base de defensa.");
const photoRoot = path.join(root, "photos");
const seedMarker = path.join(root, "seed-complete");
const databaseUrl = URL.parse(
  preparing || inviting || polishing
    ? (process.env.TESIS_OWNER_DATABASE_URL ?? "")
    : (process.env.TESIS_APP_DATABASE_URL ?? ""),
);
if (
  !databaseUrl ||
  databaseUrl.protocol !== "postgresql:" ||
  databaseUrl.hostname !== "127.0.0.1" ||
  databaseUrl.port !== "55944" ||
  databaseUrl.pathname !== (defense ? "/reinventarse_defensa" : "/reinventarse_tesis") ||
  databaseUrl.username !==
    (preparing || inviting || polishing ? "reinventarse" : "f02_app") ||
  databaseUrl.search ||
  databaseUrl.hash ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST
)
  throw new Error(
    "La presentación requiere su base de datos local aislada y Firebase real.",
  );

const references = await readFile(
  "../configuracion-local/REFERENCIAS_DEMO.local.md",
  "utf8",
);
const firebaseKey = references.match(/^\s*apiKey:\s*["']?([\w-]+)/m)?.[1];
const firebaseApp = references.match(
  /^\s*appId:\s*["']?(1:\d+:web:[a-f0-9]+)/m,
)?.[1];
const accountEmail = (label: RegExp) =>
  references
    .split(/\r?\n/)
    .find((line) => label.test(line))
    ?.match(/[\w.+%-]+@[\w.-]+\.[a-z]+/i)?.[0]
    ?.toLowerCase();
const socia = accountEmail(/^Socia principal:/i);
const secondary = accountEmail(/^Empleada sint.tica:/i);
if (!firebaseKey || !firebaseApp || !socia)
  throw new Error(
    "Falta la referencia local de Firebase o de la cuenta Socia.",
  );

await mkdir(photoRoot, { recursive: true });
const secretFile = path.join(root, "session-secret");
await writeFile(secretFile, randomBytes(48).toString("base64url"), {
  flag: "wx",
}).catch((error: NodeJS.ErrnoException) => {
  if (error.code !== "EEXIST") throw error;
});
const csrfSecret = (await readFile(secretFile, "utf8")).trim();
const config = parseConfig({
  NODE_ENV: "development",
  HOST: "127.0.0.1",
  PORT: String(port),
  APP_ORIGIN: origin,
  DATABASE_URL: databaseUrl.href,
  DATABASE_SSL_MODE: "disable",
  FIREBASE_PROJECT_ID: project,
  FIREBASE_WEB_API_KEY: firebaseKey,
  FIREBASE_WEB_APP_ID: firebaseApp,
  SESSION_CSRF_SECRET: csrfSecret,
  LOG_LEVEL: "warn",
});

function photoPath(key: string) {
  if (!/^inventory\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/u.test(key))
    throw new Error("Clave de foto inválida.");
  return path.join(photoRoot, ...key.split("/"));
}

const media: PrivateMediaStore = {
  async upload(key, bytes) {
    const file = photoPath(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes, { flag: "wx" });
    return { generation: null };
  },
  async delete(key) {
    await unlink(photoPath(key)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  },
  async createReadUrl(key, expiresAt) {
    if (!preparing && +expiresAt <= Date.now())
      throw new Error("La lectura de la foto venció.");
    return (
      "data:image/jpeg;base64," +
      (await readFile(photoPath(key))).toString("base64")
    );
  },
};

const runtime = createDatabase(config);
const db = runtime.database;
const identity = new FirebaseAdminIdentityProvider(project);

if (polishing) {
  try {
    await access(seedMarker);
    await polishDefense(db);
    await verifyDefense(db, socia, new Date());
  } finally {
    await runtime.close();
  }
} else if (inviting) {
  try {
    await access(seedMarker);
    const account =
      secondary && (await identity.findGoogleUserByVerifiedEmail(secondary));
    if (
      !account ||
      !account.emailVerified ||
      !account.isGoogleAccount ||
      account.disabled
    )
      throw new Error(
        "La cuenta secundaria del proyecto debe estar verificada con Google.",
      );
    await writePortalInvitation(
      db,
      identity,
      origin,
      csrfSecret,
      socia,
      account.email.toLowerCase(),
      root,
    );
    console.log(
      "Invitación del portal guardada localmente. No se envió correo.",
    );
  } finally {
    await runtime.close();
  }
} else if (preparing) {
  try {
    await runMigrations(runtime);
    await sql`GRANT SELECT, INSERT, UPDATE ON staff_accounts, admin_sessions TO f02_app;
      GRANT SELECT, INSERT ON staff_audit_events TO f02_app;
      GRANT SELECT, UPDATE ON system_write_coordinator TO f02_app;
      GRANT SELECT ON schema_migrations, outbox_messages TO f02_app;
      GRANT UPDATE (status, available_at, lease_until, attempt_count, last_error_code, delivered_at)
        ON outbox_messages TO f02_app`.execute(db);
    const seeded = await access(seedMarker).then(
      () => true,
      () => false,
    );
    if (!seeded) {
      const existing = await db
        .selectFrom("staff_accounts")
        .select("id")
        .where("role", "=", "socia")
        .where("email_normalized", "=", socia)
        .executeTakeFirst();
      if (!existing)
        await bootstrapFirstSocia({ database: db, identity, email: socia });
      if (defense) await seedDefense(db, media, socia, root);
      else await seedPresentation(db, media, socia, root);
      await writeFile(seedMarker, "listo\n", { flag: "wx" });
    }
    console.log("Base de la presentación preparada.");
  } finally {
    await runtime.close();
  }
} else {
  await access(seedMarker);
  await access(path.join(web, "index.html"));
  if ((await listPendingMigrations(runtime)).length)
    throw new Error(
      "Hay migraciones pendientes en la base de la presentación.",
    );
  const shared = { database: db, appOrigin: origin };
  const portalFirebase: unknown = JSON.parse(
    await readFile(path.join(root, "firebase-portal.public.json"), "utf8"),
  );
  if (
    !Value.Check(PublicFirebaseConfigSchema, portalFirebase) ||
    !F09_TEST_PROJECT_ID.test(portalFirebase.projectId) ||
    portalFirebase.authDomain !== `${portalFirebase.projectId}.firebaseapp.com`
  ) {
    throw new Error("La presentación requiere la configuración web del Firebase de ensayo F09.");
  }
  const portalIdentity = new FirebaseAdminIdentityProvider(
    portalFirebase.projectId,
    origin,
    f09LocalFirebaseCredential(portalFirebase.projectId),
  );
  const emailPattern = new RegExp(SUPPLIER_EMAIL_PATTERN);
  async function localRecipients(file: string, variable: string) {
    const profile = await readFile(path.join(root, file), "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return "";
      },
    );
    const addresses = (parseEnv(profile)[variable] ?? "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean);
    if (addresses.some((email) => email.length > 254 || !emailPattern.test(email))) {
      throw new Error(`Revisá ${variable} en ${file}.`);
    }
    return addresses;
  }
  const sharedRecipients = [socia, secondary].filter((email): email is string =>
    Boolean(email),
  );
  const [additionalPortalRecipients, additionalOrderRecipients] = await Promise.all([
    localRecipients(".env.portal.local", "F09_GMAIL_RECIPIENTS"),
    localRecipients(".env.orders.local", "F11_GMAIL_RECIPIENTS"),
  ]);
  const portalRecipients = [...new Set([...sharedRecipients, ...additionalPortalRecipients])];
  const orderRecipients = new Set([...sharedRecipients, ...additionalOrderRecipients]);
  const allowsOrderMail = (email: string) => orderRecipients.has(email.trim().toLowerCase());
  const gmailFile = "../configuracion-local/dp03/credentials-dp03-gmail.local.json";
  const gmail = await loadGmailCredentials(gmailFile)
    .then(async ({ clientId, clientSecret, refreshToken, sender }) => {
      const client = new OAuth2Client({
        clientId,
        clientSecret,
        transporterOptions: { timeout: 5_000, retry: false },
      });
      client.setCredentials({ refresh_token: refreshToken });
      if (!(await client.getAccessToken()).token) return undefined;
      return createGmailTransport(sender, gmailFile);
    })
    .catch(() => undefined);
  if (!gmail) console.log("Correo externo pendiente de autorización.");
  const portalMail = gmail
    ? createPortalMail(gmail, portalRecipients, () => {
        console.warn("No se pudo confirmar un envío del portal.");
      })
    : undefined;
  const sendOrder = gmail ? gmailOrderTransport(gmail) : undefined;
  const analyticsProfile = await readFile(
    "../configuracion-local/F08_ANALYTICS.local.env",
    "utf8",
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return "";
  });
  const analytics = loadF08AnalyticsReader({
    ...parseEnv(analyticsProfile),
    ...process.env,
  });
  const app = await buildApp({
    config,
    firebaseProjectId: project,
    webDistDir: web,
    security: {
      ...shared,
      identity,
      csrfSecret,
      production: false,
      firebaseWebApiKey: firebaseKey,
      firebaseWebAppId: firebaseApp,
    },
    portal: {
      ...shared,
      identity: portalIdentity,
      firebaseConfig: portalFirebase,
      csrfSecret,
      ...(portalMail && { mail: portalMail }),
    },
    f03: { ...shared, mediaStore: media },
    economics: shared,
    sales: shared,
    orders: {
      ...shared,
      accepting: true,
      linkSecret: config.sessionCsrfSecret,
      acceptsRecipient: (email) => isSyntheticOrderRecipient(email) ||
        (sendOrder !== undefined && allowsOrderMail(email)),
    },
    ...(analytics?.availableFrom ? {
      catalogAnalytics: {
        availableFrom: analytics.availableFrom,
        read: readClient(analytics).navigation,
      },
    } : {}),
    cashOperations: shared,
    checkDatabase: () => verifyDatabaseConnection(runtime.pool),
  });
  const orderMail = localF11OrderMail(
    db,
    root,
    () => app.log.warn("No se pudo procesar la cola de pedidos."),
    { origin: shared.appOrigin, secret: config.sessionCsrfSecret },
    async (message) => sendOrder && allowsOrderMail(message.to)
      ? sendOrder(message)
      : "rejected",
  );
  registerLocalF11Mailbox(app, "/__demo", orderMail.mail);
  let cleanup: Promise<unknown> | undefined;
  const photoCleanup = setInterval(() => {
    cleanup ??= processF03MediaOutbox(db, media)
      .catch(() => app.log.warn("No se pudo procesar la cola de fotografías."))
      .finally(() => {
        cleanup = undefined;
      });
  }, 30_000);
  photoCleanup.unref();
  app.addHook("onClose", async () => {
    clearInterval(photoCleanup);
    await cleanup;
    await orderMail.stop();
    await runtime.close();
  });
  process.once("SIGINT", () => void app.close());
  process.once("SIGTERM", () => void app.close());
  await app.listen({ host: config.host, port });
  console.log("Presentación de Reinventarse disponible en " + origin);
}
