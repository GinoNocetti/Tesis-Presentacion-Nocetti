import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { FilterDateField, FilterDateRange } from "../../shared/ui/FilterDateRange.js";
import { CatalogSearch, useCatalogSearch } from "../f10/CatalogSearch.js";
import { ListPanel, ListPanelButton } from "../../shared/ui/ListPanel.js";
import { useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type {
  AccountMovementQuery,
  AccountMovements,
} from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { ClearFieldButton } from "../../shared/ui/ClearFieldButton.js";
import { FormField } from "../../shared/ui/FormField.js";
import { AccountMovementsSummary } from "./AccountMovementsSummary.js";
import {
  accountsPath,
  decimalFilterInput,
  decimalInput,
  QueryFeedback,
  usePage,
} from "./shared.js";
import type { MovementReference } from "./movement-consultation.js";
import {
  AccountMovementResults,
  movementLabels,
} from "./AccountMovementResults.js";
import {
  useViewFormat,
  ViewFormatSelector,
} from "../../shared/ui/ViewFormatSelector.js";

type SelectOption = readonly [string, string];
const types = Object.entries(movementLabels);

function FilterSelect({
  label,
  name,
  options,
}: {
  readonly label: string;
  readonly name: string;
  readonly options: readonly SelectOption[];
}) {
  return (
    <label className="form-field">
      <strong>{label}</strong>
      <FilterDropdown name={name}>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </FilterDropdown>
    </label>
  );
}

export function AccountMovementsView({
  account,
  accountName,
  canSeeSales,
  canPayout,
  canStatement,
  chooseAccount,
  openReference,
}: {
  readonly account: string | null;
  readonly accountName?: string | undefined;
  readonly canSeeSales: boolean;
  readonly canPayout: boolean;
  readonly canStatement: boolean;
  readonly chooseAccount: () => void;
  readonly openReference: (detail: MovementReference) => void;
}) {
  const { format, selectFormat } = useViewFormat(
    "reinventarse.account-movements.view",
  );
  const [filters, setFilters] = useState<AccountMovementQuery>({});
  const [amountDraft, setAmountDraft] = useState("");
  const [dates, setDates] = useState({ from: "", to: "" });
  const filterForm = useRef<HTMLFormElement>(null);
  const [size, setSize] =
    useState<NonNullable<AccountMovementQuery["pageSize"]>>("25");
  const page = usePage();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [invalidDates, setInvalidDates] = useState(false);
  const [reference, setReference] = useState("");
  const search = useCatalogSearch(reference, (value) => {
    setReference(value);
    page.reset();
  });
  const path = `${accountsPath}${account ? `/${account}` : ""}/movements`;
  const criteria = new URLSearchParams({
    ...filters,
    ...(reference ? { q: reference } : {}),
  });
  const listParams = new URLSearchParams(criteria);
  listParams.set("pageSize", size);
  if (page.cursor) listParams.set("after", page.cursor);
  const list = useQuery({
    queryKey: [
      "supplier-accounts",
      account,
      "movements",
      filters,
      reference,
      size,
      page.cursor,
    ],
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      requestJson<AccountMovements>(`${path}?${listParams}`, { signal }),
  });
  const results = list.isError ? undefined : list.data;
  const hasFilters = Object.keys(filters).length > 0;

  function applyFilters(formElement: HTMLFormElement, clear?: "amount") {
    const form = new FormData(formElement);
    if (clear) form.delete(clear);
    const text = (key: string) => String(form.get(key) ?? "").trim();
    const from = text("from");
    const to = text("to");
    const amountText = decimalFilterInput(text("amount")).replace(/[.,]$/, "");
    const amount = amountText ? decimalInput(amountText) : undefined;
    const inverted = Boolean(from && to && from > to);
    setInvalidDates(inverted);
    if (inverted || amount === null) {
      return;
    }
    const kind = text("kind") as AccountMovementQuery["kind"];
    const correction = text("correction") as AccountMovementQuery["correction"];
    const amountOperator = text(
      "amountOperator",
    ) as AccountMovementQuery["amountOperator"];
    page.reset();
    setFilters({
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(kind ? { kind } : {}),
      ...(correction ? { correction } : {}),
      ...(amount !== undefined && amountOperator
        ? { amount, amountOperator }
        : {}),
    });
  }

  return (
    <section
      className="movements-layout list-workspace"
      aria-labelledby="movements-heading"
    >
      <AccountMovementsSummary path={path} criteria={criteria.toString()} />
      {account ? (
        <div className="movements-intro">
          <div className="movements-heading">
            <h2 id="movements-heading">
              Movimientos de la proveedora seleccionada
            </h2>
            {accountName && (
              <p>
                <strong>Cuenta activa</strong> · {accountName}
              </p>
            )}
          </div>
        </div>
      ) : (
        <h2 id="movements-heading" className="visually-hidden">
          Movimientos de saldos
        </h2>
      )}
      <div className="list-workspace__grid" data-movement-format={format}>
        <div className="list-workspace__toolbar list-toolbar">
          <CatalogSearch
            {...search}
            label="Referencia de movimiento"
            placeholder="Referencia de movimiento"
            maxLength={100}
          />
          <div className="list-toolbar__actions">
            <button
              type="button"
              className="button button--quiet"
              onClick={chooseAccount}
            >
              {account ? "Cambiar cuenta" : "Elegir proveedora"}
            </button>
            <ViewFormatSelector format={format} selectFormat={selectFormat} />
            <ListPanelButton
              id="movement-filters"
              open={filtersOpen}
              onToggle={() => setFiltersOpen(!filtersOpen)}
            >
              Filtros de movimientos
            </ListPanelButton>
          </div>
        </div>
        <ListPanel
          id="movement-filters"
          open={filtersOpen}
          onClose={() => setFiltersOpen(false)}
        >
          <form
            ref={filterForm}
            className="economic-panel"
            onSubmit={(event) => event.preventDefault()}
            onChange={(event) => {
              if (
                event.target instanceof HTMLSelectElement &&
                event.target.name === "pageSize"
              )
                return;
              applyFilters(event.currentTarget);
            }}
            onReset={() => {
              setInvalidDates(false);
              setAmountDraft("");
              setDates({ from: "", to: "" });
              setFilters({});
              page.reset();
            }}
          >
            <FilterSelect
              label="Tipo de movimiento"
              name="kind"
              options={[["", "Todos"], ...types]}
            />
            {(canStatement || canSeeSales || canPayout) && (
              <FilterSelect
                label="Correcciones"
                name="correction"
                options={[
                  ["", "Todas"],
                  ["applied", "Registradas"],
                  ["pending", "Pendientes de revisión"],
                  ["none", "Sin correcciones"],
                ]}
              />
            )}
            <FilterSelect
              label="Comparación de importe"
              name="amountOperator"
              options={[
                ["gt", "Mayor que"],
                ["lt", "Menor que"],
                ["eq", "Igual a"],
              ]}
            />
            <FormField
              id="movement-amount-filter"
              label="Importe de referencia"
              name="amount"
              inputMode="decimal"
              value={amountDraft}
              onChange={(event) =>
                setAmountDraft(decimalFilterInput(event.currentTarget.value))
              }
              placeholder="$ 0,00"
              hint="Se compara el importe sin el signo."
            >
              {amountDraft && (
                <ClearFieldButton
                  controlId="movement-amount-filter"
                  label="Limpiar importe de referencia"
                  onClear={() => {
                    setAmountDraft("");
                    if (filterForm.current) applyFilters(filterForm.current, "amount");
                  }}
                />
              )}
            </FormField>
            <FilterDateRange invalid={invalidDates}>
              {(feedback) => (["from", "to"] as const).map((name) => (
                <FilterDateField
                  key={name}
                  id={`movement-date-${name}`}
                  name={name}
                  label={name === "from" ? "Desde" : "Hasta"}
                  value={dates[name]}
                  onValueChange={(value) => setDates((previous) => ({ ...previous, [name]: value }))}
                  {...feedback}
                />
              ))}
            </FilterDateRange>
            <label className="form-field">
              <strong>Registros por página</strong>
              <FilterDropdown
                name="pageSize"
                value={size}
                onChange={(event) => {
                  setSize(event.currentTarget.value as typeof size);
                  page.reset();
                }}
              >
                <option value="10">Mostrar 10 registros</option>
                <option value="25">Mostrar 25 registros</option>
                <option value="50">Mostrar 50 registros</option>
              </FilterDropdown>
            </label>
            <button
              type="reset"
              className="button button--quiet list-filter-clear"
            >
              Limpiar filtros
            </button>
          </form>
        </ListPanel>
        <div
          className="movements-results list-workspace__results"
          data-view-results
          aria-label="Resultados de movimientos"
        >
          <QueryFeedback query={list} />
          {results &&
            (results.items.length ? (
              <AccountMovementResults
                entries={results.items}
                general={!account}
                {...{
                  format,
                  canSeeSales,
                  canPayout,
                  canStatement,
                  openReference,
                }}
              />
            ) : (
              <p>
                {hasFilters || reference
                  ? "No hay movimientos para esos filtros."
                  : "Todavía no hay movimientos registrados."}
              </p>
            ))}
          {results &&
            page.controls(list.isPlaceholderData ? null : results.next)}
        </div>
      </div>
    </section>
  );
}
