import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  AdministrativeIconView,
  EditDialog,
} from "../../shared/ui/AdministrativeUi.js";
import type { ChartSeries, Metric, Point } from "./report-model.js";
import { describeGraph, ReportGraphDetail } from "./ReportGraphDetail.js";
import { type ReportPresentation } from "./report-presentation.js";
import "./reports.css";

export function ReportGraphExpandButton({
  title,
  placement,
  onExpand,
}: {
  title: string;
  placement: "heading" | "footer";
  onExpand: () => void;
}) {
  return (
      <button
        type="button"
        className="button button--quiet reports-expand-button"
        data-placement={placement}
        aria-haspopup="dialog"
        aria-label={"Ampliar gráfico: " + title}
        title={placement === "heading" ? "Ampliar gráfico" : undefined}
        onClick={onExpand}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path
            d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {placement === "footer" && "Ampliar gráfico"}
      </button>
  );
}

export function ReportGraphExpansion(
  props: Omit<ComponentProps<typeof ExpandedReportGraph>, "open" | "close">,
) {
  const [expanded, setExpanded] = useState<boolean>();
  return (
    <>
      <ReportGraphExpandButton
        title={props.title}
        placement="footer"
        onExpand={() => setExpanded(true)}
      />
      {expanded !== undefined && (
        <ExpandedReportGraph {...props} open={expanded} close={() => setExpanded(false)} />
      )}
    </>
  );
}

function printGraph({
  title,
  context,
  plot,
  detail,
  series,
  points,
  metrics,
  ranking,
}: {
  title: string;
  context: ReportPresentation;
  plot: SVGElement;
  detail: HTMLElement;
  series: ChartSeries;
  points: Point[];
  metrics: Metric[];
  ranking: boolean;
}) {
  const preview = window.open("", "_blank", "popup,width=900,height=760");
  if (!preview) return false;
  preview.opener = null;
  const doc = preview.document;
  doc.documentElement.lang = "es";
  doc.title = `Reinventarse · ${title}`;
  function add(tag: string, text: string) {
    const element = doc.createElement(tag);
    element.textContent = text;
    doc.body.append(element);
    return element;
  }
  const styles = doc.createElement("style");
  styles.textContent = `
    @page { size: A4; margin: 15mm; @bottom-right { content: counter(page) " / " counter(pages); font: 9pt system-ui; color: #58675f; } }
    body { font: 10pt/1.45 system-ui, sans-serif; color: #24332c; margin: 20px; print-color-adjust: exact; }
    h1, h2, h3, h4 { break-after: avoid; line-height: 1.2; margin: 0.6em 0 0.4em; }
    h1 { font-size: 24pt; } h2 { font-size: 13pt; } h3 { font-size: 11pt; }
    p { margin: .36em 0; } small { display: block; color: #58675f; }
    button { padding: 8px 14px; border: 1px solid #244c3b; border-radius: 7px; background: #244c3b; color: #fff; font: inherit; cursor: pointer; }
    .report-print-brand { color: #244c3b; border-bottom: 2px solid #244c3b; padding-bottom: 6px; font-weight: 700; }
    .chart { margin: 12px 0; break-inside: avoid; }
    .chart svg { display: block; position: static !important; width: 100%; height: auto; max-height: 135mm; }
    .reports-detail-tiles, .reports-detail-groups { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 8px; }
    dl { margin: 0; } dl div, section { break-inside: avoid; } dt { color: #244c3b; } dd { margin: 0 0 4px; font-weight: 650; }
    .reports-detail-group dl > div { display: grid; grid-template-columns: minmax(0,1fr) auto; column-gap: 5px; border-bottom: 1px solid #d8ded8; padding: 2px 0; }
    .reports-detail-group dd { grid-column: 2; text-align: right; margin: 0; }
    .reports-series-marker { display: inline-block; width: 7px; height: 7px; border-radius: 2px; margin-inline-end: 5px; }
    table { border-collapse: collapse; width: 100%; } th, td { text-align: left; padding: 4px; border-bottom: 1px solid #d8ded8; }
    td { text-align: right; } thead { background: #e5eee8; display: table-header-group; } tr { break-inside: avoid; }
    .reports-detail-cell-label { display: none; }
    @media print { body { margin: 0; } button { display: none; } }
  `;
  doc.head.append(styles);
  const button = add("button", "Imprimir o guardar como PDF");
  button.addEventListener("click", () => preview.print());
  add("p", `Reinventarse · ${context.report}`).className = "report-print-brand";
  add("h1", title);
  add(
    "p",
    "Generado el " +
      new Intl.DateTimeFormat("es-AR", {
        dateStyle: "long",
        timeStyle: "short",
        timeZone: "America/Argentina/Cordoba",
      }).format(new Date()),
  );
  if (context.period) add("p", `Período: ${context.period}`);
  for (const filter of context.filters) add("p", filter);
  add(
    "p",
    [series.label, series.grouping, series.unit].filter(Boolean).join(" · "),
  );
  const cloned = doc.importNode(plot, true);
  cloned.removeAttribute("style");
  const { width, height } = plot.getBoundingClientRect();
  if (!cloned.hasAttribute("viewBox"))
    cloned.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const figure = add("figure", "");
  figure.className = "chart";
  figure.append(cloned);
  add("h2", "Lectura del gráfico");
  add("p", describeGraph(points, series, ranking));
  if (metrics.length) {
    add("h2", "Indicadores del informe");
    for (const metric of metrics)
      add(
        "p",
        `${metric.label}: ${metric.value}${metric.note ? ` · ${metric.note}` : ""}`,
      );
  }
  add("h2", "Valores representados");
  const detailCopy = doc.importNode(detail, true);
  const palette = getComputedStyle(plot);
  for (const marker of detailCopy.querySelectorAll<HTMLElement>(
    ".reports-series-marker",
  )) {
    marker.style.backgroundColor = palette
      .getPropertyValue(`--reports-series-${marker.dataset.series}`)
      .trim();
  }
  doc.body.append(detailCopy);
  preview.focus();
  return true;
}

export function ExpandedReportGraph({
  open,
  close,
  title,
  context,
  series,
  points,
  ranking,
  chronological,
  dailyGroupCount,
  total,
  metrics,
  children,
}: {
  open: boolean;
  close: () => void;
  title: string;
  context: ReportPresentation;
  series: ChartSeries;
  points: Point[];
  ranking: boolean;
  chronological: boolean;
  dailyGroupCount?: number;
  total: number | null;
  metrics: Metric[];
  children: ReactNode;
}) {
  const plot = useRef<HTMLDivElement>(null);
  const values = useRef<HTMLDivElement>(null);
  const [printFailed, setPrintFailed] = useState(false);
  function exportPdf() {
    const svg = plot.current?.querySelector<SVGElement>(
      ".reports-chart__body svg",
    );
    if (!svg || !values.current) {
      setPrintFailed(true);
      return;
    }
    try {
      setPrintFailed(
        !printGraph({
          title,
          context,
          plot: svg,
          detail: values.current,
          series,
          points,
          metrics,
          ranking,
        }),
      );
    } catch {
      setPrintFailed(true);
    }
  }

  return createPortal(
    <div className="reports-expanded-portal">
      <EditDialog
        open={open}
        onRequestClose={() => {
          setPrintFailed(false);
          close();
        }}
        title={title}
        centered
        closeLabel="Cerrar gráfico ampliado"
        {...(context.period ? { description: context.period } : {})}
      >
        <div className="reports-expanded-content">
          <div className="reports-expanded-meta">
            <p>
              {[series.label, series.grouping, series.unit]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {context.canExport && (
              <button
                className="button button--quiet"
                type="button"
                onClick={exportPdf}
              >
                <AdministrativeIconView name="arrow-down" /> Exportar PDF
              </button>
            )}
          </div>
          {context.filters.length > 0 && (
            <p className="reports-expanded-filters">
              {context.filters.join(" · ")}
            </p>
          )}
          {printFailed && (
            <p className="reports-graph-status" role="alert">
              No se pudo preparar el PDF. Esperá a que cargue el gráfico y
              permití la ventana de impresión.
            </p>
          )}
          <div ref={plot}>{children}</div>
          <h3>Valores representados</h3>
          <div ref={values}>
            <ReportGraphDetail
              points={points}
              series={series}
              ranking={ranking}
              chronological={chronological}
              {...(dailyGroupCount === undefined ? {} : { dailyGroupCount })}
              total={total}
            />
          </div>
        </div>
      </EditDialog>
    </div>,
    document.body,
  );
}
