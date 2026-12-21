import type { CatalogNavigation } from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";

export const api = "/api/v1/catalog";
export const shop = "/tienda";
export const browse = `${shop}/catalogo`;
export const itemUrl = (code: string) => `${shop}/prendas/${code}`;
export const validCode = (code: string) => /^[1-9][0-9]{0,18}$/u.test(code);
export const money = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
});
export const favoriteKey = "reinventarse.catalog.favorites.v1";

export function catalogGet<T>(path: string, signal: AbortSignal) {
  return requestJson<T>(`${api}${path}`, { signal, credentials: "omit" });
}

export function loadFavorites() {
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem(favoriteKey) ?? "[]",
    );
    if (Array.isArray(value))
      return [
        ...new Set(
          value.filter(
            (code): code is string =>
              typeof code === "string" && validCode(code),
          ),
        ),
      ].slice(0, 100);
  } catch {
    // The shop remains usable with browser storage disabled.
  }
  return [];
}

export function track(event: CatalogNavigation) {
  void fetch(`${api}/navigation`, {
    method: "POST",
    credentials: "omit",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
    keepalive: true,
  }).catch(() => {});
}
