import { useEffect, useEffectEvent, useId, useState } from "react";
import type { CatalogFacets } from "@reinventarse/contracts";
import { physicalColorSample } from "../../shared/ui/physical-colors.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { ClearFieldButton } from "../../shared/ui/ClearFieldButton.js";
import { ShopDialog } from "./ShopDialog.js";
import { priceInput, toPriceCents } from "./filters.js";
import {
  CatalogSearch,
  catalogInputDelay,
  type useCatalogSearch,
} from "./CatalogSearch.js";

const choiceLimit = 8;
const sortChoices = [
  { id: "new", name: "Más recientes" },
  { id: "price-asc", name: "Menor precio" },
  { id: "price-desc", name: "Mayor precio" },
];
function FilterChoices({
  name,
  label,
  options,
  value,
  onChange,
}: {
  readonly name: "sort" | "size" | "color" | "segment";
  readonly label: string;
  readonly options: readonly { readonly id: string; readonly name: string }[];
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const activeIndex = options.findIndex(({ id }) => id === value);
  const active = options[Math.max(0, activeIndex)]?.id;
  const initialLimit =
    activeIndex >= choiceLimit ? choiceLimit - 1 : choiceLimit;
  const visible = expanded
    ? options
    : options.filter(({ id }, index) => index < initialLimit || id === active);

  return (
    <fieldset className="shop-filter-choices">
      <legend className="sr-only">{label}</legend>
      <div
        id={listId}
        className={name === "size" ? "shop-choice-grid" : "shop-choice-list"}
      >
        {visible.map(({ id, name: description }) => {
          const sample =
            name === "color" &&
            physicalColorSample(description);
          return (
            <label className="shop-choice" key={id}>
              <input
                type="radio"
                name={name}
                value={id}
                checked={id === active}
                onChange={() => onChange(id)}
              />
              <span>
                {name === "size" && id === active && (
                  <span className="shop-choice-tick" aria-hidden="true">
                    ✓
                  </span>
                )}
                {description}
              </span>
              {name === "color" && (
                <span
                  className="shop-color-sample"
                  data-undefined={!sample || undefined}
                  style={sample ? { backgroundColor: sample } : undefined}
                  title={sample ? undefined : "Sin muestra cromática definida"}
                  aria-hidden={sample ? true : undefined}
                >
                  {!sample && (
                    <span className="sr-only">
                      {" "}
                      (sin muestra cromática definida)
                    </span>
                  )}
                </span>
              )}
            </label>
          );
        })}
      </div>
      {options.length > choiceLimit && (
        <button
          className="shop-text-button shop-more-choices"
          type="button"
          aria-controls={listId}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Mostrar menos" : "Mostrar más"}
        </button>
      )}
    </fieldset>
  );
}

function PriceInput({
  label,
  value,
  onChange,
  errorId,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly errorId: string | undefined;
}) {
  const inputId = useId();
  return (
    <div>
      <label htmlFor={inputId}>{label}</label>
      <span className="shop-price-input">
        <span aria-hidden="true">$</span>
        <input
          id={inputId}
          type="text"
          value={value}
          inputMode="decimal"
          maxLength={11}
          aria-invalid={errorId ? true : undefined}
          aria-describedby={errorId}
          onChange={(event) => {
            const raw = event.target.value;
            if (/^\d{0,8}(?:[,.]\d{0,2})?$/u.test(raw)) onChange(raw);
          }}
        />
        {value && (
          <ClearFieldButton
            controlId={inputId}
            label={`Limpiar precio ${label.toLowerCase()}`}
            onClear={() => onChange("")}
            desktopOnly
          />
        )}
      </span>
    </div>
  );
}

function usePriceFilters({
  min,
  max,
  onChange,
}: {
  readonly min: string;
  readonly max: string;
  readonly onChange: (changes: Record<string, string | null>) => void;
}) {
  const [draft, setDraft] = useState({
    min,
    max,
    from: priceInput(min),
    to: priceInput(max),
  });
  if (draft.min !== min || draft.max !== max) {
    setDraft({
      min,
      max,
      from: toPriceCents(draft.from) === min ? draft.from : priceInput(min),
      to: toPriceCents(draft.to) === max ? draft.to : priceInput(max),
    });
  }
  const errorId = useId();
  const nextMin = draft.from ? toPriceCents(draft.from) : "";
  const nextMax = draft.to ? toPriceCents(draft.to) : "";
  let error = "";
  if (nextMin === null || nextMax === null)
    error = "Ingresá un importe válido en pesos con hasta dos decimales.";
  else if (nextMin && nextMax && Number(nextMin) > Number(nextMax))
    error = "El precio máximo debe ser igual o mayor al mínimo.";

  const commit = useEffectEvent(onChange);
  useEffect(() => {
    if (error || (nextMin === min && nextMax === max)) return;
    const timer = window.setTimeout(
      () => commit({ min: nextMin, max: nextMax }),
      catalogInputDelay,
    );
    return () => window.clearTimeout(timer);
  }, [error, max, min, nextMax, nextMin]);

  return {
    error,
    errorId,
    from: draft.from,
    to: draft.to,
    setFrom: (from: string) => setDraft({ ...draft, from }),
    setTo: (to: string) => setDraft({ ...draft, to }),
    reset: () => setDraft({ min, max, from: "", to: "" }),
  };
}

function FilterFields({
  search,
  facets,
  catalogSearch,
  prices,
  onChange,
}: {
  readonly search: URLSearchParams;
  readonly facets: CatalogFacets | undefined;
  readonly catalogSearch: ReturnType<typeof useCatalogSearch>;
  readonly prices: ReturnType<typeof usePriceFilters>;
  readonly onChange: (changes: Record<string, string | null>) => void;
}) {
  const [initial] = useState(search);
  return (
    <div className="shop-drawer-scroll">
      <CatalogSearch
        {...catalogSearch}
        label="Buscar prendas"
        placeholder="Nombre, marca o código"
      />
      <details
        open
        className="shop-filter-group disclosure-motion shop-disclosure"
      >
        <summary>
          <AdministrativeIconView name="arrow-down" />
          Ordenar por
        </summary>
        <FilterChoices
          name="sort"
          label="Ordenar por"
          options={sortChoices}
          value={search.get("sort") ?? "new"}
          onChange={(sort) => onChange({ sort: sort === "new" ? null : sort })}
        />
      </details>
      {facets &&
        (["color", "size", "segment"] as const).map((key) => {
          const title = { color: "Color", size: "Talle", segment: "Segmento" }[
            key
          ];
          const icon = (
            { color: "tag", size: "layers", segment: "people" } as const
          )[key];
          const entries =
            key === "segment"
              ? facets.segments
              : (key === "color" ? facets.colors : facets.sizes).map(
                  (name) => ({ id: name, name }),
                );
          return (
            <details
              className="shop-filter-group disclosure-motion shop-disclosure"
              key={key}
              open={initial.has(key)}
            >
              <summary>
                <AdministrativeIconView name={icon} />
                {title}
              </summary>
              <FilterChoices
                name={key}
                label={title}
                options={[{ id: "", name: "Todos" }, ...entries]}
                value={search.get(key) ?? ""}
                onChange={(value) => onChange({ [key]: value })}
              />
            </details>
          );
        })}
      <details
        className="shop-filter-group disclosure-motion shop-disclosure"
        open={initial.has("min") || initial.has("max")}
      >
        <summary>
          <AdministrativeIconView name="tag" />
          Rango de precios
        </summary>
        <div>
          <div className="shop-range">
            <PriceInput
              label="Desde (ARS)"
              value={prices.from}
              onChange={prices.setFrom}
              errorId={prices.error ? prices.errorId : undefined}
            />
            <PriceInput
              label="Hasta (ARS)"
              value={prices.to}
              onChange={prices.setTo}
              errorId={prices.error ? prices.errorId : undefined}
            />
          </div>
          {prices.error && (
            <p id={prices.errorId} className="shop-error" role="alert">
              {prices.error}
            </p>
          )}
        </div>
      </details>
      <details
        className="shop-filter-group disclosure-motion shop-disclosure"
        open={initial.has("offers")}
      >
        <summary>
          <AdministrativeIconView name="campaigns" />
          Promociones
        </summary>
        <label className="shop-check">
          <input
            name="offers"
            type="checkbox"
            checked={search.has("offers")}
            onChange={(event) =>
              onChange({ offers: event.currentTarget.checked ? "yes" : null })
            }
          />
          Solo promociones
        </label>
      </details>
    </div>
  );
}
export function FilterDrawer({
  open,
  search,
  facets,
  results,
  onClose,
  catalogSearch,
  onChange,
}: {
  readonly open: boolean;
  readonly search: URLSearchParams;
  readonly facets: CatalogFacets | undefined;
  readonly results: string | undefined;
  readonly onClose: () => void;
  readonly catalogSearch: ReturnType<typeof useCatalogSearch>;
  readonly onChange: (changes: Record<string, string | null>) => void;
}) {
  const id = useId();
  const prices = usePriceFilters({
    min: search.get("min") ?? "",
    max: search.get("max") ?? "",
    onChange,
  });
  function clearFilters() {
    catalogSearch.onChange("");
    prices.reset();
    onChange({
      q: null,
      color: null,
      size: null,
      segment: null,
      min: null,
      max: null,
      sort: null,
      offers: null,
    });
  }
  return (
    <ShopDialog open={open} onClose={onClose} titleId={id} variant="drawer">
      <div className="shop-drawer-header">
        <div>
          <h2 id={id}>Filtrar y ordenar</h2>
          <p role="status">
            {results ?? "Buscando prendas…"}
            {results && " con los filtros aplicados"}
          </p>
        </div>
        <button
          className="shop-icon-button shop-close-button"
          data-initial-focus
          type="button"
          aria-label="Cerrar filtros"
          onClick={onClose}
        >
          <AdministrativeIconView name="close" />
        </button>
        <button
          className="shop-clear-filters shop-clear-filters--mobile"
          type="button"
          onClick={clearFilters}
        >
          <AdministrativeIconView name="restore" /> Limpiar todos los filtros
        </button>
      </div>
      <div className="shop-drawer-form">
        <FilterFields
          search={search}
          facets={facets}
          catalogSearch={catalogSearch}
          prices={prices}
          onChange={onChange}
        />
        <div className="shop-drawer-actions">
          <button type="button" className="shop-button" onClick={onClose}>
            Ver resultados
          </button>
          <button
            className="shop-clear-filters shop-clear-filters--desktop"
            type="button"
            onClick={clearFilters}
          >
            <AdministrativeIconView name="restore" /> Limpiar todos los filtros
          </button>
        </div>
      </div>
    </ShopDialog>
  );
}
