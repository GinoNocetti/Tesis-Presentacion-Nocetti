const filterKeys = [
  "q",
  "category",
  "subcategory",
  "segment",
  "color",
  "size",
  "min",
  "max",
  "offers",
  "sort",
] as const;

export function filtersFrom(search: URLSearchParams) {
  const result = new URLSearchParams();
  for (const key of filterKeys) {
    const value = search.get(key);
    if (value) result.set(key, value);
  }
  return result;
}

export function setFilters(
  search: URLSearchParams,
  changes: Record<string, string | null>,
) {
  const next = filtersFrom(search);
  for (const [key, value] of Object.entries(changes)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return next;
}

export function toPriceCents(raw: string) {
  if (!/^\d{1,8}(?:[,.]\d{1,2})?$/u.test(raw)) return null;
  const [integer, decimals = ""] = raw.split(/[,.]/u);
  const cents = Number(integer) * 100 + Number(decimals.padEnd(2, "0"));
  return cents <= 2147483647 ? String(cents) : null;
}

export function priceInput(cents: string | null) {
  return cents && /^\d{1,10}$/u.test(cents)
    ? (Number(cents) / 100).toLocaleString("es-AR", {
        useGrouping: false,
        maximumFractionDigits: 2,
      })
    : "";
}
