import type { InputHTMLAttributes, ReactNode } from "react";
import { ClearFieldButton } from "./ClearFieldButton.js";

export interface FormFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "id"
> {
  readonly id: string;
  readonly label: ReactNode;
  readonly labelSuffix?: ReactNode;
  readonly hint?: string;
  readonly errorMessage?: string;
  readonly children?: ReactNode;
  readonly onClear?: () => void;
}

export function FormField({
  id,
  label,
  labelSuffix,
  hint,
  errorMessage,
  children,
  onClear,
  ...inputProps
}: FormFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = errorMessage ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <div className="form-field">
      <div className="form-field__label-row">
        <label htmlFor={id}>
          {label}
          {inputProps.required ? <span aria-hidden="true"> *</span> : null}
        </label>
        {labelSuffix}
      </div>
      <input
        id={id}
        aria-invalid={Boolean(errorMessage)}
        aria-describedby={describedBy}
        {...inputProps}
      />
      {onClear && inputProps.type !== "date" && inputProps.value && !inputProps.disabled && !inputProps.readOnly ? (
        <ClearFieldButton
          controlId={id}
          label={typeof label === "string" ? `Limpiar ${label.toLowerCase()}` : "Limpiar campo"}
          onClear={onClear}
        />
      ) : null}
      {hint ? (
        <p className="form-field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {errorMessage ? (
        <p className="form-field__error" id={errorId} role="alert">
          {errorMessage}
        </p>
      ) : null}
      {children}
    </div>
  );
}
