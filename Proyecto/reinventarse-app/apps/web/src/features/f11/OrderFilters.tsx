import type { OrderManagementQuery } from "@reinventarse/contracts";
import { FormField } from "../../shared/ui/FormField.js";
import {
  amountComparisons,
  NumericComparison,
} from "../../shared/ui/NumericComparison.js";
import { decimalInput, isDecimalAmountDraft } from "../f05/shared.js";
import "../f05/statement.css";

const amountOperators = [...amountComparisons, ["between", "Entre"]] as const;
const quantityOperators = [
  ["eq", "Igual a"],
  ["gte", "Como mínimo"],
  ["lte", "Como máximo"],
  ["between", "Entre"],
] as const;

const dates = ["fechaDesde", "fechaHasta"] as const;
const amounts = ["compararImporte", "importe", "importeHasta"] as const;
const quantities = ["compararPrendas", "prendas", "prendasHasta"] as const;
export const orderFilterKeys = [
  "estado",
  ...dates,
  ...amounts,
  ...quantities,
] as const;
type FilterKey = (typeof orderFilterKeys)[number];

function readComparison<Operator extends string>(
  params: URLSearchParams,
  [mode, first, last]: readonly [FilterKey, FilterKey, FilterKey],
  options: readonly (readonly [Operator, string])[],
  parse: (value: string) => string | null,
) {
  const operator =
    options.find(([value]) => value === params.get(mode))?.[0] ??
    options[0]![0];
  const value = params.get(first) ?? "";
  const max = operator === "between" ? (params.get(last) ?? "") : "";
  const active = Boolean(value || max);
  const low = value ? parse(value) : null;
  const high = max ? parse(max) : null;
  const incomplete = operator === "between" && Boolean(value) !== Boolean(max);
  const error =
    !active || incomplete
      ? undefined
      : low === null || (operator === "between" && high === null)
        ? operator === "between"
          ? "Ingresá ambos límites con valores válidos."
          : "Ingresá un valor válido."
        : high !== null && BigInt(low) > BigInt(high)
          ? "El límite superior debe ser igual o mayor al inferior."
          : undefined;
  return { operator, value, max, low, high, error, incomplete };
}

function parseAmount(value: string) {
  const decimal = decimalInput(value.replace(/[.,]$/, ""));
  return decimal === null ? null : BigInt(decimal.replace(".", "")).toString();
}

function parseQuantity(value: string) {
  return /^\d{1,18}$/.test(value) ? BigInt(value).toString() : null;
}

function amountDraft(value: string) {
  const trimmed = value.trim().replace(/^\$\s*/, "");
  const decimal = /^(?:[1-9]\d{0,2})(?:\.\d{3})+(?:,\d{0,2})?$/.test(trimmed)
    ? trimmed.replaceAll(".", "")
    : trimmed;
  return isDecimalAmountDraft(decimal) ? decimal : null;
}

function validDate(value: string) {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().startsWith(value)
  );
}

export function readOrderCriteria(params: URLSearchParams) {
  const from = params.get(dates[0]) ?? "";
  const to = params.get(dates[1]) ?? "";
  const dateError =
    (from && !validDate(from)) || (to && !validDate(to))
      ? "Ingresá una fecha válida."
      : from && to && from > to
        ? "Ingresá una fecha igual o posterior a Desde."
        : undefined;
  const amount = readComparison(params, amounts, amountOperators, parseAmount);
  const quantity = readComparison(
    params,
    quantities,
    quantityOperators,
    parseQuantity,
  );
  const dateQuery: OrderManagementQuery | undefined = dateError
    ? undefined
    : { ...(from ? { from } : {}), ...(to ? { to } : {}) };
  const amountQuery: OrderManagementQuery | undefined =
    amount.incomplete || amount.error
      ? undefined
      : amount.low === null
        ? {}
        : {
            amountOperator: amount.operator,
            amountCents: amount.low,
            ...(amount.high !== null ? { amountMaxCents: amount.high } : {}),
          };
  const quantityQuery: OrderManagementQuery | undefined =
    quantity.incomplete || quantity.error
      ? undefined
      : quantity.low === null
        ? {}
        : {
            quantityOperator: quantity.operator,
            quantity: quantity.low,
            ...(quantity.high !== null ? { quantityMax: quantity.high } : {}),
          };
  return {
    from,
    to,
    dateError,
    amount,
    quantity,
    groups: { date: dateQuery, amount: amountQuery, quantity: quantityQuery },
  };
}

export function OrderFilterFields({
  criteria,
  onChange,
  onClear,
}: {
  readonly criteria: ReturnType<typeof readOrderCriteria>;
  readonly onChange: (
    key: FilterKey,
    value: string,
    remove?: FilterKey,
  ) => void;
  readonly onClear: (
    key: FilterKey,
    comparison?: "amount" | "quantity",
  ) => void;
}) {
  const { from, to, dateError, amount, quantity } = criteria;
  function changeAmount(key: FilterKey, raw: string) {
    const next = amountDraft(raw);
    if (next !== null) onChange(key, next);
  }
  function changeQuantity(key: FilterKey, value: string) {
    if (/^\d{0,18}$/.test(value)) onChange(key, value);
  }
  return (
    <>
      <fieldset className="f11-filter-group">
        <legend>Fecha de generación</legend>
        <div className="f11-filter-date-fields">
          <FormField
            id="order-filter-from"
            type="date"
            label="Desde"
            value={from}
            onChange={(event) => onChange(dates[0], event.currentTarget.value)}
          />
          <FormField
            id="order-filter-to"
            type="date"
            label="Hasta"
            value={to}
            onChange={(event) => onChange(dates[1], event.currentTarget.value)}
            {...(dateError ? { errorMessage: dateError } : {})}
          />
        </div>
      </fieldset>
      <div className="f11-filter-group">
        <NumericComparison
          label="Importe original informado"
          name="amount"
          operator={amount.operator}
          operators={amountOperators}
          onOperatorChange={(operator) =>
            onChange(amounts[0], operator, amounts[2])
          }
          value={amount.value}
          onValueChange={(value) => changeAmount(amounts[1], value)}
          placeholder="$ 0,00"
          inputMode="decimal"
          error={amount.error}
          onClear={(bound) =>
            onClear(amounts[bound === "maximum" ? 2 : 1], "amount")
          }
          {...(amount.operator === "between"
            ? {
                range: {
                  value: amount.max,
                  onChange: (value) => changeAmount(amounts[2], value),
                },
              }
            : {})}
        />
      </div>
      <div className="f11-filter-group">
        <NumericComparison
          label="Cantidad original de prendas"
          name="quantity"
          operator={quantity.operator}
          operators={quantityOperators}
          onOperatorChange={(operator) =>
            onChange(quantities[0], operator, quantities[2])
          }
          value={quantity.value}
          onValueChange={(value) => changeQuantity(quantities[1], value)}
          placeholder="0"
          inputMode="numeric"
          error={quantity.error}
          onClear={(bound) =>
            onClear(quantities[bound === "maximum" ? 2 : 1], "quantity")
          }
          {...(quantity.operator === "between"
            ? {
                range: {
                  value: quantity.max,
                  onChange: (value) => changeQuantity(quantities[2], value),
                },
              }
            : {})}
        />
      </div>
    </>
  );
}
