import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { useQuery } from "@tanstack/react-query";
import {
  useEffect,
  useId,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type {
  Classification,
  EconomicSupplier,
  EconomicSupplierList,
  ReportKind,
  ReportResult,
} from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { FormField } from "../../shared/ui/FormField.js";
import { InfoTooltip } from "../../shared/ui/AdministrativeUi.js";
import { SupplierCombobox } from "../../shared/ui/SupplierCombobox.js";
import { ages, methods, statuses } from "./report-model.js";

export type ReportView = ReportKind | "analytics";
type Filter =
  | "unit"
  | "from"
  | "to"
  | "compareFrom"
  | "compareTo"
  | "supplierId"
  | "category"
  | "categoryId"
  | "subcategoryId"
  | "segmentId"
  | "status"
  | "age"
  | "method"
  | "payment";
export type ReportFilters = Partial<Record<Filter, string>>;
export const reportUrl = (
  view: ReportView,
  filters: ReportFilters,
  download: boolean | "subcategories" | "suppliers" = false,
) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters))
    if (value) params.set(key, value);
  const exportPath = typeof download === "string"
    ? `/${download}/export`
    : download ? "/export" : "";
  return `/api/v1/reports/${view}${exportPath}?${params}`;
};
export const reportKey = (
  actorId: string,
  view: ReportView,
  filters: ReportFilters,
) => ["reports", actorId, view, reportUrl(view, filters)] as const;

export const catalogPeriods = { 7: "Últimos 7 días", 15: "Últimos 15 días", 30: "Últimos 30 días" } as const;
export type CatalogPeriod = keyof typeof catalogPeriods;

export function catalogPeriodFilters(days: CatalogPeriod, now = new Date()): ReportFilters {
  const to = businessDate(now);
  const start = new Date(to + "T00:00:00Z");
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { from: start.toISOString().slice(0, 10), to };
}

const businessDate = (now: Date) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Argentina/Cordoba",
  }).format(now);

export function defaultFilters(
  view: ReportView,
  now = new Date(),
): ReportFilters {
  if (view === "inventory" || view === "obligations") return {};
  if (view === "analytics") return catalogPeriodFilters(7, now);
  return { unit: "month", from: businessDate(now) };
}

function Select({
  label,
  value,
  onChange,
  children,
  help,
}: {
  label: string;
  value?: string | undefined;
  onChange: (value: string) => void;
  children: ReactNode;
  help?: string;
}) {
  const id = useId();
  return (
    <div className="reports-filter-field" data-report-filter={label}>
      <label htmlFor={id}>{label}</label>
      {help && (
        <InfoTooltip label={`Sobre el filtro ${label}`}>{help}</InfoTooltip>
      )}
      <FilterDropdown
        id={id}
        value={value ?? ""}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        {children}
      </FilterDropdown>
    </div>
  );
}

function options(values: Record<string, string>) {
  return Object.entries(values).map(([key, label]) => (
    <option key={key} value={key}>
      {label}
    </option>
  ));
}

function Classifications({
  filters,
  update,
  actorId,
}: {
  filters: ReportFilters;
  update: (key: Filter, value: string) => void;
  actorId: string;
}) {
  return (["category", "subcategory", "segment"] as const).map((kind) => (
    <ClassificationFilter
      key={kind}
      kind={kind}
      filters={filters}
      update={update}
      actorId={actorId}
    />
  ));
}

function ClassificationFilter({
  kind,
  filters,
  update,
  actorId,
}: {
  kind: "category" | "subcategory" | "segment";
  filters: ReportFilters;
  update: (key: Filter, value: string) => void;
  actorId: string;
}) {
  const path =
    `/api/v1/classifications/${kind}` +
    (kind === "subcategory" && filters.categoryId
      ? `?parentId=${filters.categoryId}`
      : "");
  const list = useQuery({
    queryKey: ["report-classifications", actorId, path],
    staleTime: 60_000,
    queryFn: ({ signal }) => requestJson<Classification[]>(path, { signal }),
  });
  const names = {
    category: "Categoría",
    subcategory: "Subcategoría",
    segment: "Segmento",
  };
  return (
    <div>
      <Select
        label={names[kind]}
        value={filters[`${kind}Id`]}
        onChange={(value) => update(`${kind}Id`, value)}
      >
        <option value="">
          {list.isLoading ? "Cargando…" : "Todas las opciones"}
        </option>
        {list.data?.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </Select>
      {list.isError && (
        <button
          className="button button--quiet"
          type="button"
          onClick={() => void list.refetch()}
        >
          Reintentar {names[kind].toLowerCase()}
        </button>
      )}
    </div>
  );
}

function SupplierFilter({
  actorId,
  value,
  update,
}: {
  actorId: string;
  value?: string | undefined;
  update: (value: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [supplier, setSupplier] = useState<EconomicSupplier | null>(null);
  const [lookup, setLookup] = useState("");
  const [after, setAfter] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setLookup(draft.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [draft]);
  const params = new URLSearchParams();
  if (lookup) params.set("q", lookup);
  if (after) params.set("after", after);
  const list = useQuery({
    queryKey: ["report-suppliers", actorId, params.toString()],
    enabled: lookup.length !== 1,
    queryFn: ({ signal }) =>
      requestJson<EconomicSupplierList>(`/api/v1/supplier-accounts?${params}`, {
        signal,
      }),
  });
  const supplierLabel = (item: EconomicSupplier) =>
    `${item.name} · ${item.reference}${item.archived ? " · Archivada" : ""}`;
  return (
    <div
      className="reports-filter-supplier"
      data-report-supplier={
        supplier?.id === value && supplier ? supplierLabel(supplier) : undefined
      }
    >
      <SupplierCombobox
        id="report-supplier"
        label="Proveedora"
        placeholder="Elegir o buscar por nombre"
        query={draft}
        selectedSupplier={value ? supplier : null}
        data={list.data}
        isLoading={list.isFetching}
        isError={list.isError}
        getOptionLabel={supplierLabel}
        onQueryChange={(text) => {
          setDraft(text);
          setLookup("");
          setAfter(null);
        }}
        onSelect={(item) => {
          setSupplier(item);
          update(item?.id ?? "");
        }}
        onRetry={() => void list.refetch()}
        pagination={
          list.data?.next || after ? (
            <div>
              {after && (
                <button
                  className="button button--quiet"
                  type="button"
                  onClick={() => setAfter(null)}
                >
                  Primeros resultados
                </button>
              )}
              {list.data?.next && (
                <button
                  className="button button--quiet"
                  type="button"
                  onClick={() => setAfter(list.data?.next ?? null)}
                >
                  Más resultados
                </button>
              )}
            </div>
          ) : undefined
        }
      />
      {value && (
        <button
          type="button"
          className="button button--quiet button--small"
          onClick={() => {
            setSupplier(null);
            setDraft("");
            setLookup("");
            setAfter(null);
            update("");
          }}
        >
          Quitar proveedora
        </button>
      )}
    </div>
  );
}

export function ReportsFilters({
  view,
  actorId,
  filters,
  apply,
}: {
  view: ReportView;
  actorId: string;
  filters: ReportFilters;
  apply: (filters: ReportFilters, captions: string[]) => void;
}) {
  const [draft, setDraft] = useState(filters);
  const [compare, setCompare] = useState(false);
  const [error, setError] = useState("");
  const isTime = filters.from !== undefined;
  const hasUnit = view !== "analytics" && isTime;
  const isCustom = !hasUnit || draft.unit === "custom";
  const period = {
    unit: filters.unit!,
    from: filters.from!,
    ...(filters.to ? { to: filters.to } : {}),
    ...(filters.compareFrom ? { compareFrom: filters.compareFrom } : {}),
    ...(filters.compareTo ? { compareTo: filters.compareTo } : {}),
  };
  const categories = useQuery({
    queryKey: reportKey(actorId, "sales", period),
    enabled: view === "sales",
    queryFn: ({ signal }) =>
      requestJson<ReportResult<"sales">>(reportUrl("sales", period), {
        signal,
      }),
  });
  const choices = new Map(
    [
      ...(categories.data?.data.first.categories ?? []),
      ...(categories.data?.data.second?.categories ?? []),
    ].map((item) => [item.key, item.label ?? "Sin categoría"]),
  );
  if (draft.category && !choices.has(draft.category))
    choices.set(draft.category, draft.category.replace(/^category:/, ""));
  const change = (key: Filter, value: string) => {
    setDraft((previous) => ({
      ...previous,
      [key]: value,
      ...(key === "categoryId" ? { subcategoryId: "" } : {}),
    }));
    setError("");
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      isTime &&
      isCustom &&
      ((draft.to ?? "") < (draft.from ?? "") ||
        (compare && (draft.compareTo ?? "") < (draft.compareFrom ?? "")))
    ) {
      setError("La fecha final debe ser igual o posterior a la inicial.");
      return;
    }
    const values = { ...draft };
    if (!isCustom) {
      delete values.to;
      delete values.compareTo;
    }
    if (!compare) {
      delete values.compareFrom;
      delete values.compareTo;
    }
    const captions = Array.from(
      event.currentTarget.querySelectorAll<HTMLSelectElement>(
        "[data-report-filter] select",
      ),
    ).flatMap((select) => {
      const label = select.closest<HTMLElement>("[data-report-filter]")?.dataset
        .reportFilter;
      const option = select.selectedOptions[0];
      return label && label !== "Período" && option?.value
        ? [`${label}: ${option.label}`]
        : [];
    });
    const supplier = event.currentTarget.querySelector<HTMLElement>(
      "[data-report-supplier]",
    )?.dataset.reportSupplier;
    if (values.supplierId && supplier) captions.push(`Proveedora: ${supplier}`);
    apply(values, captions);
  };
  function dateField(
    key: "from" | "to" | "compareFrom" | "compareTo",
    label: string,
  ) {
    return (
      <FormField
        id={`report-${key}`}
        type="date"
        label={label}
        required
        value={draft[key] ?? ""}
        onChange={(event) => change(key, event.currentTarget.value)}
      />
    );
  }
  return (
    <form className="reports-filters" onSubmit={submit}>
      <div className="reports-filters__fields">
        {hasUnit && (
          <Select
            label="Período"
            help="La fecha elegida identifica el día, semana, mes o año completo. En rango libre elegís inicio y fin."
            value={draft.unit}
            onChange={(value) => change("unit", value)}
          >
            {options({
              day: "Día",
              week: "Semana",
              month: "Mes",
              year: "Año",
              custom: "Rango libre",
            })}
          </Select>
        )}
        {isTime && dateField("from", isCustom ? "Desde" : "Fecha del período")}
        {isTime && isCustom && dateField("to", "Hasta")}
        {hasUnit && (
          <label className="reports-checkbox">
            <input
              type="checkbox"
              checked={compare}
              onChange={(event) => setCompare(event.currentTarget.checked)}
            />{" "}
            Comparar otro período
          </label>
        )}
        {compare &&
          dateField(
            "compareFrom",
            isCustom ? "Comparación desde" : "Fecha de comparación",
          )}
        {compare && isCustom && dateField("compareTo", "Comparación hasta")}
        {view === "cash" && (
          <Select
            label="Medio del movimiento"
            help="Filtra entradas, salidas y traslados. La posición general de Caja conserva todos los medios."
            value={draft.method}
            onChange={(value) => change("method", value)}
          >
            <option value="">Todos</option>
            {options(methods)}
          </Select>
        )}
        {view === "sales" && (
          <>
            <Select
              label="Categoría histórica"
              help="Usa la categoría registrada en la venta, aunque hoy tenga otro nombre en Inventario."
              value={draft.category}
              onChange={(value) => change("category", value)}
            >
              <option value="">Todas las categorías</option>
              {[...choices].map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
            <Select
              label="Financiación"
              help="Incluye prendas financiadas en parte o en su totalidad con el medio elegido. Los cobros efectivos se ven en Caja."
              value={draft.payment}
              onChange={(value) => change("payment", value)}
            >
              <option value="">Todos los medios</option>
              {options({ ...methods, balance: "Saldo aplicado" })}
            </Select>
          </>
        )}
        {(view === "sales" ||
          view === "obligations" ||
          view === "balance-uses") && (
          <SupplierFilter
            actorId={actorId}
            value={draft.supplierId}
            update={(value) => change("supplierId", value)}
          />
        )}
        {view === "inventory" && (
          <>
            <Select
              label="Estado"
              value={draft.status}
              onChange={(value) => change("status", value)}
            >
              <option value="">Todos</option>
              {options(statuses)}
            </Select>
            <Select
              label="Tiempo en el local"
              help="Se calcula desde la fecha de ingreso de la prenda."
              value={draft.age}
              onChange={(value) => change("age", value)}
            >
              <option value="">Todas</option>
              {options(ages)}
            </Select>
            <Classifications
              filters={draft}
              update={change}
              actorId={actorId}
            />
          </>
        )}
      </div>
      {error && (
        <p className="form-field__error" role="alert">
          {error}
        </p>
      )}
      <button className="button" type="submit">
        Aplicar filtros
      </button>
    </form>
  );
}
