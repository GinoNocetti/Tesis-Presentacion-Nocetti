import {
  loadF08AnalyticsReader,
  loadF08AnalyticsWorker,
  parseConfig,
} from "../config.js";
import { createDatabase } from "../database/connection.js";
import {
  analyticsDeliveryStatus,
  reconcileAnalytics,
  runAnalyticsBatch,
} from "../modules/f08/analytics-worker.js";
import {
  measurementTransport,
  readClient,
} from "../modules/f08/google-analytics.js";

async function main() {
  const [action, from, to, ...extra] = process.argv.slice(2);
  if (
    extra.length ||
    !(
      (action === "reconcile" && from && to) ||
      ((action === "send" || action === "status") && !from)
    )
  )
    throw new Error("Uso: f08-analytics.ts send|status|reconcile DESDE HASTA");
  const config = loadF08AnalyticsWorker(action === "send");
  const runtime = createDatabase(
    parseConfig({
      NODE_ENV: "test",
      DATABASE_URL: config.url,
      DATABASE_SSL_MODE: "disable",
    }),
  );
  try {
    let batch;
    let reconciliation;
    if (action === "send")
      batch = await runAnalyticsBatch(
        runtime.database,
        measurementTransport(config),
        config.since,
      );
    if (action === "reconcile") {
      const reader = loadF08AnalyticsReader();
      if (!reader) throw new Error("Analytics read identity missing");
      reconciliation = await reconcileAnalytics(
        runtime.database,
        readClient(reader),
        config.since,
        from!,
        to!,
      );
    }
    console.log(
      JSON.stringify(
        {
          batch,
          delivery: await analyticsDeliveryStatus(
            runtime.database,
            config.since,
          ),
          reconciliation,
        },
        null,
        2,
      ),
    );
  } finally {
    await runtime.close();
  }
}

await main().catch(() => {
  console.error(
    "La operación de Analytics no se completó. Revisá el entorno de prueba, la fecha y los permisos.",
  );
  process.exitCode = 1;
});
