import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { StatementSummary } from "./StatementSummary.js";
import { FilterDateRange } from "../../shared/ui/FilterDateRange.js";
import { CatalogSearch, useCatalogSearch } from "../f10/CatalogSearch.js";
import { ListPanel, ListPanelButton } from "../../shared/ui/ListPanel.js";
import {
  ViewFormatSelector,
  useViewFormat,
} from "../../shared/ui/ViewFormatSelector.js";
import { useId, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import type {
  AccountStatementList,
  AccountStatementQuery,
  EconomicSupplier,
} from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { ClearFieldButton } from "../../shared/ui/ClearFieldButton.js";
import { FormField } from "../../shared/ui/FormField.js";
import { OriginLabel } from "./AccountOverview.js";
import { CreditFigures, CreditStatusNotice } from "./CreditEconomics.js";
import {
  StatementCreditGrid,
  StatementCreditStates,
  statementStatuses,
} from "./StatementCreditGrid.js";
import {
  creditReferenceLabel,
  type MovementReference,
} from "./movement-consultation.js";
import {
  SuggestedAccountPicker,
  accountsPath,
  ars,
  decimalFilterInput,
  decimalInput,
  localDate,
  QueryFeedback,
  usePage,
} from "./shared.js";
import "./statement.css";

type Credit = AccountStatementList["origins"][number];
type OpenReference = (detail: MovementReference) => void;

function FilterSelect({
  label,
  name,
  options,
}: {
  readonly label: string;
  readonly name: string;
  readonly options: Record<string, string>;
}) {
  return (
    <label className="form-field">
      <span>{label}</span>
      <FilterDropdown name={name}>
        {Object.entries(options).map(([value, caption]) => (
          <option value={value} key={value}>
            {caption}
          </option>
        ))}
      </FilterDropdown>
    </label>
  );
}

function CreditCard({
  credit,
  canSeeSales,
  canInventory,
  canPayout,
  openReference,
}: {
  readonly credit: Credit;
  readonly canSeeSales: boolean;
  readonly canInventory: boolean;
  readonly canPayout: boolean;
  readonly openReference: OpenReference;
}) {
  const {
    id,
    saleId,
    itemId,
    supplierId,
    applicationCount,
    reconciled,
    status,
    appliedCorrections,
    pendingCorrections,
  } = credit;
  const openCredit = () =>
    openReference({ kind: "credito", id, account: supplierId });
  const openSale = (id: string) => openReference({ kind: "venta", id });
  return (
    <li className="surface-card statement-credit">
      <div className="statement-credit-header">
        <span className="statement-credit-icon">
          <AdministrativeIconView name={saleId ? "tag" : "layers"} />
        </span>
        <div className="statement-credit-origin">
          <h3>
            {saleId && "Venta · "}
            <OriginLabel origin={credit} /> · {localDate(credit.creditedAt)} ·{" "}
            <button
              type="button"
              className="movement-reference"
              onClick={openCredit}
            >
              {creditReferenceLabel(id, saleId ? "sale" : "opening")}
            </button>
          </h3>
          <p>
            {saleId
              ? "Crédito generado por venta propia"
              : "Saldo inicial heredado"}{" "}
            · {credit.supplierName}
          </p>
          {saleId && (
            <div className="movement-reference-list">
              {canSeeSales ? (
                <button
                  type="button"
                  className="movement-reference"
                  onClick={() => openSale(saleId)}
                >
                  Venta {saleId.slice(0, 8)}
                </button>
              ) : (
                <span>Venta {saleId.slice(0, 8)}</span>
              )}
              {canInventory && itemId && (
                <Link to={`/gestion/inventario?prenda=${itemId}`}>
                  Ver ficha de la prenda
                </Link>
              )}
            </div>
          )}
        </div>
        <StatementCreditStates credit={credit} />
      </div>
      {!reconciled && (
        <p className="message message--error" role="alert">
          Los importes vigentes de este crédito quedan pendientes de
          verificación.
        </p>
      )}
      <CreditFigures credit={credit} />
      <CreditStatusNotice
        credit={credit}
        status={status}
        openReference={openReference}
      />
      <div className="statement-credit-footer">
        <div className="statement-applications">
          <h4>
            Aplicaciones{applicationCount > 0 && ` (${applicationCount})`}
          </h4>
          {reconciled && !applicationCount && (
            <p>Sin aplicaciones registradas</p>
          )}
          {!reconciled && (
            <p>
              {applicationCount
                ? "Aplicaciones verificadas de un historial incompleto."
                : "Sin aplicaciones verificables."}
            </p>
          )}
          {applicationCount > 0 && (
            <ul>
              {credit.applications.map(
                ({ id, saleId, withdrawalId, debit, benefit }) => {
                  const caption = saleId
                    ? `Venta ${saleId.slice(0, 8)}`
                    : `Retiro ${withdrawalId?.slice(0, 8)}`;
                  return (
                    <li key={id}>
                      <div>
                        {saleId && canSeeSales ? (
                          <button
                            type="button"
                            className="movement-reference"
                            onClick={() => openSale(saleId)}
                          >
                            {caption}
                          </button>
                        ) : withdrawalId && canPayout ? (
                          <button
                            type="button"
                            className="movement-reference"
                            onClick={() =>
                              openReference({
                                kind: "retiro",
                                id: withdrawalId,
                              })
                            }
                          >
                            {caption}
                          </button>
                        ) : (
                          <span>{caption}</span>
                        )}
                        {benefit !== "0.00" && (
                          <small>Beneficio {ars(benefit)}</small>
                        )}
                      </div>
                      <strong className="statement-debit">
                        {ars(debit === "0.00" ? debit : `-${debit}`)}
                      </strong>
                    </li>
                  );
                },
              )}
            </ul>
          )}
          {applicationCount > credit.applications.length && (
            <button
              type="button"
              className="movement-reference"
              onClick={openCredit}
            >
              Ver todas las aplicaciones
            </button>
          )}
        </div>
        <div className="statement-corrections">
          <h4>Correcciones</h4>
          {appliedCorrections === 0 && pendingCorrections === 0 ? (
            <p>Sin correcciones</p>
          ) : (
            <>
              <p>
                {appliedCorrections}{" "}
                {appliedCorrections === 1
                  ? "corrección aplicada"
                  : "correcciones aplicadas"}
                {pendingCorrections > 0 &&
                  ` · ${pendingCorrections} ${pendingCorrections === 1 ? "pendiente de revisión" : "pendientes de revisión"}`}
              </p>
              {pendingCorrections > 0 && (
                <small>
                  Las solicitudes pendientes todavía no se aplicaron.
                </small>
              )}
            </>
          )}
        </div>
        <button
          type="button"
          className="button button--quiet statement-credit-detail"
          onClick={openCredit}
        >
          Ver detalle del crédito
        </button>
      </div>
    </li>
  );
}

export function StatementView({
  account,
  accountSupplier,
  canSeeSales,
  canInventory,
  canPayout,
  openReference,
}: {
  readonly account: string | null;
  readonly accountSupplier: EconomicSupplier | undefined;
  readonly canSeeSales: boolean;
  readonly canInventory: boolean;
  readonly canPayout: boolean;
  readonly openReference: OpenReference;
}) {
  const id = useId();
  const [supplier, setSupplier] = useState<
    EconomicSupplier | null | undefined
  >();
  const selectedSupplier =
    supplier === undefined ? (accountSupplier ?? null) : supplier;
  const supplierId = supplier === undefined ? account : supplier?.id;
  const [filters, setFilters] = useState<AccountStatementQuery>({});
  const [amountDraft, setAmountDraft] = useState("");
  const [dates, setDates] = useState({ from: "", to: "" });
  const filterForm = useRef<HTMLFormElement>(null);
  const page = usePage();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [invalidDates, setInvalidDates] = useState(false);
  const [reference, setReference] = useState("");
  const { format, selectFormat } = useViewFormat(
    "reinventarse.account-statement.view",
  );
  const search = useCatalogSearch(reference, (value) => {
    setReference(value);
    page.reset();
  });
  const listParams = new URLSearchParams({
    ...filters,
    ...(reference ? { q: reference } : {}),
    ...(supplierId ? { supplierId } : {}),
  });
  const summaryParams = new URLSearchParams(listParams);
  summaryParams.delete("pageSize");
  if (page.cursor) listParams.set("after", page.cursor);
  const query = useQuery({
    queryKey: [
      "supplier-accounts",
      "statement",
      supplierId ?? null,
      filters,
      reference,
      page.cursor,
    ],
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      requestJson<AccountStatementList>(
        `${accountsPath}/statement?${listParams}`,
        { signal },
      ),
  });
  const data = query.isError ? undefined : query.data;
  function selectSupplier(value: EconomicSupplier | null) {
    setSupplier(value);
    page.reset();
  }

  function applyFilters(formElement: HTMLFormElement, cleared?: "amount") {
    const form = new FormData(formElement);
    if (cleared) form.delete(cleared);
    const field = (name: string) => String(form.get(name) ?? "").trim();
    const from = field("from");
    const to = field("to");
    const amountText = decimalFilterInput(field("amount")).replace(/[.,]$/, "");
    const amount = amountText ? decimalInput(amountText) : undefined;
    const inverted = Boolean(from && to && from > to);
    setInvalidDates(inverted);
    if (inverted || amount === null) {
      return;
    }
    const origin = field("origin") as AccountStatementQuery["origin"];
    const status = field("status") as AccountStatementQuery["status"];
    const correction = field(
      "correction",
    ) as AccountStatementQuery["correction"];
    const amountOperator = field(
      "amountOperator",
    ) as AccountStatementQuery["amountOperator"];
    const pageSize = field("pageSize") as AccountStatementQuery["pageSize"];
    page.reset();
    setFilters({
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(origin ? { origin } : {}),
      ...(status ? { status } : {}),
      ...(correction ? { correction } : {}),
      ...(amount !== undefined && amountOperator
        ? { amount, amountOperator }
        : {}),
      ...(pageSize ? { pageSize } : {}),
    });
  }

  return (
    <section
      className="statement-view list-workspace"
      aria-labelledby={`${id}-heading`}
    >
      <StatementSummary criteria={summaryParams.toString()} />
      <div className="list-workspace__grid" data-statement-format={format}>
        <div className="list-workspace__toolbar list-toolbar">
          <CatalogSearch
            {...search}
            label="Buscar por referencia"
            placeholder="Referencia parcial o completa"
            maxLength={100}
          />
          <div className="list-toolbar__actions">
            <ViewFormatSelector {...{ format, selectFormat }} />
            <ListPanelButton
              id="statement-filters"
              open={filtersOpen}
              onToggle={() => setFiltersOpen(!filtersOpen)}
            >
              Filtros de créditos
            </ListPanelButton>
          </div>
        </div>
        <ListPanel
          id="statement-filters"
          open={filtersOpen}
          onClose={() => setFiltersOpen(false)}
        >
          <form
            ref={filterForm}
            className="economic-panel statement-filter-fields"
            onSubmit={(event) => event.preventDefault()}
            onReset={() => {
              setInvalidDates(false);
              setAmountDraft("");
              setDates({ from: "", to: "" });
              setFilters({});
              selectSupplier(null);
            }}
            onChange={(event) => {
              if (
                event.target instanceof HTMLInputElement &&
                !event.target.name
              )
                return;
              applyFilters(event.currentTarget);
            }}
          >
            <SuggestedAccountPicker
              id={`${id}-supplier`}
              allowAll
              clearable
              selectedSupplier={selectedSupplier}
              onChoose={selectSupplier}
            />
            <FilterSelect
              label="Origen"
              name="origin"
              options={{
                "": "Todos",
                opening: "Saldo inicial heredado",
                sale: "Venta",
              }}
            />
            <FilterSelect
              label="Estado del crédito"
              name="status"
              options={{ "": "Todos", ...statementStatuses }}
            />
            <FilterSelect
              label="Correcciones"
              name="correction"
              options={{
                "": "Todas",
                applied: "Rectificados",
                pending: "Pendientes de revisión",
                none: "Sin correcciones",
              }}
            />
            <fieldset className="statement-filter-pair">
              <legend>Importe acreditado</legend>
              <FilterDropdown
                name="amountOperator"
                aria-label="Comparación del importe acreditado"
              >
                <option value="gt">Mayor que</option>
                <option value="lt">Menor que</option>
                <option value="eq">Igual a</option>
              </FilterDropdown>
              <div className="form-field">
                <input
                  id={`${id}-amount`}
                  type="text"
                  name="amount"
                  aria-label="Importe acreditado"
                  inputMode="decimal"
                  value={amountDraft}
                  onChange={(event) =>
                    setAmountDraft(decimalFilterInput(event.currentTarget.value))
                  }
                  placeholder="$ 0,00"
                />
                {amountDraft && (
                  <ClearFieldButton
                    controlId={`${id}-amount`}
                    label="Limpiar importe acreditado"
                    onClear={() => {
                      setAmountDraft("");
                      if (filterForm.current) applyFilters(filterForm.current, "amount");
                    }}
                  />
                )}
              </div>
            </fieldset>
            <FilterDateRange invalid={invalidDates}>
              {(feedback) =>
                (["from", "to"] as const).map((name) => {
                  const label = name === "from" ? "Desde" : "Hasta";
                  const fieldId = `${id}-${name}`;
                  return (
                    <FormField
                      key={name}
                      id={fieldId}
                      name={name}
                      label={label}
                      type="date"
                      value={dates[name]}
                      onChange={(event) => setDates({ ...dates, [name]: event.currentTarget.value })}
                      {...feedback}
                    />
                  );
                })
              }
            </FilterDateRange>
            <label className="form-field">
              <span>Registros por página</span>
              <FilterDropdown name="pageSize" defaultValue="25">
                <option value="10">10</option>
                <option value="25">25</option>
                <option value="50">50</option>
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
          className="statement-results list-workspace__results"
          data-view-results
        >
          <h2 id={`${id}-heading`} className="visually-hidden">
            Créditos
          </h2>
          <QueryFeedback query={query} />
          {data && (
            <>
              {!data.reconciled && (
                <p className="message message--error" role="alert">
                  No se puede completar la rendición. El historial de uno o más
                  créditos está incompleto. Revisá las operaciones de origen
                  antes de darla por conciliada.
                </p>
              )}
              {data.origins.length === 0 ? (
                <p className="surface-card">
                  No encontramos créditos para esta búsqueda.
                </p>
              ) : format === "grid" ? (
                <StatementCreditGrid
                  credits={data.origins}
                  {...{ canSeeSales, canInventory, canPayout, openReference }}
                />
              ) : (
                <ul className="statement-credits">
                  {data.origins.map((credit) => (
                    <CreditCard
                      key={credit.id}
                      {...{
                        credit,
                        canSeeSales,
                        canInventory,
                        canPayout,
                        openReference,
                      }}
                    />
                  ))}
                </ul>
              )}
              {page.controls(query.isPlaceholderData ? null : data.next)}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
