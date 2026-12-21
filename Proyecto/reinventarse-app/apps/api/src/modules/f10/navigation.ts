import type { CatalogNavigation } from "@reinventarse/contracts";

export type NavigationEvent =
  | Extract<CatalogNavigation, { event: "visit" }>
  | { event: "view"; clientId: string; itemId: string };
export type NavigationSender = (event: NavigationEvent) => Promise<boolean>;

export function catalogNavigationSender(
  config: { measurementId: string; secret: string },
  request = fetch,
): NavigationSender {
  const endpoint = new URL("https://www.google-analytics.com/mp/collect");
  endpoint.searchParams.set("measurement_id", config.measurementId);
  endpoint.searchParams.set("api_secret", config.secret);
  return async (event) => {
    const id = event.clientId.replaceAll("-", "");
    const clientId = [id.slice(0, 13), id.slice(13, 26)]
      .map((part) => Number.parseInt(part, 16))
      .join(".");
    const body = {
      client_id: clientId,
      consent: { ad_user_data: "DENIED", ad_personalization: "DENIED" },
      events: [
        {
          name: event.event === "visit" ? "rv_catalog_visit" : "rv_item_view",
          params: {
            session_id: Number.parseInt(id.slice(0, 12), 16) || 1,
            engagement_time_msec: 1,
            ...(event.event === "view" ? { rv_item_id: event.itemId } : {}),
          },
        },
      ],
    };
    try {
      const response = await request(endpoint, {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(4000),
        redirect: "error",
      });
      return response.ok;
    } catch {
      return false;
    }
  };
}
