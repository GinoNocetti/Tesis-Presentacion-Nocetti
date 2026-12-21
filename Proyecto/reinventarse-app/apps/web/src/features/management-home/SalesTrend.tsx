import { useMemo, useState } from "react";
import type { ManagementHome } from "@reinventarse/contracts";
import {
  formatArgentineMoney,
  wholeNumber,
} from "../../shared/ui/format-display.js";
import { ReportPlot } from "../f08/ReportGraph.js";
import { ReportGraphExpansion } from "../f08/ExpandedReportGraph.js";
import type { ChartSeries } from "../f08/report-model.js";

const ranges = [7, 15, 30] as const;
const chartTitle = "Importe diario de ventas vigentes";
const dayLabel = new Intl.DateTimeFormat("es-AR", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "UTC",
});
const longDay = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export function counted(count: number, singular: string, plural: string) {
  return `${wholeNumber.format(count)} ${count === 1 ? singular : plural}`;
}

export function SalesTrend({
  daily,
  loading,
}: {
  readonly daily?: ManagementHome["salesByDay"] | undefined;
  readonly loading: boolean;
}) {
  const [period, setPeriod] = useState<(typeof ranges)[number]>(7);
  const days = useMemo(() => daily?.slice(-period), [daily, period]);
  const series = useMemo<ChartSeries>(
    () => ({
      label: "Importe vendido",
      grouping: "Por día",
      unit: "ARS",
      points: (days ?? []).map(({ day, amount, count }) => ({
        label: dayLabel.format(new Date(day)),
        detail: `${longDay.format(new Date(day))} · ${counted(count, "venta", "ventas")}`,
        value: amount,
      })),
    }),
    [days],
  );
  const count = days?.reduce((sum, day) => sum + day.count, 0);
  const cents = days?.reduce(
    (sum, day) => sum + BigInt(day.amount.replace(".", "")),
    0n,
  );
  const amount =
    cents === undefined
      ? undefined
      : `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
  const periodLabel = days
    ? `${dayLabel.format(new Date(days[0]!.day))} al ${longDay.format(new Date(days.at(-1)!.day))}`
    : "";

  return (
    <section
      className="surface-card management-home__panel management-home__trend"
      aria-labelledby="home-sales-title"
    >
      <header className="management-home__section-header">
        <div>
          <h2 id="home-sales-title">Ventas</h2>
          {days && amount !== undefined && count !== undefined && (
            <div aria-live="polite">
              <strong className="management-home__period-total">
                {formatArgentineMoney(amount)}
              </strong>
              <p className="management-home__muted">
                {counted(count, "venta", "ventas")} · {periodLabel}
              </p>
            </div>
          )}
        </div>
        <div
          className="management-home__periods"
          role="group"
          aria-label="Período de ventas"
        >
          {ranges.map((days) => (
            <button
              type="button"
              className="f03-reception-tabs__button"
              key={days}
              aria-pressed={period === days}
              onClick={() => setPeriod(days)}
            >
              Últimos {days} días
            </button>
          ))}
        </div>
      </header>
      {loading ? (
        <p className="management-home__chart-state">
          Cargando evolución de ventas…
        </p>
      ) : days ? (
        <>
          {count === 0 && (
            <p className="management-home__muted">
              No hubo ventas vigentes en este período.
            </p>
          )}
          <ReportPlot
            style="area"
            series={series}
            points={series.points}
            title={chartTitle}
            height={220}
          />
          <div className="reports-chart__controls">
            <ReportGraphExpansion
              title={chartTitle}
              context={{
                report: "Inicio de Gestión",
                period: periodLabel,
                filters: [],
                canExport: true,
              }}
              series={series}
              points={series.points}
              ranking={false}
              chronological
              dailyGroupCount={Math.round(period / 7)}
              total={null}
              metrics={[]}
            >
              <div className="management-home__expanded-plot">
                <ReportPlot
                  style="area"
                  series={series}
                  points={series.points}
                  title={chartTitle}
                  expanded
                />
              </div>
            </ReportGraphExpansion>
          </div>
        </>
      ) : null}
    </section>
  );
}
