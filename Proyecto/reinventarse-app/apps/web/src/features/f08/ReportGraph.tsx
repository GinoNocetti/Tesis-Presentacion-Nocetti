import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { init, use as registerCharts, type ComposeOption } from "echarts/core";
import {
  BarChart,
  LineChart,
  PieChart,
  type BarSeriesOption,
  type LineSeriesOption,
  type PieSeriesOption,
} from "echarts/charts";
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  type AriaComponentOption,
  type GridComponentOption,
  type LegendComponentOption,
  type TooltipComponentOption,
} from "echarts/components";
import { SVGRenderer } from "echarts/renderers";
import { ReportTooltip } from "./ReportTooltip.js";
import {
  integer,
  rankingPlotHeight,
  type ChartSeries,
  type ChartStyle,
  type Metric,
  type Point,
  type ReportChart,
} from "./report-model.js";
import { ExpandedReportGraph, ReportGraphExpandButton } from "./ExpandedReportGraph.js";
import {
  formatValue,
  reportPercent,
  type ReportPresentation,
} from "./report-presentation.js";

registerCharts([
  BarChart,
  LineChart,
  PieChart,
  AriaComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  SVGRenderer,
]);

type ChartOptions = ComposeOption<
  | BarSeriesOption
  | LineSeriesOption
  | PieSeriesOption
  | AriaComponentOption
  | GridComponentOption
  | LegendComponentOption
  | TooltipComponentOption
>;

const labels: Record<ChartStyle, string> = {
  columns: "Columnas",
  ranking: "Horizontales",
  ring: "Anillo",
  line: "Línea",
  area: "Área",
  stacked: "Columnas apiladas",
  "stacked-bars": "Barras apiladas",
};

function ChartSelect({ children, ...props }: ComponentProps<"select">) {
  return (
    <span className="reports-chart__select">
      <FilterDropdown {...props}>{children}</FilterDropdown>
      <select
        className="reports-chart__select-size"
        aria-hidden="true"
        disabled
      >
        {children}
      </select>
    </span>
  );
}

const defaultLimit = 8;
const compactMoney = new Intl.NumberFormat("es-AR", {
  notation: "compact",
  maximumFractionDigits: 1,
});
function percentage(share: number) {
  return share > 0 && share < 0.001
    ? "Menos del 0,1 %"
    : reportPercent.format(share);
}

function totalValue(points: Point[], unit: ChartSeries["unit"]) {
  if (unit !== "ARS")
    return points.reduce((sum, point) => sum + Number(point.value), 0);
  const minor = points.reduce(
    (sum, point) => sum + BigInt(String(point.value).replace(".", "")),
    0n,
  );
  const absolute = minor < 0n ? -minor : minor;
  return (
    (minor < 0n ? "-" : "") +
    absolute / 100n +
    "." +
    String(absolute % 100n).padStart(2, "0")
  );
}

function chartOptions(
  node: HTMLDivElement,
  style: ChartStyle,
  series: ChartSeries,
  points: Point[],
  title: string,
  motion: boolean,
  expanded: boolean,
): ChartOptions {
  const theme = getComputedStyle(node);
  const color = (token: string) => theme.getPropertyValue(token).trim();
  const muted = color("--color-text-muted");
  const availableColors = [1, 2, 3, 4, 5].map((number) =>
    color("--reports-series-" + number),
  );
  const primaryColor = availableColors[0]!;
  const comparisonColor = availableColors[1]!;
  const outgoingColor = availableColors[3]!;
  function seriesColor(label: string) {
    if (
      label === "Principal" ||
      label === "Período 1" ||
      label === "Ingresos" ||
      label.startsWith("Ingresos por")
    )
      return primaryColor;
    if (label === "Comparación" || label === "Período 2")
      return comparisonColor;
    if (label === "Egresos" || label.startsWith("Egresos por"))
      return outgoingColor;
    return undefined;
  }
  const axisLine = { lineStyle: { color: color("--color-border-subtle") } };
  const ringTotal =
    style === "ring"
      ? points.reduce((sum, point) => sum + Number(point.value), 0)
      : 0;
  const text = document.createElement("canvas").getContext("2d");
  if (text) text.font = `12px ${theme.fontFamily}`;
  const measure = (value: string) =>
    text?.measureText(value).width ?? value.length * 7;
  function wrap(label: string, limit: number, maxLines: number) {
    const lines: string[] = [];
    for (const word of label.split(/\s+/)) {
      const last = lines.at(-1);
      if (last && measure(last + " " + word) <= limit)
        lines[lines.length - 1] = last + " " + word;
      else lines.push(word);
    }
    return lines
      .slice(0, maxLines)
      .map((line, index) => {
        if (
          measure(line) <= limit &&
          (index !== maxLines - 1 || lines.length <= maxLines)
        )
          return line;
        const characters = [...line];
        while (characters.length && measure(characters.join("") + "…") > limit)
          characters.pop();
        return characters.join("") + "…";
      })
      .join("\n");
  }
  const base: ChartOptions = {
    color: availableColors,
    textStyle: { fontFamily: theme.fontFamily, fontSize: 12, color: muted },
    animation: motion,
    animationDuration: 230,
    animationDurationUpdate: 160,
    aria: {
      enabled: true,
      label: {
        description:
          title + ". Los valores exactos se pueden consultar junto al gráfico.",
      },
    },
    tooltip: {
      trigger: "item",
      renderMode: "richText",
      confine: true,
      backgroundColor: color("--color-surface-inverse"),
      borderWidth: 0,
      textStyle: {
        color: color("--color-text-inverse"),
        fontFamily: theme.fontFamily,
      },
      padding: [8, 11],
      formatter: (event) => {
        if (Array.isArray(event)) return "";
        const data = event.data as
          { caption?: string; raw?: Point["value"] } | undefined;
        if (data?.raw === undefined) return "";
        const value = formatValue(series.unit, data.raw);
        const caption = wrap(
          data.caption ?? "",
          Math.min(300, node.clientWidth - 30),
          4,
        );
        return [
          caption,
          series.unit === "conteo"
            ? value
            : `${series.label} · ${value}${series.unit === "ARS" ? "" : " " + series.unit}`,
          ringTotal > 0 ? percentage(Number(data.raw) / ringTotal) : "",
        ]
          .filter(Boolean)
          .join("\n");
      },
    },
  };
  const datum = (point: Point) => ({
    name: point.group ? point.label + " · " + point.group : point.label,
    caption: point.group
      ? `${point.detail ?? point.label} · ${point.group}`
      : (point.detail ?? point.label),
    value: Number(point.value),
    raw: point.value,
    ...(!point.group && style !== "ring" && seriesColor(point.label)
      ? { itemStyle: { color: seriesColor(point.label)! } }
      : {}),
  });
  if (style === "ring") {
    return {
      ...base,
      series: [
        {
          type: "pie",
          radius: ["62%", "91%"],
          showEmptyCircle: true,
          emptyCircleStyle: { color: color("--color-border-subtle") },
          avoidLabelOverlap: true,
          label: { show: false },
          labelLine: { show: false },
          itemStyle: {
            borderColor: color("--color-surface"),
            borderWidth: 2,
            borderRadius: 4,
          },
          data: ringTotal > 0 ? points.map(datum) : [],
        },
      ],
    };
  }

  const stacked = style === "stacked" || style === "stacked-bars";
  const horizontal = style === "ranking" || style === "stacked-bars";
  const width = node.clientWidth;
  const grouped =
    (stacked || !horizontal) && points.some((point) => point.group);
  const categoryLabels = grouped
    ? [...new Set(points.map((point) => point.axisKey ?? point.label))]
    : points.map((point) => point.axisKey ?? datum(point).name);
  const shortLabels = new Map(
    points
      .filter((point) => point.axisKey && !point.group)
      .map((point) => [point.axisKey!, point.label]),
  );
  const longestLabel = Math.max(
    ...categoryLabels.map((label) => measure(shortLabels.get(label) ?? label)),
    0,
  );
  const left = horizontal
    ? Math.ceil(
        Math.min(
          longestLabel + 13,
          width * (expanded ? 0.38 : 0.32),
          expanded ? 250 : 156,
        ),
      )
    : 62;
  const groupLabels = grouped
    ? [
        ...new Set(
          points.flatMap((point) => (point.group ? [point.group] : [])),
        ),
      ]
    : [];
  const categoryAxis = {
    type: "category" as const,
    data: categoryLabels,
    inverse: horizontal,
    axisLine,
    axisTick: { show: false },
    axisLabel: {
      color: muted,
      interval:
        horizontal || categoryLabels.length <= 8 ? 0 : ("auto" as const),
      ...(horizontal ? {} : { overflow: "truncate" as const }),
      formatter: (value: string) => {
        const label = shortLabels.get(value) ?? value;
        if (!horizontal && width < 530 && /^Tramo \d+$/.test(label))
          return label.slice(6);
        return horizontal ? wrap(label, left - 12, expanded ? 3 : 2) : label;
      },
      hideOverlap: !horizontal,
      width: horizontal
        ? left - 12
        : Math.max(
            42,
            Math.floor(
              (width - left - 22) / Math.max(1, categoryLabels.length),
            ) - 8,
          ),
      lineHeight: 14,
    },
  };
  const valueAxis = {
    type: "value" as const,
    minInterval: series.unit === "ARS" ? 0.01 : 1,
    splitNumber: horizontal && width < 340 ? 3 : 5,
    axisLabel: {
      color: muted,
      hideOverlap: true,
      formatter: (value: number) =>
        series.unit === "ARS"
          ? "$ " + compactMoney.format(value)
          : integer.format(value),
    },
    splitLine: {
      lineStyle: {
        color: color("--color-border-subtle"),
        type: "dashed" as const,
      },
    },
  };
  const bar = (
    data: (ReturnType<typeof datum> | null)[],
    name?: string,
  ): BarSeriesOption => ({
    ...(name ? { name } : {}),
    type: "bar",
    ...(stacked ? { stack: "composition" } : {}),
    barMaxWidth: horizontal ? 16 : 34,
    itemStyle: {
      borderRadius: 5,
      ...(seriesColor(name ?? series.label)
        ? { color: seriesColor(name ?? series.label)! }
        : {}),
    },
    data,
  });
  const line = (
    data: (ReturnType<typeof datum> | null)[],
    name?: string,
  ): LineSeriesOption => ({
    ...(name ? { name } : {}),
    type: "line",
    smooth: false,
    symbolSize: 7,
    lineStyle: {
      width: 2,
      ...(name && seriesColor(name) ? { color: seriesColor(name)! } : {}),
    },
    ...(name && seriesColor(name)
      ? { itemStyle: { color: seriesColor(name)! } }
      : {}),
    ...(style === "area"
      ? {
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: color("--reports-series-area") },
                { offset: 1, color: color("--color-surface") },
              ],
            },
          },
        }
      : {}),
    data,
  });
  const pointsByCategory = new Map(
    points.map((point) => [
      `${point.group ?? ""}\u0000${point.axisKey ?? point.label}`,
      point,
    ]),
  );
  const plot = style === "line" || style === "area" ? line : bar;
  const groupedSeries = groupLabels.map((group) =>
    plot(
      categoryLabels.map((label) => {
        const point = pointsByCategory.get(`${group}\u0000${label}`);
        return point ? datum(point) : null;
      }),
      group,
    ),
  );
  return {
    ...base,
    grid: {
      left,
      right: 16,
      top: horizontal ? (grouped ? 30 : 10) : 30,
      bottom: horizontal ? 24 : 33,
    },
    ...(grouped
      ? {
          legend: {
            type: "scroll",
            top: 0,
            itemWidth: 12,
            textStyle: { color: muted, fontSize: 11 },
            data: groupLabels,
          },
        }
      : {}),
    xAxis: horizontal ? valueAxis : categoryAxis,
    yAxis: horizontal ? categoryAxis : valueAxis,
    series: grouped ? groupedSeries : [plot(points.map(datum))],
  };
}

export function ReportPlot({
  style,
  series,
  points,
  title,
  expanded = false,
  height,
}: {
  style: ChartStyle;
  series: ChartSeries;
  points: Point[];
  title: string;
  expanded?: boolean;
  height?: number;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    let chart: ReturnType<typeof init> | undefined;
    let lastWidth = 0;
    let lastHeight = 0;
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    function draw() {
      if (!node || !node.clientWidth || !node.clientHeight) return;
      try {
        const first = !chart;
        chart ??= init(node, undefined, { renderer: "svg" });
        if (
          lastWidth !== node.clientWidth ||
          lastHeight !== node.clientHeight
        ) {
          lastWidth = node.clientWidth;
          lastHeight = node.clientHeight;
          chart.resize();
        }
        chart.setOption(
          chartOptions(
            node,
            style,
            series,
            points,
            title,
            first && !motion?.matches,
            expanded,
          ),
        );
      } catch {
        chart?.dispose();
        observer?.disconnect();
        setFailed(true);
      }
    }
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(draw)
        : undefined;
    observer?.observe(node);
    if (!observer) window.addEventListener("resize", draw);
    const frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      if (!observer) window.removeEventListener("resize", draw);
      chart?.dispose();
    };
  }, [points, series, style, title, expanded]);

  return failed ? (
    <p role="status" className="reports-graph-status">
      El gráfico no se pudo mostrar. Podés consultar sus valores en la vista
      ampliada.
    </p>
  ) : (
    <div
      ref={container}
      className="reports-chart__body"
      style={{
        height:
          height ?? (style === "stacked-bars"
            ? expanded
              ? 155
              : 106
            : style === "ranking"
              ? rankingPlotHeight(points.length, expanded)
              : style === "ring"
                ? expanded
                  ? 224
                  : 126
                : expanded
                  ? 320
                  : 185),
      }}
    />
  );
}

export default function ReportGraph({
  title,
  help,
  styles,
  alternatives,
  ranking,
  chronological,
  comparesPeriodTotals,
  showEmptyRing,
  label,
  grouping,
  metricLabel,
  controlsLayout,
  wideMetricControl,
  unit,
  points,
  context,
  metrics,
  chosenStyle,
  onStyleChange,
  headerActions,
  rankingControl,
}: ReportChart & {
  context: ReportPresentation;
  metrics: Metric[];
  chosenStyle: ChartStyle | undefined;
  onStyleChange: (title: string, style: ChartStyle) => void;
  headerActions?: ReactNode;
  rankingControl?: {
    top: number;
    onChange: (top: number) => void;
    plotHeight: number;
  } | undefined;
}) {
  const [expanded, setExpanded] = useState<boolean>();
  const [localTop, setLocalTop] = useState(5);
  const top = rankingControl?.top ?? localTop;
  const setTop = rankingControl?.onChange ?? setLocalTop;
  const [metric, setMetric] = useState("");
  const [grain, setGrain] = useState("");
  const selections = useMemo<ChartSeries[]>(
    () => [
      { label, unit, points, ...(grouping ? { grouping } : {}) },
      ...(alternatives ?? []),
    ],
    [label, unit, points, grouping, alternatives],
  );
  const groupings = [
    ...new Set(
      selections.flatMap((choice) =>
        choice.grouping ? [choice.grouping] : [],
      ),
    ),
  ];
  const activeGrouping = groupings.includes(grain) ? grain : groupings[0];
  const variants = activeGrouping
    ? selections.filter((choice) => choice.grouping === activeGrouping)
    : selections;
  const selected =
    variants.find((choice) => choice.label === metric) ?? variants[0]!;
  const supportsRing =
    selected.points.every((point) => Number(point.value) >= 0) &&
    (showEmptyRing || selected.points.some((point) => Number(point.value) > 0));
  const chartStyles = (styles ?? ["ranking"]).filter(
    (style) => style !== "ring" || supportsRing,
  );
  const availableStyles: ChartStyle[] = chartStyles.length
    ? chartStyles
    : ["ranking"];
  const preferredStyle = ranking ? "ranking" : "columns";
  const style =
    chosenStyle && availableStyles.includes(chosenStyle)
      ? chosenStyle
      : (availableStyles.find((option) => option === preferredStyle) ??
        availableStyles[0]!);
  const ring = style === "ring";
  const limit = ranking
    ? top
    : chronological
      ? selected.points.length
      : defaultLimit;
  const display = useMemo(() => {
    const visible = selected.points.slice(0, limit);
    if (ring && selected.points.length > limit) {
      visible[limit - 1] = {
        label: "Otros grupos",
        value: totalValue(selected.points.slice(limit - 1), selected.unit),
      };
    }
    return visible;
  }, [selected, limit, ring]);
  const total = ring ? totalValue(selected.points, selected.unit) : null;
  const legend = (
    <ul className="reports-plot-values reports-plot-values--legend">
      {display.map((point, index) => (
        <li key={index}>
          {ring && (
            <i
              className="reports-series-marker"
              aria-hidden="true"
              data-series={(index % 5) + 1}
            />
          )}
          <span>
            {point.detail ?? point.label}
            {point.group ? " · " + point.group : ""}
          </span>
          <strong>
            {formatValue(selected.unit, point.value)}
            {total !== null &&
              Number(total) > 0 &&
              " · " + percentage(Number(point.value) / Number(total))}
          </strong>
        </li>
      ))}
    </ul>
  );
  const hasData = selected.points.length > 0;
  const comparesComposition =
    style === "stacked-bars" &&
    display.some((point) => point.axisKey === "Principal") &&
    display.some((point) => point.axisKey === "Comparación");
  const detailPoints = comparesComposition
    ? display.map((point) => ({
        ...point,
        axisKey: point.group!,
        group: point.axisKey!,
      }))
    : comparesPeriodTotals && display.length === 2
      ? display.map((point, index) => ({
          ...point,
          axisKey: "Total del período",
          group: index === 0 ? "Principal" : "Comparación",
        }))
      : display;
  const graphic = (large = false) => (
    <div className={ring ? "reports-chart__ring-layout" : undefined}>
      <div className={ring ? "reports-chart__ring" : undefined}>
        <ReportPlot
          key={style}
          style={style}
          series={selected}
          points={display}
          title={title}
          expanded={large}
          {...(!large && rankingControl ? { height: rankingControl.plotHeight } : {})}
        />
        {total !== null && (
          <span className="reports-chart__center">
            <strong>{formatValue(selected.unit, total)}</strong>
            <small>
              {Number(total) === 0
                ? "Sin importes"
                : selected.unit === "ARS"
                  ? "Total"
                  : selected.unit}
            </small>
          </span>
        )}
      </div>
      {ring && !large && legend}
    </div>
  );
  const heading = (
    <div className="reports-card-heading reports-chart__heading">
      <h3>{title}</h3>
      <ReportTooltip label={"Sobre " + title}>{help}</ReportTooltip>
    </div>
  );
  return (
    <section className="reports-card reports-chart">
      <div className="reports-chart__header">
        {headerActions ? (
          <div className="reports-chart__header-actions">
            {heading}
            {headerActions}
          </div>
        ) : heading}
        {hasData && (
          <ReportGraphExpandButton
            title={title}
            placement="heading"
            onExpand={() => setExpanded(true)}
          />
        )}
      </div>
      {hasData ? (
        graphic()
      ) : (
        <p className="reports-graph-status" role="status">
          Sin datos para graficar.
        </p>
      )}
      <div
        className="reports-chart__controls"
        data-layout={controlsLayout}
        data-wide-metric-control={wideMetricControl || undefined}
      >
        {ranking && (
          <label className="reports-chart__ranking-control">
            <span>Alcance</span>
            <FilterDropdown
              className="reports-chart__ranking-select"
              aria-label={"Alcance de " + title}
              value={top}
              onChange={(event) => setTop(Number(event.currentTarget.value))}
            >
              {[5, 10, 20].map((value) => (
                <option key={value} value={value}>
                  Top {value}
                </option>
              ))}
            </FilterDropdown>
          </label>
        )}
        {variants.length > 1 && (
          <label>
            <span>{metricLabel ?? "Indicador"}</span>
            <ChartSelect
              aria-label={"Dato de " + title}
              value={selected.label}
              onChange={(event) => setMetric(event.currentTarget.value)}
            >
              {variants.map((choice) => (
                <option key={choice.label} value={choice.label}>
                  {choice.label}
                </option>
              ))}
            </ChartSelect>
          </label>
        )}
        {groupings.length > 1 && (
          <label>
            <span>Agrupación</span>
            <ChartSelect
              aria-label={"Agrupación de " + title}
              value={activeGrouping}
              onChange={(event) => setGrain(event.currentTarget.value)}
            >
              {groupings.map((choice) => (
                <option key={choice} value={choice}>
                  {choice}
                </option>
              ))}
            </ChartSelect>
          </label>
        )}
        {availableStyles.length > 1 && (
          <label>
            <span>Gráfico</span>
            <ChartSelect
              aria-label={"Tipo de gráfico de " + title}
              value={style}
              onChange={(event) =>
                onStyleChange(title, event.currentTarget.value as ChartStyle)
              }
            >
              {availableStyles.map((choice) => (
                <option key={choice} value={choice}>
                  {labels[choice]}
                </option>
              ))}
            </ChartSelect>
          </label>
        )}
        {hasData && (
          <ReportGraphExpandButton
            title={title}
            placement="footer"
            onExpand={() => setExpanded(true)}
          />
        )}
      </div>
      {hasData && selected.points.length > limit && (
        <p className="reports-chart__note">
          {ring
            ? "Los grupos menores se reúnen en «Otros grupos»."
            : "El gráfico muestra los primeros " + limit + " resultados."}{" "}
          La tabla conserva el detalle.
        </p>
      )}
      {hasData && expanded !== undefined && (
        <ExpandedReportGraph
          open={expanded}
          close={() => setExpanded(false)}
          title={title}
          context={context}
          series={selected}
          points={detailPoints}
          ranking={ranking ?? false}
          chronological={chronological ?? false}
          total={total === null ? null : Number(total)}
          metrics={metrics}
        >
          {graphic(true)}
        </ExpandedReportGraph>
      )}
    </section>
  );
}
