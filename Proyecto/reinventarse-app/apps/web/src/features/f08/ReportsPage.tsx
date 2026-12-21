import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import type {
  CatalogAnalytics,
  ReportKind,
  ReportResult,
} from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { useSession } from "../security/session-context.js";
import { canOpenReports } from "./report-access.js";
import {
  AdministrativeIconView,
  InfoTooltip,
} from "../../shared/ui/AdministrativeUi.js";
import {
  periodLabel,
  reportDate,
  reportModels,
  type ChartStyle,
  type ReportModel,
} from "./report-model.js";
import { catalogModel } from "./catalog-report-model.js";
import { CatalogAnalyticsGrid } from "./CatalogAnalyticsGrid.js";
import { ReportContent } from "./ReportContent.js";
import { downloadReportFile, reportWorkbookMime } from "./report-presentation.js";
import {
  catalogPeriodFilters,
  catalogPeriods,
  defaultFilters,
  reportKey,
  reportUrl,
  ReportsFilters,
  type CatalogPeriod,
  type ReportFilters,
  type ReportView,
} from "./ReportsFilters.js";
import "./reports.css";

const views = [
  {
    id: "sales",
    title: "Ventas",
    heading: "Resultados de ventas",
    icon: "cart",
    access: "socia",
    help: "Ventas registradas y sus importes vigentes dentro de los filtros aplicados.",
  },
  {
    id: "inventory",
    title: "Inventario",
    heading: "Resultados de inventario",
    icon: "inventory",
    access: "inventory.manage",
    help: "Estado actual de las prendas del conjunto filtrado.",
  },
  {
    id: "cash",
    title: "Caja",
    heading: "Resultados de Caja",
    icon: "archive",
    access: "cash.read",
    help: "La posición de Caja es general. Los filtros se aplican a los movimientos.",
  },
  {
    id: "obligations",
    title: "Obligaciones",
    heading: "Saldos de proveedoras",
    icon: "people",
    access: "socia",
    help: "Deuda conocida, posibilidad de retiro y saldo para compras al momento de la consulta.",
  },
  {
    id: "balance-uses",
    title: "Retiros y reinversiones",
    heading: "Usos del saldo",
    icon: "layers",
    access: "socia",
    help: "Retiros confirmados y saldo aplicado en compras durante los períodos consultados.",
  },
  {
    id: "analytics",
    title: "Analítica de catálogo",
    heading: "Actividad del catálogo",
    icon: "view",
    access: "sales.manage",
    help: "Sesiones y vistas registradas por Google Analytics durante el período medido.",
  },
] as const;

const exportNames: Record<ReportView, string> = {
  sales: "ventas",
  inventory: "inventario",
  cash: "caja",
  obligations: "obligaciones",
  "balance-uses": "retiros-y-reinversiones",
  analytics: "analitica-catalogo",
};

async function localReport<K extends ReportKind>(
  kind: K,
  url: string,
  signal: AbortSignal,
) {
  const response = await requestJson<ReportResult<K>>(url, { signal });
  const model = (
    reportModels[kind] as (data: ReportResult<K>["data"]) => ReportModel
  )(response.data);
  return {
    model,
    timestamp: response.snapshot.at,
    source: "Registros de Reinventarse",
    notice: "",
    catalog: null,
  };
}

async function readView(
  view: ReportView,
  filters: ReportFilters,
  signal: AbortSignal,
) {
  const url = reportUrl(view, filters);
  if (view !== "analytics") return localReport(view, url, signal);
  const data = await requestJson<CatalogAnalytics>(url, { signal });
  return {
    model: catalogModel(data),
    timestamp: data.readAt,
    source: "Google Analytics",
    catalog: data,
    notice:
      data.availableFrom && filters.from && filters.from < data.availableFrom
        ? `Medición disponible desde el ${reportDate(data.availableFrom)}.`
        : "",
  };
}

async function readInitialCatalog(signal: AbortSignal) {
  const now = new Date();
  let days: CatalogPeriod = 7;
  let filters = catalogPeriodFilters(days, now);
  let data = await readView("analytics", filters, signal);
  for (const longer of [15, 30] as const) {
    if (!data.model?.empty) break;
    days = longer;
    filters = catalogPeriodFilters(days, now);
    data = await readView("analytics", filters, signal);
  }
  return { ...data, initialCatalog: { days, filters } };
}

type ReportViewData = Awaited<ReturnType<typeof readView>> & {
  initialCatalog: { days: CatalogPeriod; filters: ReportFilters } | null;
};

function ReportDownload({
  view,
  filters,
}: {
  view: ReportView;
  filters: ReportFilters;
}) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLDetailsElement>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function download(format: "csv" | "xlsx") {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setMessage("");
    if (picker.current) {
      picker.current.open = false;
      picker.current.querySelector("summary")?.focus();
    }
    const mime =
      format === "csv"
        ? "text/csv"
        : reportWorkbookMime;
    try {
      await downloadReportFile(
        reportUrl(view, filters, true),
        "reinventarse-" + exportNames[view] + "." + format,
        mime,
        controller.signal,
      );
    } catch {
      if (!controller.signal.aborted)
        setMessage("No se pudo descargar el informe. Volvé a intentarlo.");
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <div className="reports-export">
      <details
        ref={picker}
        className="reports-export__picker"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            event.currentTarget.open = false;
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}
      >
        <summary className="button reports-export__button">
          <AdministrativeIconView name="arrow-down" />
          {busy ? "Preparando…" : "Exportar"}
        </summary>
        <div className="reports-export__options">
          <button
            type="button"
            className="button button--quiet"
            disabled={busy}
            onClick={() => void download("xlsx")}
          >
            Descargar Excel
          </button>
          <button
            type="button"
            className="button button--quiet"
            disabled={busy}
            onClick={() => void download("csv")}
          >
            Descargar CSV
          </button>
        </div>
      </details>
      {message && (
        <p role="alert" className="form-field__error">
          {message}
        </p>
      )}
    </div>
  );
}

function ReportViewPage({
  definition,
  actorId,
  isSocia,
}: {
  definition: (typeof views)[number];
  actorId: string;
  isSocia: boolean;
}) {
  const view: ReportView = definition.id;
  const isCatalog = view === "analytics";
  const filterToggle = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [filters, setFilters] = useState(() => defaultFilters(view));
  const [catalogPeriod, setCatalogPeriod] = useState<CatalogPeriod | "custom" | null>(null);
  const findInitialPeriod = isCatalog && catalogPeriod === null;
  const [catalogTop, setCatalogTop] = useState(5);
  const [filterCaptions, setFilterCaptions] = useState<string[]>([]);
  const [chartStyles, setChartStyles] = useState<
    ReadonlyMap<string, ChartStyle>
  >(() => new Map());
  const result = useQuery<ReportViewData>({
    queryKey: [...reportKey(actorId, view, filters), "page", ...(findInitialPeriod ? ["initial-period"] : [])],
    queryFn: async ({ signal }) => findInitialPeriod
      ? readInitialCatalog(signal)
      : { ...await readView(view, filters, signal), initialCatalog: null },
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: !isCatalog,
    refetchOnReconnect: !isCatalog,
    ...(isCatalog ? { placeholderData: keepPreviousData } : {}),
  });
  const { data } = result;
  const activeFilters = (findInitialPeriod && data?.initialCatalog?.filters) || filters;
  const activeCatalogPeriod = catalogPeriod ?? data?.initialCatalog?.days ?? 7;
  const activeReportUrl = reportUrl(view, activeFilters);

  function selectCatalogPeriod(days: CatalogPeriod) {
    const next = catalogPeriodFilters(days);
    setCatalogPeriod(days);
    setFilterCaptions([]);
    if (!findInitialPeriod && reportUrl(view, next) === activeReportUrl) void result.refetch();
    else setFilters(next);
  }
  const catalogPeriodsControl = isCatalog ? (
    <div className="reports-catalog-periods" role="group" aria-label="Período de Analítica de catálogo">
      {([7, 15, 30] as const).map((days) => (
        <button
          key={days}
          type="button"
          className="f03-reception-tabs__button"
          aria-pressed={activeCatalogPeriod === days}
          onClick={() => selectCatalogPeriod(days)}
        >
          {catalogPeriods[days]}
        </button>
      ))}
    </div>
  ) : undefined;
  const date = data?.timestamp
    ? new Intl.DateTimeFormat("es-AR", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: "America/Argentina/Cordoba",
      }).format(new Date(data.timestamp))
    : null;
  const period =
    data?.model?.period ??
    (isCatalog && activeFilters.from && activeFilters.to
      ? periodLabel({ from: activeFilters.from, to: activeFilters.to })
      : null);

  return (
    <div className="reports-layout" data-report-view={view} data-filters-open={expanded}>
      <div className="reports-results">
        <div className="reports-results__title">
          <div className="reports-card-heading">
            <h2 id="report-view-heading">{definition.heading}</h2>
            <InfoTooltip label={`Sobre ${definition.title}`}>
              {definition.help}
            </InfoTooltip>
          </div>
          {period && <p className="reports-period">{period}</p>}
        </div>
        <div className="reports-actions">
          {isCatalog && (
            <button
              type="button"
              className="button button--quiet reports-catalog-refresh"
              disabled={result.isFetching}
              onClick={() => {
                if (activeCatalogPeriod === "custom") void result.refetch();
                else selectCatalogPeriod(activeCatalogPeriod);
              }}
            >
              Actualizar
            </button>
          )}
          <button
            ref={filterToggle}
            className="reports-filters-toggle"
            type="button"
            aria-expanded={expanded}
            aria-controls="reports-filter-panel"
            onClick={() => setExpanded((value) => !value)}
          >
            <AdministrativeIconView name="menu" />
            <span>Filtros</span>
            <AdministrativeIconView
              name={expanded ? "arrow-up" : "arrow-down"}
            />
          </button>
          {!result.isError &&
            !result.isPlaceholderData &&
            data?.model &&
            isSocia && (
              <ReportDownload
                key={activeReportUrl}
                view={view}
                filters={activeFilters}
              />
            )}
        </div>
      </div>
      <aside
        id="reports-filter-panel"
        className="reports-filter-panel"
        inert={!expanded}
        aria-label={`Filtros de ${definition.title.toLowerCase()}`}
      >
        <div className="reports-filter-panel__inner">
          <h2>Filtros de {definition.title.toLowerCase()}</h2>
          <ReportsFilters
            key={isCatalog ? activeReportUrl : view}
            view={view}
            actorId={actorId}
            filters={activeFilters}
            apply={(next, captions) => {
              setFilterCaptions(captions);
              if (!findInitialPeriod && reportUrl(view, next) === activeReportUrl)
                void result.refetch();
              else {
                if (isCatalog) setCatalogPeriod("custom");
                setFilters(next);
              }
              if (window.matchMedia?.("(max-width: 980px)").matches) {
                setExpanded(false);
                filterToggle.current?.focus();
              }
            }}
          />
        </div>
      </aside>
      <div className="reports-main">
        {result.isPending && (
          <p className="reports-card reports-state" role="status">
            {findInitialPeriod ? "Buscando actividad del catálogo…" : "Cargando informe…"}
          </p>
        )}
        {result.isError && (
          <div className="reports-card reports-error" role="alert">
            <p>{result.error.message || "No se pudo consultar el informe."}</p>
            <button
              className="button button--quiet"
              type="button"
              onClick={() => void result.refetch()}
            >
              Reintentar
            </button>
          </div>
        )}
        {!result.isError && data && (
          <>
            {result.isFetching && (
              <span className="reports-source" role="status">
                Actualizando…
              </span>
            )}
            {data.notice && <p className="reports-note">{data.notice}</p>}
            {data.model ? (
              <ReportContent
                key={isCatalog ? "catalog-content" : `content:${activeReportUrl}`}
                model={data.model}
                tableExportUrl={
                  isSocia && (view === "inventory" || view === "obligations")
                    ? reportUrl(view, activeFilters, view === "inventory" ? "subcategories" : "suppliers")
                    : undefined
                }
                icon={definition.icon}
                chartStyles={chartStyles}
                catalogControls={isCatalog ? {
                  period: catalogPeriodsControl,
                  ranking: { top: catalogTop, onChange: setCatalogTop },
                } : undefined}
                onChartStyleChange={(title, style) =>
                  setChartStyles((previous) =>
                    new Map(previous).set(title, style),
                  )
                }
                context={{
                  report: definition.title,
                  ...(period ? { period } : {}),
                  filters: filterCaptions,
                  canExport: isSocia && view !== "analytics",
                }}
              />
            ) : (
              <p role="status" className="reports-card reports-state">
                La medición del catálogo está pendiente de habilitación.
              </p>
            )}
            {data.catalog?.status === "ready" && (
              <CatalogAnalyticsGrid key={`items:${activeReportUrl}`} data={data.catalog} />
            )}
            <p className="reports-source">
              {data.source}
              {date && (
                <>
                  {" "}
                  · Consulta <time dateTime={data.timestamp!}>{date}</time>
                </>
              )}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

export function ReportsPage() {
  const { session } = useSession();
  const [params] = useSearchParams();
  const actor = session?.actor;
  if (!actor || !canOpenReports(actor))
    return (
      <section className="reports">
        <h1>Reportes</h1>
        <p role="status">Tu sesión no tiene acceso a estos informes.</p>
        <Link to={actor ? "/gestion" : "/"}>Volver al inicio</Link>
      </section>
    );
  const isSocia = actor.role === "socia";
  const visible = views.filter(
    (view) =>
      isSocia ||
      (view.access !== "socia" && actor.capabilities.includes(view.access)),
  );
  const active =
    visible.find((view) => view.id === params.get("vista")) ?? visible[0]!;
  return (
    <section className="reports" aria-labelledby="reports-heading">
      <header className="visually-hidden">
        <h1 id="reports-heading">Reportes</h1>
      </header>
      <nav className="reports-tabs" aria-label="Tipos de informe">
        {visible.map((view) => (
          <Link
            key={view.id}
            to={`/gestion/reportes?vista=${view.id}`}
            aria-current={active.id === view.id ? "page" : undefined}
          >
            <AdministrativeIconView name={view.icon} />
            {view.title}
          </Link>
        ))}
      </nav>
      <ReportViewPage
        key={`${actor.id}:${active.id}`}
        definition={active}
        actorId={actor.id}
        isSocia={isSocia}
      />
    </section>
  );
}
