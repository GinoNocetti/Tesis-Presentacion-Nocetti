import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { GoogleAuth } from "google-auth-library";
import {
  loadF08AnalyticsReader,
  loadF10Analytics,
  parseConfig,
} from "../apps/api/src/config.js";
import { businessDate } from "../apps/api/src/modules/f03/domain/rules.js";
import { readClient } from "../apps/api/src/modules/f08/google-analytics.js";
import {
  catalogNavigationSender,
  type NavigationEvent,
} from "../apps/api/src/modules/f10/navigation.js";

const database = URL.parse(process.env.F10_UAT_DATABASE_URL ?? "");
if (
  !database ||
  database.protocol !== "postgresql:" ||
  database.hostname !== "127.0.0.1" ||
  database.port !== "55943" ||
  database.pathname !== "/reinventarse_f10_demo" ||
  database.username !== "reinventarse" ||
  database.search ||
  database.hash
)
  throw new Error("Usá la base sintética dedicada a F10.");
const config = parseConfig({
  NODE_ENV: "test",
  APP_ORIGIN: "http://127.0.0.1:43243",
  DATABASE_URL: database.href,
});
const target = loadF10Analytics(config);
if (!target)
  throw new Error(
    "La propiedad autorizada de prueba requiere F10_GA_TEST_NAVIGATION=true.",
  );
const pool = new Pool({
  connectionString: database.href,
  connectionTimeoutMillis: 5000,
});
try {
  const item = (
    await pool.query<{ id: string }>(
      "select i.id from inventory_items i join suppliers s on s.id = i.supplier_id where i.catalog_published and s.name = $1 and i.product_name = $2",
      ["Proveedora sintética F10", "Camisa de lino"],
    )
  ).rows[0];
  if (!item) throw new Error("Falta la prenda sintética del ensayo.");
  const clientId = randomUUID();
  const events: NavigationEvent[] = [
    { event: "visit", clientId },
    { event: "view", clientId, itemId: item.id },
  ];
  const validate = catalogNavigationSender(target, async (url, init) => {
    const debug = new URL(String(url));
    debug.pathname = "/debug/mp/collect";
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const response = await fetch(debug, {
      ...init,
      body: JSON.stringify({
        ...body,
        validation_behavior: "ENFORCE_RECOMMENDATIONS",
      }),
    });
    const result = (await response.json()) as {
      validationMessages?: { validationCode?: string; fieldPath?: string }[];
    };
    console.log(
      JSON.stringify({
        check: "respuesta_diagnostico",
        http: response.status,
        issues: result.validationMessages?.map((issue) => ({
          code: issue.validationCode,
          field: issue.fieldPath,
        })),
      }),
    );
    return new Response(null, {
      status:
        response.ok && result.validationMessages?.length === 0 ? 204 : 400,
    });
  });
  if (!process.argv.includes("--read-only")) {
    const validated = await Promise.all(events.map(validate));
    console.log(JSON.stringify({ check: "diagnostico_google", validated }));
    if (validated.some((value) => !value)) process.exitCode = 1;
    else if (process.argv.includes("--send")) {
      const send = catalogNavigationSender(target);
      const delivered = [];
      for (const event of events) delivered.push(await send(event));
      console.log(
        JSON.stringify({ check: "acuse_measurement_protocol", delivered }),
      );
      if (delivered.some((value) => !value)) process.exitCode = 1;
    }
  }
  const analytics = loadF08AnalyticsReader();
  if (analytics) {
    try {
      const date = businessDate(new Date());
      const report = await readClient(analytics).navigation({
        startDate: date,
        endDate: date,
      });
      console.log(
        JSON.stringify({
          check: "lectura_data_api",
          read: true,
          date,
          visits: report.visits,
          views: report.views,
          seedItemVisible: report.items.some((row) => row.id === item.id),
        }),
      );
    } catch {
      console.log(JSON.stringify({ check: "lectura_data_api", read: false }));
    }
    try {
      const auth = new GoogleAuth({
        keyFilename: analytics.credentialFile,
        scopes: ["https://www.googleapis.com/auth/analytics.readonly"],
      });
      const session = await auth.getClient();
      const response = await session.request<{
        rows?: {
          dimensionValues: { value: string }[];
          metricValues: { value: string }[];
        }[];
      }>({
        url: `https://analyticsdata.googleapis.com/v1beta/properties/${analytics.propertyId}:runRealtimeReport`,
        method: "POST",
        data: {
          dimensions: [{ name: "eventName" }],
          metrics: [{ name: "eventCount" }],
          dimensionFilter: {
            filter: {
              fieldName: "eventName",
              inListFilter: {
                values: ["rv_catalog_visit", "rv_item_view"],
                caseSensitive: true,
              },
            },
          },
        },
      });
      const counts = Object.fromEntries(
        response.data.rows?.map((row) => [
          row.dimensionValues[0]?.value,
          Number(row.metricValues[0]?.value),
        ]) ?? [],
      );
      console.log(
        JSON.stringify({
          check: "tiempo_real",
          visits: counts.rv_catalog_visit ?? 0,
          views: counts.rv_item_view ?? 0,
        }),
      );
    } catch {
      console.log(JSON.stringify({ check: "tiempo_real", read: false }));
    }
  }
} finally {
  await pool.end();
}
