import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { type EconomicSupplier } from "@reinventarse/contracts";
import { SuggestedAccountPicker } from "../f05/shared.js";
import {
  AdministrativeIconView,
  InfoTooltip,
  type AdministrativeIcon,
} from "../../shared/ui/AdministrativeUi.js";
import { PageNavigation } from "../../shared/ui/PageNavigation.js";
import { ReportTooltip } from "./ReportTooltip.js";
import {
  integer,
  rankingPlotHeight,
  type ChartStyle,
  type ReportCell,
  type ReportModel,
  type ReportTable,
} from "./report-model.js";
import {
  downloadReportFile,
  downloadReportTable,
  reportSlug,
  reportWorkbookMime,
  type ReportPresentation,
} from "./report-presentation.js";

const ReportGraph = lazy(() => import("./ReportGraph.js"));

function ReportCardLayout({
  kind,
  children,
  compact,
  paired,
}: {
  kind: "charts" | "tables";
  children: ReactNode;
  compact?: boolean;
  paired?: boolean;
}) {
  const layout = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const grid = layout.current;
    if (!grid || paired || typeof ResizeObserver === "undefined") return;

    const step = Number.parseFloat(
      getComputedStyle(grid).getPropertyValue("--reports-card-row"),
    );
    if (!(step > 0)) return;

    function fit(card: HTMLElement, height: number) {
      const span = String(Math.max(1, Math.ceil(height / step)));
      if (card.style.getPropertyValue("--reports-card-span") !== span)
        card.style.setProperty("--reports-card-span", span);
    }

    grid.dataset.measured = "true";
    const cards = grid.querySelectorAll<HTMLElement>(
      ":scope > .reports-card-slot",
    );
    const observer = new ResizeObserver((entries) => {
      for (const { target, borderBoxSize } of entries) {
        if (target instanceof HTMLElement)
          fit(target, borderBoxSize?.[0]?.blockSize ?? target.offsetHeight);
      }
    });
    for (const card of cards) fit(card, card.getBoundingClientRect().height);
    for (const card of cards) observer.observe(card, { box: "border-box" });
    return () => {
      observer.disconnect();
      delete grid.dataset.measured;
    };
  }, [children, paired]);

  return (
    <div
      ref={layout}
      className={`reports-card-layout reports-${kind}`}
      data-compact={compact}
      data-paired={paired}
    >
      {children}
    </div>
  );
}

class GraphErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? (
      <p className="reports-card" role="status">
        El gráfico no se pudo cargar. Consultá los datos en la tabla.
      </p>
    ) : (
      this.props.children
    );
  }
}

const pageSize = 10;
const isNumber = (cell: ReportCell) =>
  typeof cell === "number" || /^(?:−?\$|Indeterminado$)/.test(cell);
const moneyCents = (value: string) => {
  const [integer, cents = "00"] = value
    .replaceAll(".", "")
    .replace("$", "")
    .replace("−", "-")
    .split(",");
  return BigInt(integer! + cents);
};
const compareCells = (
  left: ReportCell,
  right: ReportCell,
  numeric: boolean,
) => {
  if (typeof left === "number" && typeof right === "number")
    return left - right;
  if (
    numeric &&
    typeof left === "string" &&
    typeof right === "string" &&
    left.includes("$") &&
    right.includes("$")
  ) {
    const difference = moneyCents(left) - moneyCents(right);
    return difference < 0n ? -1 : difference > 0n ? 1 : 0;
  }
  return String(left).localeCompare(String(right), "es-AR", { numeric: true });
};

function ReportTableDownload({ path, title }: { path: string; title: string }) {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => () => active.current?.abort(), []);

  async function download() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(false);
    try {
      await downloadReportFile(
        path,
        `reinventarse-${reportSlug(title)}.xlsx`,
        reportWorkbookMime,
        controller.signal,
      );
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="button button--quiet"
        disabled={busy}
        onClick={() => void download()}
        aria-label={`Exportar tabla de ${title} en Excel`}
      >
        <AdministrativeIconView name="arrow-down" />
        {busy ? "Preparando…" : "Exportar tabla"}
      </button>
      {error && (
        <p className="reports-graph-status" role="alert">
          No se pudo descargar la tabla. Volvé a intentarlo.
        </p>
      )}
    </>
  );
}

function ReportDataTable({
  table,
  context,
  tableExportUrl,
}: {
  table: ReportTable;
  context: ReportPresentation;
  tableExportUrl?: string | undefined;
}) {
  const id = useId();
  const [page, setPage] = useState(0);
  const [supplier, setSupplier] = useState<EconomicSupplier | null>(null);
  const [sort, setSort] = useState<{ column: number; descending: boolean }>();
  const numberColumns = useMemo(
    () =>
      table.columns.map(
        (_, column) =>
          column > 0 && table.rows.some((row) => isNumber(row[column]!)),
      ),
    [table],
  );
  const rows = useMemo(() => {
    const visible =
      supplier && table.supplierIds
        ? table.rows.filter(
            (_, index) => table.supplierIds?.[index] === supplier.id,
          )
        : table.rows;
    if (!sort) return visible;
    return visible.toSorted(
      (left, right) =>
        (sort.descending ? -1 : 1) *
        compareCells(
          left[sort.column]!,
          right[sort.column]!,
          numberColumns[sort.column]!,
        ),
    );
  }, [table.rows, table.supplierIds, supplier, sort, numberColumns]);
  const lastPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const visible = rows.slice(
    currentPage * pageSize,
    (currentPage + 1) * pageSize,
  );
  const paginated = table.rows.length > pageSize;
  const canSort = table.supplierIds !== undefined || paginated;
  const xlsx = table.exportAs && tableExportUrl
    ? new URL(tableExportUrl, window.location.origin)
    : undefined;
  if (xlsx && sort) {
    const column = table.exportAs === "subcategories"
      ? sort.column === 0 ? "group" : "count"
      : String(sort.column);
    xlsx.searchParams.set("order", column + (sort.descending ? "-desc" : "-asc"));
  }
  if (xlsx && supplier) xlsx.searchParams.set("selectedSupplierId", supplier.id);
  function order(column: number) {
    setSort((previous) => ({
      column,
      descending:
        previous?.column === column
          ? !previous.descending
          : (numberColumns[column] ?? false),
    }));
    setPage(0);
  }
  function cells(row: ReportCell[]) {
    return row.map((cell, index) => {
      const content = typeof cell === "number" ? integer.format(cell) : cell;
      return index === 0 ? (
        <th key={index} scope="row" role="rowheader">
          <span>{content}</span>
        </th>
      ) : (
        <td
          key={index}
          role="cell"
          className={numberColumns[index] ? "reports-number" : undefined}
        >
          <span className="reports-mobile-column" aria-hidden="true">
            {table.columns[index]}
          </span>
          <span>{content}</span>
        </td>
      );
    });
  }
  return (
    <section className="reports-card reports-table-card">
      <div className="reports-table-header">
        <div className="reports-card-heading">
          <h3 id={id}>{table.title}</h3>
          {table.help && (
            <InfoTooltip label={"Sobre " + table.title}>
              {table.help}
            </InfoTooltip>
          )}
        </div>
        {context.canExport && rows.length > 0 &&
          (xlsx ? (
            <ReportTableDownload path={xlsx.pathname + xlsx.search} title={table.title} />
          ) : paginated && (
            <button
              type="button"
              className="button button--quiet"
              onClick={() => downloadReportTable(table, rows, context)}
              aria-label={"Exportar tabla de " + table.title}
            >
              <AdministrativeIconView name="arrow-down" /> Exportar tabla
            </button>
          ))}
      </div>
      {table.supplierIds && table.rows.length > 0 && (
        <div className="reports-table-controls">
          <div className="reports-table-supplier">
            <SuggestedAccountPicker
              id={id + "-search"}
              selectedSupplier={supplier}
              allowAll
              clearable
              showArchivedStatus={false}
              onChoose={(choice) => {
                setSupplier(choice);
                setPage(0);
              }}
            />
          </div>
          <div className="reports-table-mobile-sort">
            <label htmlFor={id + "-order"}>Ordenar por</label>
            <FilterDropdown
              id={id + "-order"}
              value={sort?.column ?? ""}
              onChange={(event) => {
                if (event.currentTarget.value === "") {
                  setSort(undefined);
                  setPage(0);
                } else order(Number(event.currentTarget.value));
              }}
            >
              <option value="">Orden del informe</option>
              {table.columns.map((column, index) => (
                <option key={column} value={index}>
                  {column}
                </option>
              ))}
            </FilterDropdown>
            {sort && (
              <button
                type="button"
                className="button button--quiet"
                onClick={() => order(sort.column)}
              >
                {sort.descending ? "Descendente" : "Ascendente"}
              </button>
            )}
          </div>
        </div>
      )}
      {visible.length > 0 ? (
        <div
          className="reports-table-scroll"
          role="region"
          aria-labelledby={id}
          tabIndex={0}
        >
          <table role="table" aria-labelledby={id}>
            <thead role="rowgroup">
              <tr role="row">
                {table.columns.map((column, i) => (
                  <th
                    key={column}
                    scope="col"
                    aria-sort={
                      sort?.column === i
                        ? sort.descending
                          ? "descending"
                          : "ascending"
                        : undefined
                    }
                    role="columnheader"
                    className={numberColumns[i] ? "reports-number" : undefined}
                  >
                    {canSort ? (
                      <button
                        className="reports-table-sort"
                        type="button"
                        onClick={() => order(i)}
                      >
                        {column}
                        <span aria-hidden="true">
                          {sort?.column === i
                            ? sort.descending
                              ? "↓"
                              : "↑"
                            : "↕"}
                        </span>
                      </button>
                    ) : (
                      column
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {visible.map((row, i) => (
                <tr role="row" key={i}>
                  {cells(row)}
                </tr>
              ))}
            </tbody>
            {table.total && (
              <tfoot role="rowgroup">
                <tr role="row">{cells(table.total)}</tr>
              </tfoot>
            )}
          </table>
        </div>
      ) : (
        <p role="status" className="reports-graph-status">
          {supplier
            ? "No hay coincidencias en esta tabla."
            : "Sin registros en este grupo."}
        </p>
      )}
      {rows.length > pageSize && (
        <div className="reports-table-controls reports-table-pagination">
          <span role="status">
            {integer.format(currentPage * pageSize + 1)}–
            {integer.format(currentPage * pageSize + visible.length)} de{" "}
            {integer.format(rows.length)} registros
          </span>
          <PageNavigation
            label={"Páginas de " + table.title}
            page={currentPage + 1}
            totalPages={lastPage + 1}
            onPrevious={
              currentPage > 0 ? () => setPage(currentPage - 1) : undefined
            }
            onNext={
              currentPage < lastPage
                ? () => setPage(currentPage + 1)
                : undefined
            }
          />
        </div>
      )}
    </section>
  );
}

export function ReportContent({
  model,
  tableExportUrl,
  icon,
  context,
  chartStyles,
  onChartStyleChange,
  catalogControls,
}: {
  model: ReportModel;
  tableExportUrl?: string | undefined;
  icon: AdministrativeIcon;
  context: ReportPresentation;
  chartStyles: ReadonlyMap<string, ChartStyle>;
  onChartStyleChange: (title: string, style: ChartStyle) => void;
  catalogControls?: {
    period: ReactNode;
    ranking: { top: number; onChange: (top: number) => void };
  } | undefined;
}) {
  const charts = model.charts
    .filter((chart) =>
      chart.showWhenEmpty ||
      (!model.empty &&
        (chart.points.length || chart.alternatives?.some((series) => series.points.length))),
    )
    .map((chart) => ({
      ...chart,
      wide: Boolean(
        chart.wide && (model.pairedCharts || catalogControls || !chart.chronological || chart.points.length > 10),
      ),
    }));
  const sharedRanking = catalogControls ? {
    ...catalogControls.ranking,
    plotHeight: rankingPlotHeight(Math.min(
      catalogControls.ranking.top,
      Math.max(0, ...charts.filter((chart) => chart.ranking).map((chart) => chart.points.length)),
    )),
  } : undefined;
  return (
    <>
      {model.summary.length > 0 && (
        <dl className="reports-metrics" data-count={model.summary.length}>
          {model.summary.map(
            ({ label, value, note, help, icon: metricIcon }) => (
              <div
                key={`${label}:${note ?? ""}`}
                className="reports-card reports-metric"
              >
                <dt>
                  {label}
                  {help && (
                    <ReportTooltip label={"Sobre " + label}>
                      {help}
                    </ReportTooltip>
                  )}
                </dt>
                <dd>
                  {value}
                  {note && <small>{note}</small>}
                </dd>
                <dd className="reports-metric__icon" aria-hidden="true">
                  <AdministrativeIconView name={metricIcon ?? icon} />
                </dd>
              </div>
            ),
          )}
        </dl>
      )}
      {model.note && (
        <div className="reports-note">
          <span aria-hidden="true">ⓘ</span>
          <p>{model.note}</p>
        </div>
      )}
      {model.empty && (
        <p className="reports-card reports-state" role="status">
          {model.emptyMessage ?? "No hay registros para los filtros aplicados."}
        </p>
      )}
      {charts.length > 0 && (
        <ReportCardLayout kind="charts" paired={Boolean(model.pairedCharts)}>
          {charts.map((chart) => (
            <div
              className="reports-card-slot"
              key={chart.title}
              data-wide={chart.wide}
            >
              <GraphErrorBoundary>
                <Suspense
                  fallback={
                    <p className="reports-card reports-state" role="status">
                      Cargando gráfico…
                    </p>
                  }
                >
                  <ReportGraph
                    {...chart}
                    context={context}
                    metrics={model.summary}
                    chosenStyle={chartStyles.get(chart.title)}
                    onStyleChange={onChartStyleChange}
                    headerActions={chart.chronological ? catalogControls?.period : undefined}
                    rankingControl={chart.ranking ? sharedRanking : undefined}
                  />
                </Suspense>
              </GraphErrorBoundary>
            </div>
          ))}
        </ReportCardLayout>
      )}
      {model.tables.length > 0 && (
        <ReportCardLayout kind="tables" compact={Boolean(model.compactTables)}>
          {model.tables.map((table) => (
            <div
              className="reports-card-slot"
              key={table.title}
              data-wide={table.wide ?? table.columns.length > 4}
            >
              <ReportDataTable
                table={table}
                context={context}
                tableExportUrl={tableExportUrl}
              />
            </div>
          ))}
        </ReportCardLayout>
      )}
    </>
  );
}
