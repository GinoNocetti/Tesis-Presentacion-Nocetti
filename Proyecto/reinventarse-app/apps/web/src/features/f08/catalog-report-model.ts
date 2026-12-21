import type { CatalogAnalytics } from "@reinventarse/contracts";
import {
  integer,
  periodLabel,
  reportDate,
  timelinePoints,
  type ReportModel,
} from "./report-model.js";

const decimal = new Intl.NumberFormat("es-AR", {
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});
const signedInteger = new Intl.NumberFormat("es-AR", {
  signDisplay: "exceptZero",
});
const signedDecimal = new Intl.NumberFormat("es-AR", {
  signDisplay: "exceptZero",
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});

export const catalogItemShare = new Intl.NumberFormat("es-AR", {
  style: "percent",
  maximumFractionDigits: 2,
});

export function catalogModel(data: CatalogAnalytics): ReportModel | null {
  if (data.status !== "ready" || data.visits === null || data.views === null)
    return null;
  const { visits, views } = data;
  const average = visits > 0 ? views / visits : null;
  const previous =
    data.previous && (data.previous.visits > 0 || data.previous.views > 0)
      ? data.previous
      : null;
  const previousAverage =
    previous && previous.visits > 0 ? previous.views / previous.visits : null;
  const difference = (
    value: number,
    prior: number,
    format: Intl.NumberFormat,
  ) => `${format.format(value - prior)} vs. período anterior`;
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Argentina/Cordoba",
  }).format(new Date(data.readAt ?? Date.now()));
  const period = { from: data.from, to: data.to > today ? today : data.to };
  const days =
    (Date.parse(period.to) - Date.parse(period.from)) / 86_400_000 + 1;
  const grain =
    days <= 45
      ? "day"
      : days <= 140
        ? "week"
        : days <= 1_095
          ? "month"
          : "year";
  const timeline = { grain, points: data.timeline } as const;
  const chartPoints = data.items.map((item) => ({
    label: item.label ?? `ID ${item.id.slice(0, 8)}…`,
    detail: item.label ?? `Prenda sin identificar · ${item.id}`,
    value: item.views,
    axisKey: item.id,
  }));
  const available = chartPoints.filter(
    (_, index) => data.items[index]?.inventoryStatus === "available",
  );
  return {
    period: periodLabel(data),
    summary: [
      {
        label: "Visitas al catálogo",
        value: integer.format(visits),
        icon: "view",
        help: "Cuenta sesiones medidas. Una sesión puede incluir varias vistas de prendas.",
        ...(previous
          ? { note: difference(visits, previous.visits, signedInteger) }
          : {}),
      },
      {
        label: "Vistas de prendas",
        value: integer.format(views),
        icon: "tag",
        help: "Cuenta las veces que se consultaron prendas durante el período medido.",
        ...(previous
          ? { note: difference(views, previous.views, signedInteger) }
          : {}),
      },
      {
        label: "Vistas de prendas por visita",
        value: average === null ? "Sin visitas" : decimal.format(average),
        icon: "layers",
        help: "Promedio de vistas de prendas por sesión medida en el período. Se calcula dividiendo las vistas por las visitas.",
        ...(average !== null && previousAverage !== null
          ? { note: difference(average, previousAverage, signedDecimal) }
          : {}),
      },
    ],
    tables: [],
    charts: [
      {
        title: "Evolución de la actividad del catálogo",
        label: "Actividad",
        help: "Muestra las visitas al catálogo y las vistas de prendas juntas. Los períodos recientes pueden recibir mediciones después de la consulta.",
        unit: "conteo",
        styles: ["line"],
        chronological: true,
        wide: true,
        showWhenEmpty: true,
        points: [
          ...timelinePoints(
            period,
            timeline,
            "conteo",
            (day) => day.visits,
            "Visitas al catálogo",
          ),
          ...timelinePoints(
            period,
            timeline,
            "conteo",
            (day) => day.views,
            "Vistas de prendas",
          ),
        ],
      },
      {
        title: "Categorías más consultadas",
        label: "Vistas",
        help: "Agrupa las vistas por la categoría actual de cada prenda. Las vistas sin categoría o sin relación con el inventario se muestran por separado.",
        unit: "vistas",
        styles: ["ranking"],
        ranking: true,
        points: data.categories.map((category) => ({
          label: category.label,
          value: category.views,
        })),
      },
      {
        title: "Prendas más consultadas",
        label: "Vistas",
        help: "Ordena las prendas por cantidad de vistas. El alcance que elijas se aplica a los tres rankings del catálogo.",
        unit: "vistas",
        styles: ["ranking"],
        ranking: true,
        points: chartPoints,
      },
      {
        title: "Prendas más consultadas todavía disponibles",
        label: "Vistas",
        help: "Incluye prendas consultadas en el período que figuran como disponibles en el inventario actual.",
        unit: "vistas",
        styles: ["ranking"],
        ranking: available.length > 0,
        showWhenEmpty: visits > 0 || views > 0,
        points: available,
      },
    ],
    empty: visits === 0 && views === 0,
    emptyMessage: "No se registró actividad del catálogo en este período.",
    note: [
      "Las visitas representan sesiones medidas. Google Analytics puede incorporar mediciones después de la consulta.",
      previous
        ? `La variación compara con el período del ${reportDate(previous.from)} al ${reportDate(previous.to)}.`
        : "",
      data.itemsTruncated
        ? "Algunas vistas de Google Analytics no incluyen un ID de prenda reconocible."
        : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}
