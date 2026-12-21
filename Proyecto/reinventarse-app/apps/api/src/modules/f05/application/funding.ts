import { HttpError } from "../../../http/errors.js";
import {
  power,
  sumMoney,
  type Application,
  type Origin,
} from "../../f04/domain/money.js";

export function validateFundingErrors<Result>(calculate: () => Result): Result {
  try {
    return calculate();
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "INSUFFICIENT_BALANCE")
        throw new HttpError(
          409,
          "INSUFFICIENT_BALANCE",
          "El saldo monetario disponible es menor que el importe indicado.",
        );
      if (error.message === "SELECTED_BALANCE_EXCEEDS_PRICE")
        throw new HttpError(
          422,
          "BALANCE_EXCEEDS_PRICE",
          "El saldo a aplicar supera el precio de la compra.",
        );
      if (error.message === "INVALID_BALANCE_SELECTION")
        throw new HttpError(
          422,
          "INVALID_BALANCE_SELECTION",
          "Indicá un saldo a usar mayor que cero.",
        );
    }
    throw error;
  }
}

export function fundingAmounts(
  funding: { applications: readonly Application[]; external: string },
  total?: string,
) {
  return {
    total:
      total ??
      sumMoney(
        funding.applications.flatMap(({ debit, benefit }) => [debit, benefit]),
      ),
    debit: sumMoney(funding.applications.map(({ debit }) => debit)),
    benefit: sumMoney(funding.applications.map(({ benefit }) => benefit)),
    external: funding.external,
  };
}

export function accountAmounts(origins: readonly Origin[]) {
  return {
    balance: sumMoney(origins.map(({ money }) => money)),
    eligible: sumMoney(
      origins.filter(({ eligible }) => eligible).map(({ money }) => money),
    ),
    waiting: sumMoney(
      origins.filter(({ eligible }) => !eligible).map(({ money }) => money),
    ),
    power: sumMoney(origins.map(power)),
  };
}
