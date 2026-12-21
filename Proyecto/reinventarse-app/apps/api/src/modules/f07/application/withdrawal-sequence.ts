import {
  cents,
  purchase,
  purchaseUsingBalance,
  sumMoney,
  withdraw,
  type Application,
  type Origin,
} from "../../f04/domain/money.js";
import { reject } from "./correction-plan.js";

export type HistoricOrigin = {
  id: string;
  supplier_id: string;
  credited_at: Date;
  withdrawal_at: Date | null;
  sale_id: string | null;
  initial_amount: string;
  remaining_amount: string;
  purchased_amount: string;
  benefit_budget: string;
  benefit_applied: string;
  benefit_removed: string;
  factor_numerator: number;
  factor_denominator: number;
};
export type Debit = {
  origin_id: string;
  debit: string;
  benefit: string;
  benefit_removed: string;
};
export type LaterDebit = Debit & {
  operation: string;
  supplier: string;
  at: Date;
  sale: boolean;
  price: string | null;
};
const minus = (left: string, right: string) =>
  cents(left).minus(cents(right)).div(100).toFixed(2);

function sameApplications(result: Application[], logged: Debit[]) {
  return (
    result.length === logged.length &&
    result.every((entry) =>
      logged.some(
        (expected) =>
          expected.origin_id === entry.origin &&
          expected.debit === entry.debit &&
          expected.benefit === entry.benefit,
      ),
    )
  );
}

function tryAllocation<T>(operation: () => T): T | null {
  try {
    return operation();
  } catch (error) {
    if (
      error instanceof Error &&
      [
        "INSUFFICIENT_ELIGIBLE",
        "INSUFFICIENT_BALANCE",
        "INVALID_ORIGIN",
        "UNREALIZABLE_POWER",
      ].includes(error.message)
    )
      return null;
    throw error;
  }
}

export function validateWithdrawalSequence(
  origins: HistoricOrigin[],
  old: Debit[],
  later: LaterDebit[],
  correction: { supplierId: string; at: Date; amount: string },
) {
  const initial = [...old, ...later];
  if (
    initial.some(
      (item) => !origins.some((origin) => origin.id === item.origin_id),
    )
  )
    reject(
      "La secuencia de aplicaciones incluye un crédito que ya no está vigente.",
    );

  const states = new Map(
    origins.map((origin, order) => {
      const app = initial.filter((item) => item.origin_id === origin.id);
      const purchased = sumMoney(
        later
          .filter((item) => item.origin_id === origin.id && item.sale)
          .map((item) => item.debit),
      );
      const state: Origin = {
        id: origin.id,
        order,
        eligible: false,
        money: sumMoney([
          origin.remaining_amount,
          ...app.map((item) => item.debit),
        ]),
        purchased: minus(origin.purchased_amount, purchased),
        numerator: String(origin.factor_numerator),
        denominator: String(origin.factor_denominator),
        initialMoney: origin.initial_amount,
        initialBonus: origin.benefit_budget,
        benefit: minus(
          origin.benefit_applied,
          sumMoney(app.map((item) => item.benefit)),
        ),
        removedBonus: minus(
          origin.benefit_removed,
          sumMoney(app.map((item) => item.benefit_removed)),
        ),
      };
      if (
        [state.purchased, state.benefit, state.removedBonus].some((value) =>
          value.startsWith("-"),
        )
      )
        reject(
          "Las aplicaciones registradas no coinciden con el saldo del crédito.",
        );
      return [origin.id, state] as const;
    }),
  );
  const at = (supplier: string, date: Date, excludedSale?: string) =>
    origins
      .filter(
        (origin) =>
          origin.supplier_id === supplier &&
          origin.credited_at <= date &&
          origin.sale_id !== excludedSale,
      )
      .map((origin) => ({
        ...states.get(origin.id)!,
        eligible: origin.withdrawal_at === null || origin.withdrawal_at <= date,
      }));
  const store = (values: Origin[]) => {
    for (const origin of values) states.set(origin.id, origin);
  };
  const available = at(correction.supplierId, correction.at);
  const corrected = tryAllocation(() => withdraw(available, correction.amount));
  if (!corrected)
    reject("La cuenta correcta no tenía saldo retirable suficiente.");
  const applications = corrected.applications.map((entry) => ({
    origin_id: entry.origin,
    debit: entry.debit,
    benefit: entry.benefit,
    benefit_removed: minus(
      corrected.origins.find((item) => item.id === entry.origin)!.removedBonus,
      states.get(entry.origin)!.removedBonus,
    ),
  }));
  store(corrected.origins);

  const sequence = new Map<string, LaterDebit[]>();
  for (const item of later) {
    const group = sequence.get(item.operation) ?? [];
    group.push(item);
    sequence.set(item.operation, group);
  }
  let previous: LaterDebit | undefined;
  for (const logged of sequence.values()) {
    const event = logged[0]!;
    if (
      event.at.getTime() === correction.at.getTime() ||
      previous?.at.getTime() === event.at.getTime()
    )
      reject(
        "Hay aplicaciones simultáneas cuyo orden histórico no se puede verificar.",
      );
    previous = event;
    const available = at(
      event.supplier,
      event.at,
      event.sale ? event.operation : undefined,
    );
    const debit = sumMoney(logged.map((item) => item.debit));
    if (event.sale) {
      const price = event.price;
      if (!price)
        reject("No se pudo verificar el precio de una compra posterior.");
      const candidates = [
        () => purchase(available, price),
        () => purchaseUsingBalance(available, debit, price),
      ];
      const matching = candidates
        .map((candidate) => tryAllocation(candidate))
        .find(
          (candidate) =>
            candidate && sameApplications(candidate.applications, logged),
        );
      if (!matching)
        reject(
          "La secuencia corregida cambiaría una compra posterior.",
        );
      store(matching.origins);
    } else {
      const match = tryAllocation(() => withdraw(available, debit));
      if (
        !match ||
        !sameApplications(match.applications, logged) ||
        logged.some((record) => {
          const updated = match.origins.find(
            (origin) => origin.id === record.origin_id,
          )!;
          return (
            minus(
              updated.removedBonus,
              states.get(record.origin_id)!.removedBonus,
            ) !== record.benefit_removed
          );
        })
      )
        reject(
          "La secuencia corregida cambiaría las aplicaciones de un retiro posterior.",
        );
      store(match.origins);
    }
  }
  return { applications, states };
}
