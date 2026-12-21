import { GoogleAuth } from "google-auth-library";
import type {
  SaleAnalyticsPayload,
  SaleAnalyticsTransport,
  SaleRevisionPayload,
} from "../f05/application/analytics-outbox.js";

const names = {
  confirmed: "rv_sale_confirmed",
  void: "rv_sale_void",
  price: "rv_sale_price_revision",
  "exchange-reversal": "rv_exchange_reversal",
  "exchange-replacement": "rv_exchange_replacement",
  retained: "rv_exchange_retained",
} as const;
const visitEvent = "rv_catalog_visit";
const viewEvent = "rv_item_view";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function providerValue(amount: string) {
  if (!/^-?\d+\.\d{2}$/.test(amount))
    throw new Error("Invalid analytics amount");
  const numeric = Number(amount);
  const minorUnits = Math.round(numeric * 100);
  if (
    !Number.isSafeInteger(minorUnits) ||
    BigInt(minorUnits) !== BigInt(amount.replace(".", ""))
  )
    throw new Error("Analytics amount exceeds exact cent conversion");
  return numeric;
}

export function measurementBody(
  payload: SaleAnalyticsPayload | SaleRevisionPayload,
  technicalClientId: string,
) {
  const parts =
    "parts" in payload
      ? payload.parts
      : [
          {
            kind: "confirmed" as const,
            quantity: payload.quantity,
            value: payload.value,
          },
        ];
  const timestamp = Date.parse(payload.occurredAt);
  if (
    !uuid.test(payload.transactionId) ||
    payload.currency !== "ARS" ||
    !Number.isFinite(timestamp) ||
    parts.length === 0 ||
    parts.length > 3 ||
    ("revisionId" in payload && !uuid.test(payload.revisionId))
  )
    throw new Error("Invalid analytics event");
  return {
    client_id: technicalClientId,
    timestamp_micros: timestamp * 1000,
    validation_behavior: "ENFORCE_RECOMMENDATIONS",
    events: parts.map((part) => {
      if (!names[part.kind] || !Number.isSafeInteger(part.quantity))
        throw new Error("Invalid analytics event part");
      return {
        name: names[part.kind],
        params: {
          event_id: `${"revisionId" in payload ? payload.revisionId : payload.transactionId}:${part.kind}`,
          transaction_id: payload.transactionId,
          currency: "ARS",
          value: providerValue(part.value),
          rv_units: part.quantity,
          rv_version: 1,
          ...("channel" in payload && payload.channel === "order" ? { rv_channel: "order" } : {}),
          ...("retained" in part && part.retained
            ? { rv_retained: providerValue(part.retained) }
            : {}),
        },
      };
    }),
  };
}

export function measurementTransport(
  config: { measurementId: string; secret: string; technicalClientId: string },
  request: typeof fetch = fetch,
): SaleAnalyticsTransport {
  return {
    async send(payload) {
      let body;
      try {
        body = measurementBody(payload, config.technicalClientId);
      } catch {
        return "rejected";
      }
      const url = new URL("https://www.google-analytics.com/mp/collect");
      url.searchParams.set("measurement_id", config.measurementId);
      url.searchParams.set("api_secret", config.secret);
      try {
        const response = await request(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10_000),
          redirect: "error",
        });
        return response.ok ? "delivered" : "rejected";
      } catch {
        return "uncertain";
      }
    },
  };
}

type ProviderRow = {
  dimensionValues?: { value: string }[];
  metricValues?: { value: string }[];
};
type ProviderReport = {
  rows?: ProviderRow[];
  rowCount?: number;
  metadata?: {
    dataLossFromOtherRow?: boolean;
    subjectToThresholding?: boolean;
    samplingMetadatas?: unknown[];
  };
};
type DateRange = { startDate: string; endDate: string };
type AnalyticsConfig = { propertyId: string; credentialFile: string };

export function readClient(
  config: AnalyticsConfig,
  request: typeof fetch = fetch,
  accessToken?: () => Promise<string | null>,
) {
  const auth = new GoogleAuth({
    keyFilename: config.credentialFile,
    scopes: ["https://www.googleapis.com/auth/analytics.readonly"],
  });
  const getToken = accessToken ?? (() => auth.getAccessToken());
  async function batch(requests: Record<string, unknown>[]) {
    const token = await getToken();
    if (!token) throw new Error("Analytics read identity unavailable");
    const response = await request(
      `https://analyticsdata.googleapis.com/v1beta/properties/${config.propertyId}:batchRunReports`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
        },
        body: JSON.stringify({ requests }),
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      },
    );
    if (!response.ok) throw new Error("Analytics report unavailable");
    const result = (await response.json()) as { reports?: ProviderReport[] };
    if (
      result.reports?.length !== requests.length ||
      result.reports.some(
        (report) =>
          report.metadata?.dataLossFromOtherRow ||
          report.metadata?.subjectToThresholding ||
          report.metadata?.samplingMetadatas?.length,
      )
    )
      throw new Error("Incomplete analytics reports");
    return result.reports;
  }
  return {
    async navigation(range: DateRange, previous?: DateRange) {
      const requestFor = (event: string, metric: string, dates = range) => ({
        dateRanges: [dates],
        metrics: [{ name: metric }],
        dimensionFilter: {
          filter: {
            fieldName: "eventName",
            stringFilter: {
              matchType: "EXACT",
              value: event,
              caseSensitive: true,
            },
          },
        },
      });
      const pageSize = 1_000;
      const itemPage = (offset: number) => ({
        ...requestFor(viewEvent, "eventCount"),
        dimensions: [{ name: "customEvent:rv_item_id" }],
        orderBys: [
          { metric: { metricName: "eventCount" }, desc: true },
          { dimension: { dimensionName: "customEvent:rv_item_id" } },
        ],
        limit: String(pageSize),
        offset: String(offset),
      });
      const visitsRequest = requestFor(visitEvent, "sessions");
      const viewsRequest = requestFor(viewEvent, "eventCount");
      const dimensions = [{ name: "date" }];
      const comparison = previous
        ? batch([
            requestFor(visitEvent, "sessions", previous),
            requestFor(viewEvent, "eventCount", previous),
          ]).then(([visits, views]) => ({
            from: previous.startDate,
            to: previous.endDate,
            visits: countMetric(visits?.rows?.[0]),
            views: countMetric(views?.rows?.[0]),
          })).catch(() => null)
        : null;
      const [visits, views, popular, visitsByDay, viewsByDay] = await batch([
        visitsRequest,
        viewsRequest,
        itemPage(0),
        { ...visitsRequest, dimensions, limit: "10000" },
        { ...viewsRequest, dimensions, limit: "10000" },
      ]);
      const ranked = [...(popular?.rows ?? [])];
      const rowCount = popular?.rowCount ?? ranked.length;
      while (ranked.length < rowCount) {
        const [next] = await batch([itemPage(ranked.length)]);
        if (!next?.rows?.length || next.rowCount !== rowCount)
          throw new Error("Incomplete analytics ranking");
        ranked.push(...next.rows);
      }
      const items = ranked.flatMap((row) => {
        const id = row.dimensionValues?.[0]?.value?.toLowerCase() ?? "";
        return uuid.test(id) ? [{ id, views: countMetric(row) }] : [];
      });
      if (new Set(items.map(({ id }) => id)).size !== items.length)
        throw new Error("Duplicate analytics ranking rows");
      const dailyVisits = dailyCounts(visitsByDay);
      const dailyViews = dailyCounts(viewsByDay);
      const dates = [...new Set([...dailyVisits.keys(), ...dailyViews.keys()])].sort();
      return {
        visits: countMetric(visits?.rows?.[0]),
        views: countMetric(views?.rows?.[0]),
        previous: await comparison,
        timeline: dates.map((on) => ({
          on,
          visits: dailyVisits.get(on) ?? 0,
          views: dailyViews.get(on) ?? 0,
        })),
        items,
        itemsTruncated: items.length !== ranked.length,
      };
    },
    async sales(range: DateRange) {
      const [result] = await batch([
        {
          dateRanges: [range],
          dimensions: [{ name: "date" }, { name: "eventName" }],
          metrics: [
            { name: "eventCount" },
            { name: "eventValue" },
            { name: "customEvent:rv_units" },
          ],
          dimensionFilter: {
            filter: {
              fieldName: "eventName",
              inListFilter: {
                values: Object.values(names),
                caseSensitive: true,
              },
            },
          },
          limit: "10000",
        },
      ]);
      if ((result?.rowCount ?? 0) > (result?.rows?.length ?? 0))
        throw new Error("Analytics reconciliation exceeds response limit");
      return (result?.rows ?? []).map((row) => ({
        date: row.dimensionValues?.[0]?.value,
        type: row.dimensionValues?.[1]?.value,
        count: countMetric(row),
        amount: row.metricValues?.[1]?.value,
        quantity: row.metricValues?.[2]?.value,
      }));
    },
  };
}

function countMetric(row?: ProviderRow) {
  if (!row) return 0;
  const value = row.metricValues?.[0]?.value;
  if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new Error("Invalid analytics count");
  return Number(value);
}

export type CatalogAnalyticsReader = {
  availableFrom: string;
  read: ReturnType<typeof readClient>["navigation"];
};

function dailyCounts(report?: ProviderReport) {
  const rows = report?.rows ?? [];
  if ((report?.rowCount ?? rows.length) !== rows.length)
    throw new Error("Incomplete analytics timeline");
  return new Map(rows.map((row) => {
    const date = row.dimensionValues?.[0]?.value ?? "";
    if (!/^\d{8}$/.test(date)) throw new Error("Invalid analytics date");
    return [`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`, countMetric(row)];
  }));
}
