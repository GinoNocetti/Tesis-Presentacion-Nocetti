import { distribute, cents, type Application, type Origin } from "./money.js";
export interface Cell {
  origin: string;
  line: string;
  debit: string;
  benefit: string;
}
export interface Financing {
  cells: Cell[];
  external: { line: string; amount: string }[];
  reversed: string[];
}
export function matrix(
  applications: Application[],
  external: string,
  lines: { id: string; order: number; price: string }[],
): Financing {
  let capacities = lines.map((l) => ({ ...l }));
  const cells: Cell[] = [];
  for (const app of applications) {
    const debit = distribute(app.debit, capacities);
    capacities = capacities.map((l) => ({
      ...l,
      price: cents(l.price)
        .minus(cents(debit.find((d) => d.id === l.id)!.amount))
        .div(100)
        .toFixed(2),
    }));
    const benefit = distribute(app.benefit, capacities);
    for (const l of lines)
      cells.push({
        origin: app.origin,
        line: l.id,
        debit: debit.find((d) => d.id === l.id)!.amount,
        benefit: benefit.find((d) => d.id === l.id)!.amount,
      });
    capacities = capacities.map((l) => ({
      ...l,
      price: cents(l.price)
        .minus(cents(benefit.find((d) => d.id === l.id)!.amount))
        .div(100)
        .toFixed(2),
    }));
  }
  const remaining = capacities.reduce(
    (s, l) => s.plus(cents(l.price)),
    cents("0.00"),
  );
  if (!remaining.eq(cents(external))) throw new Error("FINANCING_MISMATCH");
  return {
    cells,
    external: capacities.map((l) => ({ line: l.id, amount: l.price })),
    reversed: [],
  };
}
// Exact recorded deltas only. Business authorization and credit-intact checks belong
// to F07; this mechanism cannot authorize a commercial return by itself.
export function reverseLine(
  origins: readonly Origin[],
  financing: Financing,
  line: string,
) {
  if (
    financing.reversed.includes(line) ||
    !financing.external.some((l) => l.line === line)
  )
    throw new Error("INVALID_REVERSAL");
  const next = origins.map((o) => ({ ...o }));
  for (const cell of financing.cells.filter((c) => c.line === line)) {
    const o = next.find((o) => o.id === cell.origin);
    if (!o) throw new Error("MISSING_ORIGIN");
    const m = cents(o.money).plus(cents(cell.debit));
    const u = cents(o.purchased).minus(cents(cell.debit));
    const b = cents(o.benefit).minus(cents(cell.benefit));
    if (m.gt(cents(o.initialMoney)) || u.lt(0) || b.lt(0))
      throw new Error("INVALID_REVERSAL");
    o.money = m.div(100).toFixed(2);
    o.purchased = u.div(100).toFixed(2);
    o.benefit = b.div(100).toFixed(2);
  }
  return {
    origins: next,
    financing: { ...financing, reversed: [...financing.reversed, line] },
  };
}
