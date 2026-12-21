import { Decimal } from "decimal.js";

const D = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_UP });
export const algorithm = "f00-budget-v2";
export interface Origin {
  id: string;
  order: number;
  money: string;
  numerator: string;
  denominator: string;
  purchased: string;
  benefit: string;
  initialMoney: string;
  initialBonus: string;
  removedBonus: string;
  eligible: boolean;
}
export interface Application {
  origin: string;
  debit: string;
  benefit: string;
}
export function cents(value: string): Decimal {
  if (!/^(0|[1-9]\d{0,15})\.\d{2}$/.test(value))
    throw new Error("INVALID_MONEY");
  const parsed = new D(value).mul(100);
  if (parsed.gt("999999999999999999")) throw new Error("MONEY_RANGE");
  return parsed;
}
const money = (value: Decimal) => value.div(100).toFixed(2);
const round = (value: Decimal) => value.toDecimalPlaces(0, D.ROUND_HALF_UP);
// Multiply before dividing so a repeating factor never moves an exact half cent.
const roundedRatio = (
  value: Decimal,
  numerator: Decimal,
  denominator: Decimal,
) => round(value.mul(numerator).div(denominator));
export function sumMoney(values: readonly string[]): string {
  return money(
    values.reduce((total, value) => total.plus(cents(value)), new D(0)),
  );
}

export function initialBenefit(
  amount: string,
  numerator: string,
  denominator: string,
): string {
  return money(
    roundedRatio(
      cents(amount),
      new D(numerator).minus(denominator),
      new D(denominator),
    ),
  );
}
function state(origin: Origin) {
  const m = cents(origin.money);
  const u = cents(origin.purchased);
  const b = cents(origin.benefit);
  if (
    !/^[1-9]\d{0,31}$/.test(origin.numerator) ||
    !/^[1-9]\d{0,31}$/.test(origin.denominator)
  )
    throw new Error("INVALID_FACTOR");
  const numerator = new D(origin.numerator);
  const denominator = new D(origin.denominator);
  const initial = cents(origin.initialMoney);
  const budget = cents(origin.initialBonus);
  const removed = cents(origin.removedBonus);
  if (
    numerator.lt(denominator) ||
    m.plus(u).gt(initial) ||
    !budget.eq(
      roundedRatio(initial, numerator.minus(denominator), denominator),
    ) ||
    b.plus(removed).gt(budget)
  )
    throw new Error("INVALID_ORIGIN");
  return { m, u, b, numerator, denominator, budget, removed };
}
function powerInCents({
  m,
  b,
  numerator,
  denominator,
  budget,
  removed,
}: ReturnType<typeof state>): Decimal {
  const remainingBonus = budget.minus(b).minus(removed);
  return D.min(roundedRatio(m, numerator, denominator), m.plus(remainingBonus));
}

export function power(origin: Origin): string {
  return money(powerInCents(state(origin)));
}
export function share(price: string, numerator = "1", denominator = "2") {
  const p = cents(price);
  const n = new D(numerator);
  const d = new D(denominator);
  if (!n.isFinite() || !d.isFinite() || d.lte(0) || n.lt(0) || n.gt(d))
    throw new Error("INVALID_SHARE");
  const owner = round(p.mul(n).div(d));
  return { owner: money(owner), business: money(p.minus(owner)) };
}

// A per-origin finite rounding budget prevents creating benefit by splitting purchases.
function orderedOrigins(origins: readonly Origin[]): Origin[] {
  const next = origins.map((o) => ({ ...o }));
  if (
    new Set(next.map((o) => o.id)).size !== next.length ||
    new Set(next.map((o) => o.order)).size !== next.length
  )
    throw new Error("AMBIGUOUS_FIFO");
  return next.sort((a, b) => a.order - b.order);
}

export function purchase(origins: readonly Origin[], price: string) {
  let pending = cents(price);
  const applications: Application[] = [];
  const next = orderedOrigins(origins);
  for (const o of next) {
    const originState = state(o);
    const { m, u, b, numerator, denominator, budget, removed } = originState;
    if (m.isZero() || pending.isZero()) continue;
    const covered = D.min(pending, powerInCents(originState));
    let debit = D.min(
      m,
      covered,
      D.max(1, roundedRatio(covered, denominator, numerator)),
    );
    // Required debit is monotone: binary search avoids loops over large ARS amounts.
    const valid = (d: Decimal) =>
      covered.minus(d).plus(b).plus(removed).lte(budget) &&
      covered
        .minus(d)
        .lte(roundedRatio(d, numerator.minus(denominator), denominator));
    if (!valid(debit)) {
      let lo = debit;
      let hi = D.min(m, covered);
      while (lo.lt(hi)) {
        const mid = lo.plus(hi).div(2).floor();
        if (valid(mid)) hi = mid;
        else lo = mid.plus(1);
      }
      debit = lo;
    }
    if (!valid(debit)) throw new Error("UNREALIZABLE_POWER");
    const bonus = covered.minus(debit);
    o.money = money(m.minus(debit));
    o.purchased = money(u.plus(debit));
    o.benefit = money(b.plus(bonus));
    applications.push({
      origin: o.id,
      debit: money(debit),
      benefit: money(bonus),
    });
    pending = pending.minus(covered);
  }
  return { algorithm, origins: next, applications, external: money(pending) };
}

export function withdraw(origins: readonly Origin[], amount: string) {
  let pending = cents(amount);
  if (pending.isZero()) throw new Error("INVALID_WITHDRAWAL");
  const next = orderedOrigins(origins);
  const applications: Application[] = [];
  for (const o of next) {
    const { m, b, budget, removed } = state(o);
    if (!o.eligible || pending.isZero()) continue;
    const debit = D.min(pending, cents(o.money));
    if (debit.isZero()) continue;
    o.money = money(cents(o.money).minus(debit));
    // The withdrawn portion cannot retain its buying bonus. Any rounding remainder
    // stays on the remaining monetary credit; full withdrawal removes the rest.
    const availableBonus = budget.minus(b).minus(removed);
    const forfeited = round(availableBonus.mul(debit).div(m));
    o.removedBonus = money(removed.plus(forfeited));
    applications.push({ origin: o.id, debit: money(debit), benefit: "0.00" });
    pending = pending.minus(debit);
  }
  if (!pending.isZero()) throw new Error("INSUFFICIENT_ELIGIBLE");
  return { origins: next, applications };
}

export function purchaseUsingBalance(
  origins: readonly Origin[],
  amount: string,
  price?: string,
) {
  let pending = cents(amount);
  let funded = new D(0);
  if (pending.isZero()) throw new Error("INVALID_BALANCE_SELECTION");
  const priceInCents = price === undefined ? null : cents(price);
  if (priceInCents?.lt(pending))
    throw new Error("SELECTED_BALANCE_EXCEEDS_PRICE");
  let bonusRoom = priceInCents?.minus(pending);
  const next = orderedOrigins(origins);
  const applications: Application[] = [];
  for (const o of next) {
    const { m, u, b, numerator, denominator, budget, removed } = state(o);
    if (pending.isZero() || m.isZero()) continue;
    const debit = D.min(pending, m);
    const eligibleBonus = D.min(
      roundedRatio(debit, numerator.minus(denominator), denominator),
      budget.minus(b).minus(removed),
    );
    const bonus =
      bonusRoom === undefined ? eligibleBonus : D.min(eligibleBonus, bonusRoom);
    bonusRoom = bonusRoom?.minus(bonus);
    funded = funded.plus(debit).plus(bonus);
    o.money = money(m.minus(debit));
    o.purchased = money(u.plus(debit));
    o.benefit = money(b.plus(bonus));
    applications.push({
      origin: o.id,
      debit: money(debit),
      benefit: money(bonus),
    });
    pending = pending.minus(debit);
  }
  if (!pending.isZero()) throw new Error("INSUFFICIENT_BALANCE");
  return {
    algorithm,
    origins: next,
    applications,
    external:
      priceInCents === null ? "0.00" : money(priceInCents.minus(funded)),
  };
}

// Hamilton/largest remainders with stable line ordinals, exact integer cents.
export function distribute(
  total: string,
  weights: readonly { id: string; order: number; price: string }[],
) {
  const t = cents(total);
  const ordered = [...weights].sort((a, b) => a.order - b.order);
  if (
    !ordered.length ||
    new Set(ordered.map((x) => x.order)).size !== ordered.length ||
    new Set(ordered.map((x) => x.id)).size !== ordered.length
  )
    throw new Error("INVALID_LINES");
  const sum = ordered.reduce((v, w) => v.plus(cents(w.price)), new D(0));
  if (t.isZero()) return ordered.map((w) => ({ id: w.id, amount: "0.00" }));
  if (sum.isZero() || t.gt(sum)) throw new Error("INVALID_DISTRIBUTION");
  const parts = ordered.map((w) => {
    const raw = t.mul(cents(w.price)).div(sum);
    return { ...w, assigned: raw.floor(), remainder: raw.minus(raw.floor()) };
  });
  let extra = t.minus(parts.reduce((v, w) => v.plus(w.assigned), new D(0)));
  for (const p of [...parts].sort(
    (a, b) => b.remainder.comparedTo(a.remainder) || a.order - b.order,
  )) {
    if (extra.isZero()) break;
    p.assigned = p.assigned.plus(1);
    extra = extra.minus(1);
  }
  return parts.map((p) => ({ id: p.id, amount: money(p.assigned) }));
}
