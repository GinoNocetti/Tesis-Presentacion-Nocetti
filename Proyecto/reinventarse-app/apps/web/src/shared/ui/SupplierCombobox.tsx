import {
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { FormField } from "./FormField.js";
import { AdministrativeIconView, InfoTooltip } from "./AdministrativeUi.js";

type SupplierOption<Item> =
  | { readonly kind: "all"; readonly id: string; readonly label: string }
  | {
      readonly kind: "supplier";
      readonly id: string;
      readonly supplier: Item;
      readonly label: string;
    };

export interface SupplierComboboxProps<Item extends { readonly id: string }> {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly tooltip?: string;
  readonly placeholder: string;
  readonly maxLength?: number;
  readonly query: string;
  readonly selectedSupplier: Item | null;
  readonly data?:
    { readonly items: readonly Item[]; readonly total?: number } | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly errorMessage?: string | undefined;
  readonly allowAll?: boolean;
  readonly allLabel?: string;
  readonly showSelectionSummary?: boolean;
  readonly disabled?: boolean;
  readonly clearable?: boolean;
  readonly required?: boolean;
  readonly getOptionLabel: (supplier: Item) => string;
  readonly onQueryChange: (query: string) => void;
  readonly onSelect: (supplier: Item | null) => void;
  readonly pagination?: ReactNode;
  readonly onRetry: () => void;
}

export function SupplierCombobox<Item extends { readonly id: string }>({
  id,
  label,
  hint,
  tooltip,
  placeholder,
  maxLength,
  query,
  selectedSupplier,
  data,
  isLoading,
  isError,
  errorMessage,
  allowAll = false,
  allLabel = "Todas las proveedoras",
  showSelectionSummary = true,
  disabled = false,
  clearable = false,
  required = false,
  getOptionLabel,
  onQueryChange,
  onSelect,
  pagination,
  onRetry,
}: SupplierComboboxProps<Item>) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const listboxId = id + "-options";
  const hintId = id + "-hint";
  const stateId = id + "-state";
  const allOption: SupplierOption<Item>[] = allowAll
    ? [{ kind: "all", id: id + "-all", label: allLabel }]
    : [];
  const supplierOptions: SupplierOption<Item>[] =
    !isLoading && !isError
      ? (data?.items ?? []).map((supplier) => ({
          kind: "supplier",
          id: id + "-supplier-" + supplier.id,
          supplier,
          label: getOptionLabel(supplier),
        }))
      : [];
  const options = query.trim()
    ? [...supplierOptions, ...allOption]
    : [...allOption, ...supplierOptions];
  const selectedIndex = selectedSupplier
    ? options.findIndex(
        (option) =>
          option.kind === "supplier" &&
          option.supplier.id === selectedSupplier.id,
      )
    : options.findIndex((option) => option.kind === "all");
  const activeOption = options[activeIndex];

  const choose = (option: SupplierOption<Item>) => {
    onQueryChange("");
    onSelect(option.kind === "supplier" ? option.supplier : null);
    setActiveIndex(-1);
    setIsOpen(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex((index) =>
        options.length ? (index + 1 + options.length) % options.length : -1,
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex((index) =>
        options.length ? (index <= 0 ? options.length : index) - 1 : -1,
      );
    } else if (event.key === "Enter" && isOpen && activeOption) {
      event.preventDefault();
      choose(activeOption);
    } else if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(false);
      setActiveIndex(-1);
    }
  };

  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsOpen(false);
      setActiveIndex(-1);
    }
  };

  const status = isLoading
    ? "Buscando proveedoras…"
    : isError
      ? "No se pudo actualizar la lista de proveedoras."
      : query.trim()
        ? options.some((option) => option.kind === "supplier")
          ? data?.total === undefined
            ? "Hay proveedoras que coinciden."
            : data.total + " proveedoras coinciden."
          : "No hay proveedoras que coincidan."
        : "";
  const selectionSummary = showSelectionSummary
    ? selectedSupplier
      ? `Seleccionada: ${getOptionLabel(selectedSupplier)}.`
      : allowAll
        ? `Filtro actual: ${allLabel}.`
        : ""
    : "";
  const stateMessage = selectionSummary || status;

  return (
    <div className={`f03-supplier-lookup${clearable ? " f03-supplier-lookup--clearable" : ""}`} onBlur={handleBlur}>
      <FormField
        id={id}
        label={label}
        labelSuffix={
          tooltip ? (
            <InfoTooltip label={`Ayuda: ${label}`}>{tooltip}</InfoTooltip>
          ) : undefined
        }
        type="search"
        maxLength={maxLength}
        value={
          query || (selectedSupplier ? getOptionLabel(selectedSupplier) : "")
        }
        placeholder={placeholder}
        disabled={disabled}
        required={required}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-activedescendant={
          isOpen && activeOption ? activeOption.id : undefined
        }
        aria-describedby={[hint ? hintId : null, stateMessage ? stateId : null]
          .filter(Boolean)
          .join(" ")}
        onFocus={(event) => {
          setIsOpen(true);
          if (selectedSupplier && !query) event.currentTarget.select();
        }}
        onClick={() => setIsOpen(true)}
        onChange={(event) => {
          onQueryChange(event.currentTarget.value);
          setActiveIndex(-1);
          setIsOpen(true);
        }}
        onKeyDown={handleKeyDown}
      >
        {clearable && (query || selectedSupplier) && (
          <button
            type="button"
            className="f03-supplier-lookup__clear"
            aria-label={selectedSupplier ? "Limpiar proveedora seleccionada" : "Limpiar búsqueda de proveedoras"}
            disabled={disabled}
            onClick={() => {
              onQueryChange("");
              onSelect(null);
              setActiveIndex(-1);
              document.getElementById(id)?.focus();
            }}
          >
            <AdministrativeIconView name="close" />
          </button>
        )}
        {isOpen ? (
          <div className="f03-supplier-lookup__popup">
            <ul
              id={listboxId}
              className="f03-supplier-lookup__options"
              role="listbox"
              aria-label={label + " opciones"}
            >
              {options.map((option, index) => (
                <li
                  id={option.id}
                  key={option.id}
                  role="option"
                  aria-selected={index === selectedIndex}
                  className={
                    index === activeIndex
                      ? "f03-supplier-lookup__option f03-supplier-lookup__option--active"
                      : "f03-supplier-lookup__option"
                  }
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(option)}
                >
                  {option.label}
                </li>
              ))}
            </ul>
            {!isLoading && !isError && options.length === (allowAll ? 1 : 0) ? (
              <p className="f03-supplier-lookup__empty" role="status">
                {query.trim()
                  ? "No hay proveedoras que coincidan."
                  : "No hay proveedoras disponibles."}
              </p>
            ) : null}
            {isLoading ? (
              <p className="f03-supplier-lookup__empty" role="status">
                Buscando proveedoras…
              </p>
            ) : null}
            {isError ? (
              <div className="f03-supplier-lookup__error" role="alert">
                <span>
                  {errorMessage ??
                    "No se pudo actualizar la lista de proveedoras."}
                </span>
                <button
                  className="button button--quiet button--small"
                  type="button"
                  onClick={onRetry}
                >
                  Reintentar
                </button>
              </div>
            ) : null}
            {!isLoading && !isError && pagination ? (
              <div onClickCapture={() => document.getElementById(id)?.focus()}>
                {pagination}
              </div>
            ) : null}
          </div>
        ) : null}
      </FormField>
      {hint ? (
        <p className="form-field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {stateMessage ? (
        <p className="f03-supplier-lookup__state" id={stateId} role="status">
          {stateMessage}
        </p>
      ) : null}
    </div>
  );
}
