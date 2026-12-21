import { useId } from "react";
import { ClearFieldButton } from "./ClearFieldButton.js";
import { FilterDropdown } from "./FilterDropdown.js";

export const amountComparisons = [
  ["gt", "Mayor que"],
  ["lt", "Menor que"],
  ["eq", "Igual a"],
] as const;

export function NumericComparison<Operator extends string>({
  label,
  name,
  operator,
  operators,
  onOperatorChange,
  value,
  onValueChange,
  inputMode,
  placeholder,
  range,
  error,
  onClear,
  clearOnDesktopOnly = false,
  comparisonLabel = `Comparación de ${label.toLowerCase()}`,
}: {
  readonly label: string;
  readonly name: string;
  readonly operator: Operator;
  readonly operators: readonly (readonly [Operator, string])[];
  readonly onOperatorChange: (operator: Operator) => void;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly inputMode: "decimal" | "numeric";
  readonly placeholder?: string;
  readonly comparisonLabel?: string;
  readonly error?: string | undefined;
  readonly onClear?: (bound: "value" | "maximum") => void;
  readonly clearOnDesktopOnly?: boolean;
  readonly range?: {
    readonly value: string;
    readonly onChange: (value: string) => void;
  };
}) {
  const errorId = useId();
  function amountField(bound: "value" | "maximum") {
    const maximum = bound === "maximum";
    const caption = range ? (maximum ? "Hasta" : "Desde") : "";
    const fieldLabel = caption ? `${label} ${caption.toLowerCase()}` : label;
    const id = `${errorId}-${bound}`;
    const amount = maximum ? range?.value ?? "" : value;
    const input = (
      <input
        id={id}
        type="text"
        name={maximum ? `${name}Max` : name}
        aria-label={fieldLabel}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        inputMode={inputMode}
        value={amount}
        placeholder={placeholder}
        onChange={(event) =>
          (maximum ? range?.onChange : onValueChange)?.(event.currentTarget.value)
        }
      />
    );
    if (!onClear) return caption ? <label>{caption}{input}</label> : input;
    return (
      <div className="form-field numeric-comparison__value" data-unlabeled={!caption || undefined}>
        {caption && <label htmlFor={id}>{caption}</label>}
        {input}
        {amount && (
          <ClearFieldButton
            controlId={id}
            label={`Limpiar ${fieldLabel.toLowerCase()}`}
            onClear={() => onClear(bound)}
            desktopOnly={clearOnDesktopOnly}
          />
        )}
      </div>
    );
  }
  return (
    <fieldset className="statement-filter-pair" data-range={Boolean(range) || undefined}>
      <legend>{label}</legend>
      <FilterDropdown
        aria-label={comparisonLabel}
        value={operator}
        onChange={(event) =>
          onOperatorChange(event.currentTarget.value as Operator)
        }
      >
        {operators.map(([value, text]) => (
          <option value={value} key={value}>
            {text}
          </option>
        ))}
      </FilterDropdown>
      {amountField("value")}
      {range && amountField("maximum")}
      {error && (
        <p id={errorId} className="form-field__error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
