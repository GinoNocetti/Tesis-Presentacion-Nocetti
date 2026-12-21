import { useId, useState, type ReactNode } from "react";
import { FormField, type FormFieldProps } from "./FormField.js";

export function FilterDateField({
  id,
  label,
  value,
  onValueChange,
  ...feedback
}: Omit<FormFieldProps, "type" | "label" | "value" | "onChange" | "children" | "onClear"> & {
  readonly label: string;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
}) {
  return (
    <FormField
      id={id}
      label={label}
      type="date"
      value={value}
      onChange={(event) => onValueChange(event.currentTarget.value)}
      {...feedback}
    />
  );
}

export function FilterDateRange({
  invalid,
  children,
}: {
  readonly invalid: boolean;
  readonly children: (feedback: {
    "aria-invalid"?: true | undefined;
    "aria-describedby"?: string | undefined;
  }) => ReactNode;
}) {
  const message = useId();
  const [review, setReview] = useState(false);
  const showIssue = review && invalid;
  return (
    <div
      className="list-filter-range"
      onChange={() => setReview(false)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setReview(true);
      }}
    >
      {children({
        "aria-invalid": showIssue || undefined,
        "aria-describedby": showIssue ? message : undefined,
      })}
      {showIssue && (
        <p
          className="form-field__error list-filter-range__error"
          id={message}
          role="alert"
        >
          La fecha Desde debe ser anterior o igual a Hasta.
        </p>
      )}
    </div>
  );
}
