import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { FilterDateField, FilterDateRange } from "../../shared/ui/FilterDateRange.js";
import { FormField } from "../../shared/ui/FormField.js";
import { ClearFieldButton } from "../../shared/ui/ClearFieldButton.js";
import { CatalogSearch, useCatalogSearch } from "../f10/CatalogSearch.js";
import { ListPanel, ListPanelButton } from "../../shared/ui/ListPanel.js";
import {
  ViewFormatSelector,
  useViewFormat,
} from "../../shared/ui/ViewFormatSelector.js";
import { useEffect, useState } from "react";
import type { CashPosition, DirectCash } from "@reinventarse/contracts";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useLocation, useSearchParams } from "react-router";
import { requestJson } from "../../shared/api-client.js";
import { useFeedback } from "../../shared/ui/Feedback.js";
import { MovementConsultation } from "../f05/MovementConsultation.js";
import { useMovementConsultation } from "../f05/movement-consultation.js";
import {
  decimalFilterInput,
  decimalInput,
  localDate,
  methodLabel,
  usePage,
} from "../f05/shared.js";
import { CashOperationsPanel } from "./CashOperationsPanel.js";
import { CashSummary } from "./CashSummary.js";
import { CashMovementBadges } from "./CashMovementDetail.js";
import { CashMovementSummary } from "./CashMovementSummary.js";
import { CashMovementGrid } from "./CashMovementGrid.js";
import {
  cashAmount,
  cashKinds,
  cashMovementLabel,
  cashPath,
} from "./cash-presentation.js";
import "./cash.css";

const emptyFilters = {
  kind: "",
  method: "",
  from: "",
  to: "",
  minimumAmount: "",
  q: "",
  pageSize: "",
};

export function CashPage({
  canSeeSales,
  canRead,
  canPayout,
  canCorrect = false,
  canInventory = false,
  canStatement = false,
  canAdjust = false,
  kinds,
  csrf,
  actorId,
}: {
  readonly canSeeSales: boolean;
  readonly canRead: boolean;
  readonly canPayout: boolean;
  readonly canCorrect?: boolean;
  readonly canInventory?: boolean;
  readonly canStatement?: boolean;
  readonly canAdjust?: boolean;
  readonly kinds: readonly DirectCash["kind"][];
  readonly csrf: string;
  readonly actorId: string;
}) {
  const consultation = useMovementConsultation();
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const movements = params.get("vista") === "movimientos";
  const [visitedMovements, setVisitedMovements] = useState(
    movements || consultation.visible,
  );
  const showingPosition = canRead && !movements && !consultation.visible;
  function selectView(showMovements: boolean) {
    if (showMovements) setVisitedMovements(true);
    const next = new URLSearchParams(params);
    if (showMovements) next.set("vista", "movimientos");
    else next.delete("vista");
    setParams(next, { replace: true, preventScrollReset: true, state });
  }
  const position = useQuery({
    queryKey: ["cash", "position"],
    enabled: canRead,
    queryFn: ({ signal }) => requestJson<CashPosition>(cashPath, { signal }),
  });
  const register =
    kinds.length > 0 && position.data?.operationsAvailable !== false ? (
      <CashOperationsPanel actorId={actorId} csrf={csrf} kinds={kinds} />
    ) : null;

  return (
    <>
      {canRead && (
        <div
          className="f03-reception-tabs cash-tabs"
          role="group"
          aria-label="Vistas de Caja"
        >
          <button
            className="f03-reception-tabs__button"
            type="button"
            aria-pressed={showingPosition}
            onClick={() => selectView(false)}
          >
            Caja
          </button>
          <button
            className="f03-reception-tabs__button"
            type="button"
            aria-pressed={!showingPosition}
            onClick={() => selectView(true)}
          >
            Movimientos
          </button>
        </div>
      )}
      {canRead && (
        <div hidden={!showingPosition}>
          <CashSummary key={actorId} actorId={actorId} position={position} />
        </div>
      )}
      {canRead && (visitedMovements || !showingPosition) && (
        <div hidden={showingPosition}>
          <CashMovementHistory
            position={position}
            register={register}
            active={!showingPosition}
            openMovement={(id) => {
              setVisitedMovements(true);
              consultation.open({ kind: "caja", id });
            }}
          />
        </div>
      )}
      {!canRead && register}
      <MovementConsultation
        {...consultation}
        withinStatement={false}
        inlineWithdrawal={false}
        cashAccess={{ canRead, isSocia: canCorrect }}
        {...{
          csrf,
          canSeeSales,
          canInventory,
          canPayout,
          canStatement,
          canAdjust,
        }}
      />
    </>
  );
}

function CashMovementHistory({
  position,
  register,
  active,
  openMovement,
}: {
  readonly position: UseQueryResult<CashPosition>;
  readonly register: React.ReactNode;
  readonly active: boolean;
  readonly openMovement: (id: string) => void;
}) {
  const page = usePage();
  const { notify } = useFeedback();
  const [draft, setDraft] = useState(emptyFilters);
  const [filters, setFilters] = useState(emptyFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { format, selectFormat } = useViewFormat(
    "reinventarse.cash-movements.view",
  );
  const search = useCatalogSearch(filters.q, (q) => {
    page.reset();
    setFilters((previous) => ({ ...previous, q }));
  });

  const invalidAmount =
    draft.minimumAmount.trim() !== "" &&
    decimalInput(draft.minimumAmount.replace(/[.,]$/, "")) === null;
  const params = new URLSearchParams(
    Object.entries(filters).filter(([, value]) => value),
  );
  const summaryParams = new URLSearchParams(params);
  summaryParams.delete("pageSize");
  if (page.cursor) params.set("after", page.cursor);
  const query = useQuery<CashPosition>({
    queryKey: ["cash", "movements", params.toString()],
    enabled: params.size > 0,
    placeholderData: (previous) => previous ?? position.data,
    retry: false,
    queryFn: ({ signal }) =>
      requestJson<CashPosition>(`${cashPath}?${params}`, { signal }),
  });
  const data = params.size ? query.data : position.data;
  const pending = params.size ? query.isFetching : position.isFetching;
  const movementError = params.size ? query.error : position.error;

  function updateFilter(key: keyof typeof emptyFilters, value: string) {
    const next = { ...draft, [key]: value };
    setDraft(next);
    const amount = decimalInput(next.minimumAmount.replace(/[.,]$/, ""));
    if (next.from && next.to && next.from > next.to) {
      return;
    }
    if (next.minimumAmount.trim() && amount === null) return;
    page.reset();
    setFilters((previous) => ({
      ...next,
      q: previous.q,
      minimumAmount: amount ?? "",
    }));
  }

  useEffect(() => {
    if (movementError)
      notify({
        kind: "error",
        title: "No se pudieron consultar los movimientos",
        message: movementError.message,
        dedupeKey: "cash-movement-query",
      });
  }, [notify, movementError]);

  return (
    <section
      className="cash-movements list-workspace"
      aria-labelledby="cash-flows-heading"
    >
      <h2 id="cash-flows-heading" className="visually-hidden">
        Movimientos de dinero
      </h2>
      <CashMovementSummary filters={summaryParams.toString()} active={active} />
      <div className="list-workspace__grid" data-cash-format={format}>
        <div className="list-workspace__toolbar list-toolbar cash-movement-toolbar">
          {position.data?.operationsAvailable !== false && (
            <CatalogSearch
              {...search}
              label="Referencia de la operación"
              placeholder="Buscar por referencia de operación"
              maxLength={36}
            />
          )}
          <div className="list-toolbar__actions cash-movement-toolbar__actions">
            {position.data?.operationsAvailable !== false && (
              <ViewFormatSelector {...{ format, selectFormat }} />
            )}
            {register}
            {position.data?.operationsAvailable !== false && (
              <ListPanelButton
                id="cash-filters"
                open={filtersOpen}
                onToggle={() => setFiltersOpen(!filtersOpen)}
              >
                <span className="visually-hidden">Filtros de movimientos</span>
                <span className="cash-toolbar-full-label" aria-hidden="true">
                  Filtros de movimientos
                </span>
                <span className="cash-toolbar-short-label" aria-hidden="true">
                  Filtros
                </span>
              </ListPanelButton>
            )}
          </div>
        </div>
        {position.data?.operationsAvailable !== false && (
          <ListPanel
            id="cash-filters"
            open={filtersOpen}
            onClose={() => setFiltersOpen(false)}
          >
            <div className="economic-panel">
              <label className="form-field">
                <span>Tipo</span>
                <FilterDropdown
                  value={draft.kind}
                  onChange={(event) => updateFilter("kind", event.target.value)}
                >
                  <option value="">Todos</option>
                  {Object.entries(cashKinds).map(([kind, label]) => (
                    <option key={kind} value={kind}>
                      {label}
                    </option>
                  ))}
                </FilterDropdown>
              </label>
              <label className="form-field">
                <span>Medio</span>
                <FilterDropdown
                  value={draft.method}
                  onChange={(event) =>
                    updateFilter("method", event.target.value)
                  }
                >
                  <option value="">Todos</option>
                  <option value="cash">Efectivo</option>
                  <option value="transfer">Transferencia</option>
                </FilterDropdown>
              </label>
              <FilterDateRange
                invalid={Boolean(
                  draft.from && draft.to && draft.from > draft.to,
                )}
              >
                {(feedback) => (
                  <>
                    {(["from", "to"] as const).map((part) => (
                      <FilterDateField
                        key={part}
                        id={`cash-filter-${part}`}
                        label={part === "from" ? "Desde" : "Hasta"}
                        {...feedback}
                        value={draft[part]}
                        onValueChange={(value) => updateFilter(part, value)}
                      />
                    ))}
                  </>
                )}
              </FilterDateRange>
              <FormField
                id="cash-minimum-amount"
                label="Importe mínimo"
                inputMode="decimal"
                value={draft.minimumAmount}
                aria-invalid={invalidAmount || undefined}
                aria-describedby={invalidAmount ? "cash-invalid-amount" : undefined}
                onChange={(event) =>
                  updateFilter("minimumAmount", decimalFilterInput(event.target.value))
                }
              >
                {draft.minimumAmount && (
                  <ClearFieldButton
                    controlId="cash-minimum-amount"
                    label="Limpiar importe mínimo"
                    onClear={() => updateFilter("minimumAmount", "")}
                  />
                )}
              </FormField>
              {invalidAmount && (
                <p id="cash-invalid-amount">
                  Ingresá un importe válido con hasta dos decimales.
                </p>
              )}
              <label className="form-field">
                <span>Movimientos por página</span>
                <FilterDropdown
                  value={draft.pageSize || "25"}
                  onChange={(event) =>
                    updateFilter(
                      "pageSize",
                      event.target.value === "25" ? "" : event.target.value,
                    )
                  }
                >
                  <option value="10">10 por página</option>
                  <option value="25">25 por página</option>
                  <option value="50">50 por página</option>
                </FilterDropdown>
              </label>
              <button
                type="button"
                className="button button--quiet list-filter-clear"
                onClick={() => {
                  const cleared = { ...emptyFilters, pageSize: draft.pageSize };
                  setDraft(cleared);
                  setFilters((previous) => ({ ...cleared, q: previous.q }));
                  page.reset();
                }}
              >
                Limpiar filtros
              </button>
            </div>
          </ListPanel>
        )}
        <div
          className="cash-movement-results list-workspace__results"
          data-view-results
        >
          {pending && <p role="status">Actualizando movimientos…</p>}
          {movementError && (
            <button
              className="button button--quiet"
              type="button"
              onClick={() => void (params.size ? query : position).refetch()}
            >
              Reintentar consulta
            </button>
          )}
          {!pending && !movementError && data?.items.length === 0 && (
            <p>No hay movimientos para esta consulta.</p>
          )}
          {format === "grid" ? (
            data &&
            data.items.length > 0 && (
              <CashMovementGrid
                entries={data.items}
                openMovement={openMovement}
              />
            )
          ) : (
            <ul className="cash-movement-list">
              {data?.items.map((entry) => {
                const { label, tone } = cashAmount(entry);
                return (
                  <li
                    className="surface-card cash-movement-card"
                    key={entry.id}
                  >
                    <h3>
                      {cashMovementLabel(entry)} · {methodLabel(entry.method)}
                      {entry.destination &&
                        ` → ${methodLabel(entry.destination)}`}{" "}
                      · <span data-cash-tone={tone}>{label}</span>
                    </h3>
                    <p>
                      <button
                        className="movement-reference"
                        type="button"
                        onClick={() => openMovement(entry.id)}
                      >
                        {entry.id.slice(0, 8)}
                      </button>
                      {" · "}
                      <time dateTime={entry.at}>{localDate(entry.at)}</time>
                    </p>
                    <div className="cash-entries-badges">
                      <CashMovementBadges entry={entry} />
                    </div>
                    {entry.concept && <p>{entry.concept}</p>}
                    {entry.partnerName && <p>Socia · {entry.partnerName}</p>}
                    {entry.actorName && <p>Registró {entry.actorName}</p>}
                  </li>
                );
              })}
            </ul>
          )}
          {data && !pending && !movementError && page.controls(data.next)}
        </div>
      </div>
    </section>
  );
}
