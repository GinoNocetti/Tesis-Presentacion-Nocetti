import type { ChartSeries, Point } from "./report-model.js";
import {
  formatValue,
  reportDifference,
  reportPercent,
} from "./report-presentation.js";

const caption = (point: Point) => point.detail ?? point.label;

function comparisonRows(points: Point[]) {
  const groups = new Set(points.map((point) => point.group));
  const primary = groups.has("Principal") ? "Principal" : "Período 1";
  const comparison = primary === "Principal" ? "Comparación" : "Período 2";
  if (groups.size !== 2 || !groups.has(primary) || !groups.has(comparison))
    return [];

  const rows = new Map<
    string,
    { label: string; first?: Point; second?: Point }
  >();
  for (const point of points) {
    const key = point.axisKey ?? point.label;
    const row = rows.get(key) ?? { label: key };
    if (point.group === primary) row.first = point;
    else row.second = point;
    rows.set(key, row);
  }
  return [...rows.values()];
}

export function ReportGraphDetail({
  points,
  series,
  ranking,
  chronological,
  dailyGroupCount,
  total,
}: {
  points: Point[];
  series: ChartSeries;
  ranking: boolean;
  chronological: boolean;
  dailyGroupCount?: number;
  total: number | null;
}) {
  const comparison = comparisonRows(points);
  const value = (point: Point) => formatValue(series.unit, point.value);
  if (comparison.length)
    return (
      <div
        className="reports-detail-scroll"
        tabIndex={0}
        role="region"
        aria-label="Valores de los períodos comparados"
      >
        <table className="reports-detail-table" role="table">
          <thead>
            <tr role="row">
              <th scope="col">Tramo o concepto</th>
              <th scope="col">Principal</th>
              <th scope="col">Comparado</th>
              <th scope="col">Diferencia</th>
              <th scope="col">Variación</th>
            </tr>
          </thead>
          <tbody>
            {comparison.map(({ label, first, second }) => {
              const difference =
                first && second
                  ? reportDifference(series.unit, first.value, second.value)
                  : undefined;
              const base = Number(second?.value);
              return (
                <tr key={label} role="row">
                  <th scope="row" role="rowheader">
                    {label}
                  </th>
                  {[first, second].map((point, index) => (
                    <td key={index} role="cell">
                      <span
                        className="reports-detail-cell-label"
                        aria-hidden="true"
                      >
                        {index === 0 ? "Principal" : "Comparado"}
                      </span>
                      {point ? (
                        <>
                          {point.detail && <small>{point.detail}</small>}
                          {value(point)}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                  ))}
                  <td role="cell">
                    <span
                      className="reports-detail-cell-label"
                      aria-hidden="true"
                    >
                      Diferencia
                    </span>
                    {difference === undefined
                      ? "—"
                      : formatValue(series.unit, difference)}
                  </td>
                  <td role="cell">
                    <span
                      className="reports-detail-cell-label"
                      aria-hidden="true"
                    >
                      Variación
                    </span>
                    {difference === undefined || base === 0 ? (
                      <span title="Sin base de comparación">—</span>
                    ) : (
                      reportPercent.format(Number(difference) / Math.abs(base))
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );

  if (ranking)
    return (
      <table className="reports-detail-table">
        <thead>
          <tr>
            <th scope="col">Puesto</th>
            <th scope="col">Referencia</th>
            <th scope="col">{series.label}</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point, index) => (
            <tr key={index}>
              <td>{index + 1}</td>
              <th scope="row">{caption(point)}</th>
              <td>{value(point)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );

  const daily =
    chronological &&
    (series.grouping === "Por día" || series.label.startsWith("Por día"));
  if (daily) {
    const days = new Map<string, Point[]>();
    for (const point of points) {
      const key = caption(point);
      days.set(key, [...(days.get(key) ?? []), point]);
    }
    const records = [...days.values()];
    const groups = Math.min(
      records.length,
      dailyGroupCount ?? Math.ceil(records.length / 7),
    );
    return (
      <div className="reports-detail-groups">
        {Array.from({ length: groups }, (_, index) => {
          const start = dailyGroupCount
            ? Math.floor((index * records.length) / groups)
            : index * 7;
          const end = dailyGroupCount
            ? Math.floor(((index + 1) * records.length) / groups)
            : start + 7;
          const block = records.slice(start, end);
          const first = block[0]![0]!;
          const last = block.at(-1)![0]!;
          return (
            <section className="reports-detail-group" key={caption(first)}>
              <h4>
                {first === last
                  ? first.label
                  : `${first.label} – ${last.label}`}
              </h4>
              <dl>
                {block.map((day) => (
                  <div key={caption(day[0]!)}>
                    <dt>{caption(day[0]!)}</dt>
                    {day.map((point, i) => (
                      <dd key={i}>
                        {point.group && <small>{point.group}</small>}{" "}
                        {value(point)}
                      </dd>
                    ))}
                  </div>
                ))}
              </dl>
            </section>
          );
        })}
      </div>
    );
  }

  return (
    <dl className="reports-detail-tiles">
      {points.map((point, index) => (
        <div key={index}>
          <dt>
            {total !== null && (
              <i
                className="reports-series-marker"
                aria-hidden="true"
                data-series={(index % 5) + 1}
              />
            )}
            {caption(point)}
            {point.group && <small>{point.group}</small>}
          </dt>
          <dd>
            {value(point)}
            {total && total > 0 ? (
              <small>{reportPercent.format(Number(point.value) / total)}</small>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function describeGraph(
  points: Point[],
  series: ChartSeries,
  ranking: boolean,
) {
  if (!points.length)
    return "El gráfico no tiene datos para el período y los filtros aplicados.";
  const comparison = comparisonRows(points).filter(
    (row) => row.first && row.second,
  );
  if (comparison.length) {
    const changes = comparison.map(({ label, first, second }) => ({
      label,
      difference: reportDifference(series.unit, first!.value, second!.value),
    }));
    const max = changes.reduce((best, row) =>
      Math.abs(Number(row.difference)) > Math.abs(Number(best.difference))
        ? row
        : best,
    );
    if (Number(max.difference) === 0)
      return "Los valores de los tramos comparables permanecieron iguales.";
    const ties = changes.filter(
      (row) =>
        Math.abs(Number(row.difference)) === Math.abs(Number(max.difference)),
    ).length;
    return ties > 1
      ? `${ties} tramos o conceptos comparten la mayor diferencia absoluta (${formatValue(series.unit, String(max.difference).replace(/^-/, ""))}).`
      : `La mayor diferencia se observa en ${max.label}, con ${formatValue(series.unit, max.difference)} entre el período principal y el comparado.`;
  }
  const max = points.reduce((best, point) =>
    Number(point.value) > Number(best.value) ? point : best,
  );
  const min = points.reduce((best, point) =>
    Number(point.value) < Number(best.value) ? point : best,
  );
  const tied = points.filter(
    (point) => Number(point.value) === Number(max.value),
  ).length;
  const name = (point: Point) =>
    [caption(point), point.group].filter(Boolean).join(" · ");
  if (Number(max.value) === Number(min.value))
    return `Todos los valores representados son de ${formatValue(series.unit, max.value)}.`;
  const leader =
    tied > 1
      ? `${tied} registros comparten el máximo de ${formatValue(series.unit, max.value)}.`
      : `El valor más alto corresponde a ${name(max)} (${formatValue(series.unit, max.value)}).`;
  return ranking
    ? leader
    : `${leader} El menor valor fue de ${formatValue(series.unit, min.value)}.`;
}
