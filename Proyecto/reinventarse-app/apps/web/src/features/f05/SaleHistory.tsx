import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { FilterDateField, FilterDateRange } from "../../shared/ui/FilterDateRange.js";
import { CatalogSearch, useCatalogSearch } from "../f10/CatalogSearch.js";
import { ListPanel, ListPanelButton } from "../../shared/ui/ListPanel.js";
import { useEffect, useEffectEvent, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import type { SaleHistoryQuery, SaleList } from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import {
  amountComparisons,
  NumericComparison,
} from "../../shared/ui/NumericComparison.js";
import { SaleEvents, eventLabels } from "./SaleDetails.js";
import { SaleHistorySummary } from "./SaleHistorySummary.js";
import {
  QueryFeedback,
  ars,
  decimalFilterInput,
  decimalInput,
  localDate,
  methodLabel,
  salesPath,
  usePage,
} from "./shared.js";
import "./statement.css";

export function SaleHistory({
  active,
  openSale,
}: {
  readonly active: boolean;
  readonly openSale: (id: string) => void;
}) {
  const [filters, setFilters] = useState<SaleHistoryQuery>({
    pageSize: "25",
    amountOperator: "gt",
  });
  const page = usePage();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [reference, setReference] = useState("");
  const search = useCatalogSearch(reference, (value) => {
    setReference(value);
    page.reset();
  });
  const [period, setPeriod] = useState<{ from?: string; to?: string }>({});
  const invalidDates = Boolean(
    filters.from && filters.to && filters.from > filters.to,
  );
  const resetPage = useEffectEvent(page.reset);
  useEffect(() => {
    if (
      invalidDates ||
      ((filters.from || undefined) === period.from &&
        (filters.to || undefined) === period.to)
    )
      return;
    const timer = window.setTimeout(() => {
      resetPage();
      setPeriod({
        ...(filters.from ? { from: filters.from } : {}),
        ...(filters.to ? { to: filters.to } : {}),
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [filters.from, filters.to, invalidDates, period]);

  const amount = decimalInput(filters.amount?.replace(/[.,]$/, "") ?? "");
  const params = new URLSearchParams(
    Object.entries({
      ...filters,
      ...period,
      from: period.from,
      to: period.to,
      q: reference,
      amount,
      amountOperator: amount !== null ? filters.amountOperator : undefined,
    }).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
  const serialized = params.toString();
  const summaryParams = new URLSearchParams(params);
  summaryParams.delete("pageSize");
  if (page.cursor) params.set("after", page.cursor);
  const list = useQuery({
    queryKey: ["sales", "list", serialized, page.cursor],
    enabled: active,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      requestJson<SaleList>(`${salesPath}?${params}`, { signal }),
  });
  const data = list.isError ? undefined : list.data;

  function update<Key extends keyof SaleHistoryQuery>(
    key: Key,
    value: SaleHistoryQuery[Key],
  ) {
    setFilters((previous) => ({ ...previous, [key]: value }));
    if (key !== "from" && key !== "to") page.reset();
  }

  return (
    <section
      className="sales-history-section list-workspace"
      aria-label="Consulta del historial"
    >
      <SaleHistorySummary filters={summaryParams.toString()} active={active} />
      <div className="list-workspace__grid">
        <div className="list-workspace__toolbar list-toolbar">
          <CatalogSearch
            {...search}
            label="Buscar ventas"
            placeholder="Referencia, prenda o proveedora"
            maxLength={100}
          />
          <div className="list-toolbar__actions">
            <ListPanelButton
              id="sale-filters"
              open={filtersOpen}
              onToggle={() => setFiltersOpen(!filtersOpen)}
            >
              Filtros de ventas
            </ListPanelButton>
          </div>
        </div>
        <ListPanel
          id="sale-filters"
          open={filtersOpen}
          onClose={() => setFiltersOpen(false)}
        >
          <form
            className="economic-panel"
            onSubmit={(event) => event.preventDefault()}
          >
            <label className="form-field">
              <span>Medio de cobro</span>
              <FilterDropdown
                value={filters.method ?? ""}
                onChange={(event) =>
                  update(
                    "method",
                    event.currentTarget.value as SaleHistoryQuery["method"],
                  )
                }
              >
                <option value="">Todos</option>
                <option value="cash">Efectivo</option>
                <option value="transfer">Transferencia</option>
                <option value="balance">Solo financiación con saldo</option>
              </FilterDropdown>
            </label>
            <label className="form-field">
              <span>Estado de las prendas</span>
              <FilterDropdown
                value={filters.status ?? ""}
                onChange={(event) =>
                  update(
                    "status",
                    event.currentTarget.value as SaleHistoryQuery["status"],
                  )
                }
              >
                <option value="">Todos</option>
                <option value="active">Con prendas vigentes</option>
                <option value="inactive">Sin prendas vigentes</option>
              </FilterDropdown>
            </label>
            <label className="form-field">
              <span>Tipo de corrección</span>
              <FilterDropdown
                value={filters.event ?? ""}
                onChange={(event) =>
                  update(
                    "event",
                    event.currentTarget.value as SaleHistoryQuery["event"],
                  )
                }
              >
                <option value="">Todos</option>
                {Object.entries(eventLabels).map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </FilterDropdown>
            </label>
            <NumericComparison
              label="Importe vigente"
              comparisonLabel="Comparación del importe vigente"
              name="amount"
              operator={filters.amountOperator ?? "gt"}
              operators={amountComparisons}
              onOperatorChange={(operator) =>
                update("amountOperator", operator)
              }
              value={filters.amount ?? ""}
              onValueChange={(value) =>
                update("amount", decimalFilterInput(value))
              }
              inputMode="decimal"
              placeholder="$ 0,00"
              onClear={() => update("amount", "")}
              clearOnDesktopOnly
            />
            <FilterDateRange invalid={invalidDates}>
              {(feedback) => (
                <>
                  <FilterDateField
                    id="sale-from"
                    {...feedback}
                    label="Desde"
                    value={filters.from ?? ""}
                    onValueChange={(value) => update("from", value)}
                  />
                  <FilterDateField
                    id="sale-to"
                    {...feedback}
                    label="Hasta"
                    value={filters.to ?? ""}
                    onValueChange={(value) => update("to", value)}
                  />
                </>
              )}
            </FilterDateRange>
            <label className="form-field">
              <span>Registros por página</span>
              <FilterDropdown
                value={filters.pageSize}
                onChange={(event) =>
                  update("pageSize", event.currentTarget.value)
                }
              >
                <option value="10">10</option>
                <option value="25">25</option>
                <option value="50">50</option>
              </FilterDropdown>
            </label>
            <button
              type="button"
              className="button button--quiet list-filter-clear"
              onClick={() => {
                setFilters({
                  pageSize: filters.pageSize ?? "25",
                  amountOperator: "gt",
                });
                setPeriod({});
                page.reset();
              }}
            >
              Limpiar filtros
            </button>
          </form>
        </ListPanel>
        <div
          className="sales-history-results list-workspace__results"
          aria-busy={list.isFetching}
        >
          <QueryFeedback query={list} />
          {data &&
            (data.items.length ? (
              <>
                <table
                  className="sales-history-table"
                  aria-label="Ventas"
                  role="table"
                >
                  <thead role="rowgroup">
                    <tr role="row">
                      {[
                        "Venta",
                        "Fecha",
                        "Importe vigente",
                        "Medio de cobro",
                        "Estado",
                      ].map((title) => (
                        <th key={title} scope="col" role="columnheader">
                          <span>{title}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {data.items.map((sale) => (
                      <tr key={sale.id} role="row">
                        <td role="cell">
                          <div className="sales-history-cell">
                            <Link
                              to={`?vista=historial&detalle=venta&referencia=${sale.id}`}
                              aria-label={`Ver venta ${sale.id.slice(0, 8)}`}
                              onClick={(event) => {
                                if (
                                  event.metaKey ||
                                  event.ctrlKey ||
                                  event.altKey ||
                                  event.shiftKey ||
                                  event.button !== 0
                                )
                                  return;
                                event.preventDefault();
                                openSale(sale.id);
                              }}
                            >
                              {sale.id.slice(0, 8)}
                            </Link>
                          </div>
                        </td>
                        <td role="cell">
                          <time
                            className="sales-history-cell"
                            dateTime={sale.registeredAt}
                          >
                            {localDate(sale.registeredAt)}
                          </time>
                        </td>
                        <td role="cell" className="sales-history-amount">
                          <span className="sales-history-cell">
                            {ars(sale.total)}
                          </span>
                        </td>
                        <td role="cell">
                          <span className="sales-history-cell">
                            {methodLabel(sale.method)}
                          </span>
                        </td>
                        <td role="cell" className="sales-history-state">
                          {Boolean(sale.events?.length) && (
                            <div className="sales-history-cell">
                              <SaleEvents events={sale.events} />
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {page.controls(list.isPlaceholderData ? null : data.next, true)}
              </>
            ) : (
              <p className="sales-history-empty">
                No hay ventas para esta consulta.
              </p>
            ))}
        </div>
      </div>
    </section>
  );
}
