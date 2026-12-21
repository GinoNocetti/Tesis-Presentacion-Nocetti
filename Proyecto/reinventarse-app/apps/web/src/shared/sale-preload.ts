const keyFor = (actorId: string) => `reinventarse.sale-preload.${actorId}`;

export function readSalePreload(actorId: string): string[] {
  try {
    const saved: unknown = JSON.parse(
      sessionStorage.getItem(keyFor(actorId)) ?? "[]",
    );
    if (!Array.isArray(saved)) return [];
    return [
      ...new Set(
        saved.filter(
          (code): code is string =>
            typeof code === "string" &&
            /^[1-9][0-9]{0,18}$/.test(code) &&
            BigInt(code) <= 9_223_372_036_854_775_807n,
        ),
      ),
    ].slice(0, 50);
  } catch {
    return [];
  }
}

export function stageSalePreload(actorId: string, codes: readonly string[]) {
  const current = readSalePreload(actorId);
  const next = [...new Set([...current, ...codes])];
  if (next.length > 50) throw new Error("La venta admite hasta 50 prendas.");
  sessionStorage.setItem(keyFor(actorId), JSON.stringify(next));
  return next.length;
}

export function clearSalePreload(actorId: string) {
  try {
    sessionStorage.removeItem(keyFor(actorId));
  } catch {
    /* The draft can still be cleared in the current view. */
  }
}
