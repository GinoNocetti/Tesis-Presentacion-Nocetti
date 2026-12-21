import path from "node:path";
import {
  InvalidConfigurationError,
  loadConfig,
  loadF08AnalyticsReader,
  loadF10Analytics,
  loadF09Gmail,
  loadF11Mail,
} from "./config.js";
import { buildApp } from "./app/build-app.js";
import { createDatabase } from "./database/connection.js";
import { verifyDatabaseConnection } from "./database/migrate.js";
import { FirebaseAdminIdentityProvider } from "./modules/security/infrastructure/firebase-identity.js";
import { f09LocalFirebaseCredential } from "./modules/security/infrastructure/f09-local-credential.js";
import { createF03MediaStore } from "./modules/f03/infrastructure/create-media-store.js";
import { readClient } from "./modules/f08/google-analytics.js";
import { catalogNavigationSender } from "./modules/f10/navigation.js";
import { createGmailTransport } from "./mail/gmail.js";
import { createPortalMail } from "./modules/f09/gmail-portal-mail.js";
import { gmailOrderTransport } from "./modules/f11/gmail-orders.js";
import { startOrderMailWorker } from "./modules/f11/mail.js";

async function main(): Promise<void> {
  let runtime: ReturnType<typeof createDatabase> | undefined;
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;

  try {
    const config = loadConfig();
    const gmail = loadF09Gmail(config);
    const mail = gmail &&
      createPortalMail(
        await createGmailTransport(gmail.sender, gmail.credentialsFile),
        gmail.recipients,
        (reason) => app?.log.warn({ reason }, "portal_mail_send_failed"),
      );
    const analytics = loadF08AnalyticsReader();
    const ordersGmail = loadF11Mail();
    const sendOrderMail = ordersGmail && gmailOrderTransport(
      await createGmailTransport(ordersGmail.sender, ordersGmail.credentialsFile),
    );
    const navigation = loadF10Analytics(config);
    runtime = createDatabase(config);
    const identity = new FirebaseAdminIdentityProvider(
      config.firebaseProjectId,
      config.f09ExternalTest || config.nodeEnv === "production"
        ? config.appOrigin
        : undefined,
      config.f09ExternalTest
        ? f09LocalFirebaseCredential(config.firebaseProjectId)
        : undefined,
    );
    app = await buildApp({
      config,
      firebaseProjectId: config.firebaseProjectId,
      security: {
        database: runtime.database,
        identity,
        appOrigin: config.appOrigin,
        csrfSecret: config.sessionCsrfSecret,
        production: config.nodeEnv === "production",
        firebaseWebApiKey: config.firebaseWebApiKey,
        firebaseWebAppId: config.firebaseWebAppId,
      },
      portal: {
        database: runtime.database,
        identity,
        appOrigin: config.appOrigin,
        csrfSecret: config.sessionCsrfSecret,
        ...(mail ? { mail } : {}),
      },
      f03: {
        database: runtime.database,
        appOrigin: config.appOrigin,
        mediaStore: createF03MediaStore(config),
      },
      economics: { database: runtime.database, appOrigin: config.appOrigin },
      sales: { database: runtime.database, appOrigin: config.appOrigin },
      orders: { database: runtime.database, appOrigin: config.appOrigin, accepting: Boolean(sendOrderMail), linkSecret: config.sessionCsrfSecret },
      cashOperations: {
        database: runtime.database,
        appOrigin: config.appOrigin,
      },
      ...(analytics?.availableFrom ? {
        catalogAnalytics: { availableFrom: analytics.availableFrom, read: readClient(analytics).navigation },
      } : {}),
      ...(navigation ? { catalogNavigation: catalogNavigationSender(navigation) } : {}),
      checkDatabase: () => verifyDatabaseConnection(runtime!.pool),
      webDistDir: path.resolve(config.webDistDir),
    });
    const stopOrderMail = startOrderMailWorker(
      runtime.database, sendOrderMail, () => app?.log.warn("order_mail_worker_failed"),
      { origin: config.appOrigin, secret: config.sessionCsrfSecret },
    );
    app.addHook("onClose", async () => {
      await stopOrderMail?.();
      await runtime?.close();
    });
    await app.listen({ host: config.host, port: config.port });

    let closing = false;
    const shutdown = async (signal: string) => {
      if (closing) return;
      closing = true;
      app?.log.info({ signal }, "server_shutdown");
      await app?.close();
    };
    process.once("SIGINT", () => void shutdown("SIGINT"));
    process.once("SIGTERM", () => void shutdown("SIGTERM"));
  } catch (error) {
    if (error instanceof InvalidConfigurationError) {
      console.error(
        JSON.stringify({
          event: "configuration_invalid",
          fields: error.invalidFields,
        }),
      );
    } else {
      console.error(
        JSON.stringify({
          event: "server_start_failed",
          message: "No se pudo iniciar la aplicación.",
        }),
      );
    }
    process.exitCode = 1;
    if (app) await app.close();
    else await runtime?.close();
  }
}

await main();
