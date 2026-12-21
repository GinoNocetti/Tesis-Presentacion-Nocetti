import type {
  ReportKind,
  ReportPeriod,
  ReportResult,
} from "@reinventarse/contracts";

import {
  formatArgentineMoney,
  wholeNumber,
} from "../../shared/ui/format-display.js";
import type { AdministrativeIcon } from "../../shared/ui/AdministrativeUi.js";

export type Metric = {
  label: string;
  value: string;
  note?: string;
  help?: string;
  icon?: AdministrativeIcon;
};
export type Point = {
  label: string;
  value: string | number;
  group?: string;
  detail?: string;
  axisKey?: string;
};
export type ReportCell = string | number;
export type ReportTable = {
  title: string;
  columns: string[];
  rows: ReportCell[][];
  help?: string;
  total?: ReportCell[];
  supplierIds?: string[];
  exportAs?: "subcategories" | "suppliers";
  wide?: boolean;
};
export type ChartStyle =
  "columns" | "ranking" | "ring" | "line" | "area" | "stacked" | "stacked-bars";
export type ChartSeries = {
  label: string;
  grouping?: string;
  unit: "ARS" | "prendas" | "vistas" | "ventas" | "proveedoras" | "retiros" | "conteo";
  points: Point[];
};
export type ReportChart = ChartSeries & {
  title: string;
  help: string;
  styles?: ChartStyle[];
  alternatives?: ChartSeries[];
  ranking?: boolean;
  controlsLayout?: "stacked" | "inline";
  wideMetricControl?: boolean;
  wide?: boolean;
  chronological?: boolean;
  metricLabel?: string;
  comparesPeriodTotals?: boolean;
  showEmptyRing?: boolean;
  showWhenEmpty?: boolean;
};
export type ReportModel = {
  summary: Metric[];
  tables: ReportTable[];
  charts: ReportChart[];
  note?: string;
  period?: string;
  empty: boolean;
  emptyMessage?: string;
  compactTables?: boolean;
  pairedCharts?: boolean;
};

export const integer = wholeNumber;
export const rankingPlotHeight = (count: number, expanded = false) =>
  Math.max(expanded ? 105 : 72, count * (expanded ? 46 : 32) + 34);
export const reportDate = (iso: string) => iso.split("-").reverse().join("/");
export function reportMoney(amount: string | null) {
  return amount === null ? "Indeterminado" : formatArgentineMoney(amount);
}

export function periodLabel(period: Pick<ReportPeriod, "from" | "to">) {
  return period.from === period.to
    ? reportDate(period.from)
    : `${reportDate(period.from)} al ${reportDate(period.to)}`;
}

const chartMonth = new Intl.DateTimeFormat("es-AR", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const chartDay = new Intl.DateTimeFormat("es-AR", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
function chartPeriod(period: ReportPeriod) {
  if (period.unit === "year") return period.from.slice(0, 4);
  const start = new Date(period.from + "T00:00:00Z");
  if (period.unit === "month") return chartMonth.format(start);
  if (period.from === period.to) return chartDay.format(start);
  return chartDay.formatRange(start, new Date(period.to + "T00:00:00Z"));
}

type Timeline<T> = {
  grain: "day" | "week" | "month" | "year";
  points: (T & { on: string })[];
};

const grainLabel: Record<Timeline<unknown>["grain"], string> = {
  day: "Por día",
  week: "Por semana",
  month: "Por mes",
  year: "Por año",
};
const periodBucket = (value: Date, grain: Timeline<unknown>["grain"]) => {
  const date = new Date(value);
  if (grain === "week")
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  if (grain === "month" || grain === "year") date.setUTCDate(1);
  if (grain === "year") date.setUTCMonth(0);
  return date;
};
function nextBucket(date: Date, grain: Timeline<unknown>["grain"]) {
  const next = new Date(date);
  if (grain === "year") next.setUTCFullYear(next.getUTCFullYear() + 1);
  else if (grain === "month") next.setUTCMonth(next.getUTCMonth() + 1);
  else next.setUTCDate(next.getUTCDate() + (grain === "week" ? 7 : 1));
  return next;
}
export function timelinePoints<T>(
  period: Pick<ReportPeriod, "from" | "to">,
  timeline: Timeline<T>,
  unit: ChartSeries["unit"],
  value: (row: T) => Point["value"],
  group?: string,
  grain = timeline.grain,
) {
  const start = new Date(period.from + "T00:00:00Z");
  const end = new Date(period.to + "T00:00:00Z");
  const key = (date: Date) => date.toISOString().slice(0, 10);
  const cents = new Map<string, bigint>();
  for (const row of timeline.points) {
    const bucket = key(periodBucket(new Date(row.on + "T00:00:00Z"), grain));
    const decimal = String(value(row));
    const amount = BigInt(unit === "ARS" ? decimal.replace(".", "") : decimal);
    cents.set(bucket, (cents.get(bucket) ?? 0n) + amount);
  }
  const points: Point[] = [];
  for (
    let date = periodBucket(start, grain);
    date <= end;
    date = nextBucket(date, grain)
  ) {
    const amount = cents.get(key(date)) ?? 0n;
    const absolute = amount < 0n ? -amount : amount;
    const digits = absolute.toString().padStart(3, "0");
    const from = date < start ? start : date;
    const toCandidate = new Date(
      nextBucket(date, grain).getTime() - 86_400_000,
    );
    const to = toCandidate > end ? end : toCandidate;
    points.push({
      label:
        grain === "year"
          ? key(date).slice(0, 4)
          : grain === "month"
            ? chartMonth.format(date)
            : chartDay.format(from),
      detail: periodLabel({ from: key(from), to: key(to) }),
      value:
        unit === "ARS"
          ? (amount < 0n ? "-" : "") +
            digits.slice(0, -2) +
            "." +
            digits.slice(-2)
          : Number(amount),
      ...(group ? { group } : {}),
    });
  }
  return points;
}

function amountRank<T extends { sold: string }>(left: T, right: T) {
  const difference =
    BigInt(right.sold.replace(".", "")) - BigInt(left.sold.replace(".", ""));
  return difference === 0n ? 0 : difference > 0n ? 1 : -1;
}

function averageSales(amount: string, sales: number) {
  if (sales === 0) return "—";
  const cents = BigInt(amount.replace(".", ""));
  const divisor = BigInt(sales);
  const rounded = (cents + divisor / 2n) / divisor;
  return reportMoney(
    String(rounded / 100n) + "." + String(rounded % 100n).padStart(2, "0"),
  );
}

function metric(label: string, value: string | null, note?: string): Metric {
  return { label, value: reportMoney(value), ...(note ? { note } : {}) };
}

function table(
  title: string,
  columns: string[],
  rows: ReportTable["rows"],
  extra?: Pick<
    ReportTable,
    "help" | "total" | "supplierIds" | "wide" | "exportAs"
  >,
): ReportTable {
  return { title, columns, rows, ...extra };
}

export const statuses = {
  available: "Disponible",
  sold: "Vendida",
  returned: "Devuelta",
  donated: "Donada",
};
export const ages = {
  unknown: "Fecha desconocida",
  upToTwoYears: "Hasta dos años",
  overTwoYears: "Más de dos años",
};
export const methods = { cash: "Efectivo", transfer: "Transferencia" };
const cashKinds: Record<string, string> = {
  sale: "Cobro por venta",
  withdrawal: "Retiro de proveedora",
  expense: "Gasto",
  contribution: "Aporte de socia",
  "partner-payout": "Retiro de socia",
  "internal-transfer": "Traslado interno",
};

export function salesModel({
  first,
  second,
  periods,
  difference,
}: ReportResult<"sales">["data"]): ReportModel {
  const shown = [
    {
      ...first,
      label: periodLabel(periods.first),
      shortLabel: chartPeriod(periods.first),
    },
  ];
  if (second && periods.second)
    shown.push({
      ...second,
      label: periodLabel(periods.second),
      shortLabel: chartPeriod(periods.second),
    });
  const byPeriod = shown.map(({ label, total }) => [
    {
      ...metric("Total vendido", total.sold, label),
      icon: "cart" as const,
      help: "Suma de los importes vigentes de las prendas vendidas. El dinero efectivamente cobrado se consulta en Caja.",
    },
    {
      label: "Prendas vendidas",
      value: integer.format(total.units),
      note: label,
      icon: "inventory" as const,
      help: "Cantidad de prendas vendidas que cumplen los filtros aplicados.",
    },
    {
      label: "Ventas realizadas",
      value: integer.format(total.sales),
      note: label,
      icon: "archive" as const,
      help: "Cada venta que cumple los filtros cuenta una vez, aunque incluya varias prendas.",
    },
  ]);
  const tables = [
    table(
      second ? "Comparación de ventas" : "Ventas del período",
      ["Período", "Vendido", "Prendas", "Operaciones"],
      shown.map(({ label, total }) => [
        label,
        reportMoney(total.sold),
        total.units,
        total.sales,
      ]),
      {
        help: "Cuando se comparan fechas, la variación muestra el segundo período menos el primero.",
      },
    ),
    table(
      "Composición de la venta",
      [
        "Período",
        "Saldo aplicado",
        "Beneficio",
        "Efectivo atribuido",
        "Transferencia atribuida",
        "Diferencia comercial",
      ],
      shown.map(({ label, total }) => [
        label,
        reportMoney(total.balanceUsed),
        reportMoney(total.benefit),
        reportMoney(total.cashAllocated),
        reportMoney(total.transferAllocated),
        reportMoney(total.commercialDifference),
      ]),
      {
        help: "Desglosa el saldo, el beneficio, la financiación atribuida y la diferencia comercial. Los cobros efectivos están en Caja.",
      },
    ),
  ];
  if (difference)
    tables[0]!.rows.push([
      "Segundo período menos primero",
      reportMoney(difference.sold),
      difference.units,
      difference.sales,
    ]);
  for (const period of shown) {
    const rank = new Map(
      period.categoryKeysByAmount.map((key, index) => [key, index + 1]),
    );
    tables.push(
      table(
        `Categorías · ${period.label}`,
        ["Categoría histórica", "Prendas", "Importe", "Puesto por importe"],
        period.categories.map((row) => [
          row.label ?? "Sin categoría",
          row.units,
          reportMoney(row.sold),
          rank.get(row.key) ?? "—",
        ]),
        {
          help: "Usa la categoría guardada al momento de vender cada prenda.",
          total: [
            "Total",
            period.total.units,
            reportMoney(period.total.sold),
            "—",
          ],
        },
      ),
    );
    tables.push(
      table(
        `Proveedoras · ${period.label}`,
        ["Proveedora", "Prendas", "Importe"],
        period.suppliers.map((row) => [
          row.label,
          row.units,
          reportMoney(row.sold),
        ]),
        {
          help: "Prendas e importes de las ventas atribuidos a cada proveedora.",
          supplierIds: period.suppliers.map(({ id }) => id),
          total: ["Total", period.total.units, reportMoney(period.total.sold)],
        },
      ),
    );
  }
  for (const [index, period] of shown.entries()) {
    for (const [name, rows, unknown] of [
      ["Subcategorías", period.subcategories, "Sin subcategoría registrada"],
      ["Segmentos", period.segments, "Sin segmento registrado"],
    ] as const) {
      if (!rows?.some((row) => row.label)) continue;
      const breakdown = table(
        name + " · " + period.label,
        ["Grupo", "Prendas", "Importe"],
        rows.map((row) => [
          row.label ?? unknown,
          row.units,
          reportMoney(row.sold),
        ]),
        {
          total: [
            "Total",
            (index ? second : first)!.total.units,
            reportMoney((index ? second : first)!.total.sold),
          ],
        },
      );
      if (!second && name === "Segmentos") tables.splice(3, 0, breakdown);
      else tables.push(breakdown);
    }
  }
  const composition = tables.splice(1, 1)[0]!;
  tables.push(composition);
  const classifications = [
    {
      title: "Categorías más vendidas",
      rows: first.categories,
      unknown: "Sin categoría",
      forms: ["columns", "ranking", "ring"],
    },
    {
      title: "Subcategorías más vendidas",
      rows: first.subcategories ?? [],
      unknown: "Sin subcategoría registrada",
      forms: ["columns", "ranking", "ring"],
    },
    {
      title: "Ventas por segmento",
      rows: first.segments ?? [],
      unknown: "Sin segmento registrado",
      forms: ["ring", "columns", "ranking"],
    },
  ] satisfies {
    title: string;
    rows: typeof first.categories;
    unknown: string;
    forms: ChartStyle[];
  }[];
  const classificationCharts: ReportChart[] = classifications
    .filter(({ rows }, index) =>
      index === 0 ? rows.length > 0 : rows.some((row) => row.label),
    )
    .map(({ title, rows, unknown, forms }) => {
      function classificationPoint(
        row: (typeof rows)[number],
        value: Point["value"],
      ): Point {
        const full = row.label ?? unknown;
        const label =
          title === "Subcategorías más vendidas"
            ? full.split(" · ").at(-1)!
            : full;
        return { label, detail: full, axisKey: row.key, value };
      }
      return {
        title,
        label: "Prendas",
        unit: "prendas",
        controlsLayout: "stacked",
        help: "Clasificación guardada cuando se vendió la prenda. Si falta en el registro, se muestra por separado.",
        styles: forms,
        points: rows.map((row) => classificationPoint(row, row.units)),
        alternatives: [
          {
            label: "Importe",
            unit: "ARS",
            points: [...rows]
              .sort(amountRank)
              .map((row) => classificationPoint(row, row.sold)),
          },
        ],
      };
    });
  const measures = [
    { label: "Importe", unit: "ARS", field: "sold" },
    { label: "Prendas", unit: "prendas", field: "units" },
    { label: "Operaciones", unit: "ventas", field: "sales" },
  ] as const;
  const grains = ["day", "week", "month", "year"] as const;
  const timelineWindows = [
    { period: periods.first, timeline: first.timeline },
    ...(second && periods.second
      ? [{ period: periods.second, timeline: second.timeline }]
      : []),
  ];
  const salesTimelines = grains
    .filter((grain) =>
      timelineWindows.every(({ period, timeline }) => {
        if (!timeline) return false;
        const days =
          (Date.parse(period.to) - Date.parse(period.from)) / 86_400_000 + 1;
        if (grain === "day") return timeline.grain === "day" && days <= 62;
        if (grain === "week")
          return timeline.grain === "day" && days > 1 && days <= 200;
        if (grain === "month")
          return ["day", "month"].includes(timeline.grain) && days >= 28;
        return days >= 365 && ["day", "month", "year"].includes(timeline.grain);
      }),
    )
    .flatMap((grain) =>
      measures.map(({ label, unit, field }): ChartSeries => ({
        label,
        grouping: grainLabel[grain],
        unit,
        points: timelineWindows.flatMap(({ period, timeline }, index) =>
          timelinePoints(
            period,
            timeline!,
            unit,
            (row) => row[field],
            second ? (index ? "Comparación" : "Principal") : undefined,
            grain,
          ).map((point, position) =>
            second ? { ...point, axisKey: "Tramo " + (position + 1) } : point,
          ),
        ),
      })),
    );
  const [salesTrend, ...salesOptions] = salesTimelines;
  const funding = [
    { label: "Saldo aplicado", field: "balanceUsed" },
    { label: "Beneficio", field: "benefit" },
    { label: "Efectivo atribuido", field: "cashAllocated" },
    { label: "Transferencia atribuida", field: "transferAllocated" },
  ] as const;
  const fundingWindows = shown
    .map((period, index) => ({ ...period, index }))
    .filter(({ total }) => {
      const amounts = funding.map(({ field }) =>
        BigInt(total[field].replace(".", "")),
      );
      const sold = BigInt(total.sold.replace(".", ""));
      return (
        sold > 0n &&
        amounts.every((amount) => amount >= 0n) &&
        amounts.reduce((sum, amount) => sum + amount, 0n) === sold
      );
    });
  return {
    summary: [
      ...byPeriod[0]!,
      {
        label: "Importe promedio por venta",
        value: averageSales(first.total.sold, first.total.sales),
        note: shown[0]!.label,
        icon: "tag",
        help: "Importe vendido del período principal dividido por las operaciones que coinciden con los filtros.",
      },
      ...byPeriod.slice(1).flat(),
    ],
    period: shown.map(({ label }) => label).join(" · Comparación con "),
    tables,
    pairedCharts: true,
    charts: [
      ...(salesTrend
        ? [
            {
              ...salesTrend,
              title: "Evolución de ventas",
              chronological: true,
              wide: true,
              help: second
                ? "Las series se alinean por orden dentro de cada período. Pasá por un valor para ver la fecha exacta de esa barra."
                : "Importes, prendas y operaciones vigentes agrupados por la fecha de registro.",
              styles: ["columns", "line", "area"] as ChartStyle[],
              alternatives: salesOptions,
            },
          ]
        : []),
      ...(!salesTrend
        ? [
            {
              title: "Ventas por período",
              wide: true,
              comparesPeriodTotals: Boolean(second),
              label: "Importe",
              help: "Compara los totales de los períodos consultados. Cada barra representa un período completo.",
              styles: ["columns", "ranking"],
              unit: "ARS",
              points: shown.map(({ label, shortLabel, total }) => ({
                label: shortLabel,
                detail: label,
                value: total.sold,
              })),
              alternatives: [
                {
                  label: "Prendas",
                  unit: "prendas",
                  points: shown.map(({ label, shortLabel, total }) => ({
                    label: shortLabel,
                    detail: label,
                    value: total.units,
                  })),
                },
                {
                  label: "Ventas",
                  unit: "ventas",
                  points: shown.map(({ label, shortLabel, total }) => ({
                    label: shortLabel,
                    detail: label,
                    value: total.sales,
                  })),
                },
              ],
            } as ReportChart,
          ]
        : []),
      {
        title: "Ranking de proveedoras",
        ranking: true,
        styles: ["ranking", "columns"],
        controlsLayout: "stacked",
        label: "Importe",
        unit: "ARS",
        help: "Muestra las ventas de prendas que aportó cada proveedora en el primer período.",
        points: [...first.suppliers]
          .sort(amountRank)
          .map((row) => ({ label: row.label, value: row.sold })),
        alternatives: [
          {
            label: "Prendas",
            unit: "prendas",
            points: [...first.suppliers]
              .sort((a, b) => b.units - a.units)
              .map((row) => ({ label: row.label, value: row.units })),
          },
        ],
      },
      ...classificationCharts,
      ...(fundingWindows.length
        ? [
            {
              title: "Composición de las ventas",
              label: "Importe",
              unit: "ARS",
              styles: ["stacked-bars"],
              wide: true,
              help: "Partes del importe vendido que suman el total. El beneficio y la financiación atribuida no equivalen a cobros de Caja.",
              points: fundingWindows.flatMap(
                ({ label, shortLabel, total, index }) =>
                  funding.map(({ label: group, field }) => ({
                    label: shortLabel,
                    ...(second
                      ? { axisKey: index ? "Comparación" : "Principal" }
                      : {}),
                    detail: label,
                    group,
                    value: total[field],
                  })),
              ),
            } satisfies ReportChart,
          ]
        : []),
    ],
    empty: shown.every(
      ({ total }) => total.units === 0 && total.commercialDifference === "0.00",
    ),
    note: "Los importes por medio muestran financiación atribuida a las prendas. Los cobros efectivos se consultan en Caja.",
  };
}

export function inventoryModel({
  on,
  units,
  availableUnits,
  groups,
  availableAge,
}: ReportResult<"inventory">["data"]): ReportModel {
  const lookup: Record<string, string> = { ...statuses, ...ages };
  const groupTitles: Record<string, string> = {
    status: "Estado de las prendas",
    category: "Categorías",
    subcategory: "Subcategorías",
    segment: "Segmentos",
    age: "Tiempo en el local",
  };
  const names = (group: (typeof groups)[number]) =>
    group.label ?? lookup[group.key ?? ""] ?? "Sin clasificar";
  const availableAgeLabels = {
    sixMonths: "Hasta 6 meses",
    oneYear: "Más de 6 meses a 1 año",
    twoYears: "Más de 1 a 2 años",
    overTwoYears: "Más de 2 años",
    unknown: "Fecha desconocida",
  };
  const agesOfAvailable = Object.entries(availableAgeLabels).map(
    ([key, label]) => ({
      label,
      value: availableAge?.find((age) => age.key === key)?.units ?? 0,
    }),
  );
  const inventoryPoints = (dimension: string) =>
    groups
      .filter((group) => group.dimension === dimension)
      .map((group) => ({ label: names(group), value: group.units }));
  return {
    compactTables: true,
    summary: [
      {
        label: "Prendas disponibles",
        value: integer.format(availableUnits),
        icon: "tag",
        help: "Prendas listas para vender que cumplen los filtros.",
      },
      {
        label: "Prendas en este informe",
        value: integer.format(units),
        icon: "inventory",
        help: "Prendas que cumplen los filtros, de todos los estados seleccionados.",
      },
    ],
    charts: [
      {
        title: groupTitles.status!,
        controlsLayout: "stacked",
        label: "Prendas",
        unit: "prendas",
        help: "Cómo se distribuyen las prendas según su estado actual.",
        styles: ["columns", "ring"],
        points: inventoryPoints("status"),
      },
      {
        title: "Prendas por clasificación",
        controlsLayout: "stacked",
        label: "Categoría",
        unit: "prendas",
        help: "Clasificaciones actuales de las prendas incluidas en este informe.",
        styles: ["columns", "ranking", "ring"],
        points: inventoryPoints("category"),
        alternatives: [
          {
            label: "Subcategoría",
            unit: "prendas",
            points: inventoryPoints("subcategory"),
          },
          {
            label: "Segmento",
            unit: "prendas",
            points: inventoryPoints("segment"),
          },
        ],
      },
      {
        title: "Tiempo en el local",
        controlsLayout: "stacked",
        wideMetricControl: true,
        label: "Todas las prendas",
        unit: "prendas",
        help: "Tiempo desde el ingreso. La opción de disponibles muestra tramos más detallados y conserva las fechas desconocidas.",
        styles: ["columns", "ranking"],
        points: inventoryPoints("age"),
        alternatives:
          availableAge && availableUnits
            ? [
                {
                  label: "Prendas disponibles",
                  unit: "prendas",
                  points: agesOfAvailable,
                },
              ]
            : [],
      },
    ],
    tables: Object.entries(groupTitles).map(([key, title]) =>
      table(
        title,
        ["Grupo", "Prendas"],
        groups
          .filter((group) => group.dimension === key)
          .map((group) => [names(group), group.units]),
        key === "subcategory" ? { exportAs: "subcategories" } : undefined,
      ),
    ),
    period: `Inventario al ${reportDate(on)}`,
    empty: units === 0,
  };
}

export function cashModel({
  position,
  first,
  second,
  periods,
  difference,
}: ReportResult<"cash">["data"]): ReportModel {
  const shown = [{ ...first, label: periodLabel(periods.first) }];
  if (second && periods.second)
    shown.push({ ...second, label: periodLabel(periods.second) });
  const positionRows = [
    metric("Dinero registrado", position.registered),
    metric("Obligaciones conocidas", position.knownObligations),
    metric(
      "Caja después de obligaciones",
      position.afterObligations,
      "Dinero registrado menos deuda monetaria",
    ),
    metric("Fondo inicial en efectivo", position.openingCash),
    metric("Fondo inicial en transferencias", position.openingTransfer),
    metric("Efectivo registrado", position.cash),
    metric("Transferencias registradas", position.transfer),
    metric("Ingresos acumulados", position.cashIn),
    metric("Egresos acumulados", position.cashOut),
    metric("Obligaciones retirables", position.eligible),
    metric("Obligaciones en espera", position.waiting),
  ];
  const flows = table(
    "Flujos del período",
    [
      "Período",
      "Ingresos",
      "Egresos",
      "Traslado recibido",
      "Traslado enviado",
      "Variación",
    ],
    shown.map((row) => [
      row.label,
      reportMoney(row.incoming),
      reportMoney(row.outgoing),
      reportMoney(row.transferredIn),
      reportMoney(row.transferredOut),
      reportMoney(row.net),
    ]),
  );
  if (difference)
    flows.rows.push([
      "Segundo período menos primero",
      reportMoney(difference.incoming),
      reportMoney(difference.outgoing),
      "—",
      "—",
      reportMoney(difference.net),
    ]);
  const cashTimelines = [first, second].flatMap((row, index) => {
    const period = index ? periods.second : periods.first;
    if (!row?.timeline?.points.length || !period) return [];
    const timeline = row.timeline;
    const grains =
      timeline.grain === "day" && period.from !== period.to
        ? (["day", "week"] as const)
        : [timeline.grain];
    return grains.map((grain): ChartSeries => ({
      label:
        grainLabel[grain] +
        (second ? (index ? " · Comparación" : " · Principal") : ""),
      unit: "ARS",
      points: [
        ...timelinePoints(
          period,
          timeline,
          "ARS",
          (point) => point.incoming,
          "Ingresos",
          grain,
        ),
        ...timelinePoints(
          period,
          timeline,
          "ARS",
          (point) => point.outgoing,
          "Egresos",
          grain,
        ),
      ],
    }));
  });
  const [cashTrend, ...cashOptions] = cashTimelines;
  const byFlow: ChartSeries[] = (["incoming", "outgoing"] as const).map(
    (direction) => ({
      label:
        direction === "incoming"
          ? "Ingresos por concepto"
          : "Egresos por concepto",
      unit: "ARS",
      points: first.groups
        .filter((row) => row[direction] !== "0.00")
        .map((row) => ({
          label: cashKinds[row.kind] ?? row.kind,
          group: methods[row.method],
          value: row[direction],
        })),
    }),
  );
  return {
    period: shown.map(({ label }) => label).join(" · Comparación con "),
    summary: [
      {
        ...positionRows[0]!,
        icon: "archive",
        help: "Dinero registrado en Caja, entre efectivo y transferencias. Los filtros cambian solo los movimientos.",
      },
      {
        ...positionRows[1]!,
        icon: "people",
        help: "Deuda monetaria conocida con proveedoras, tanto retirable como en espera.",
      },
      {
        ...positionRows[2]!,
        icon: "layers",
        help: "Dinero que quedaría después de pagar los saldos pendientes, sin considerar otros compromisos. Si faltan saldos iniciales, el valor queda indeterminado.",
      },
    ],
    charts: [
      ...(cashTrend
        ? [
            {
              ...cashTrend,
              title: "Movimientos de Caja en el tiempo",
              chronological: true,
              wide: true,
              help: "Ingresos y egresos efectivos por fecha. Los traslados internos se consultan en la tabla.",
              styles: ["columns", "line"] as ChartStyle[],
              alternatives: cashOptions,
            },
          ]
        : []),
      {
        title: "Ingresos y egresos efectivos",
        label: "Totales de los períodos",
        alternatives: byFlow,
        help: "Compará los totales o abrí el detalle del primer período por concepto y medio. Los traslados se muestran en la tabla.",
        styles: ["columns", "ranking"],
        unit: "ARS",
        points: shown.flatMap((row, index) =>
          [
            { label: "Ingresos", value: row.incoming },
            { label: "Egresos", value: row.outgoing },
          ].map((point) =>
            shown.length === 1
              ? point
              : { ...point, group: `Período ${index + 1}` },
          ),
        ),
      },
    ],
    tables: [
      table(
        "Posición de Caja · total general",
        ["Concepto", "Importe"],
        positionRows.slice(3, 7).map((row) => [row.label, row.value]),
        {
          help: "Esta posición incluye todos los registros de Caja, cualquiera sea el período o medio seleccionado.",
        },
      ),
      table(
        "Acumulado de Caja",
        ["Concepto", "Importe"],
        positionRows.slice(7, 9).map((row) => [row.label, row.value]),
      ),
      table(
        "Saldos pendientes de proveedoras",
        ["Concepto", "Importe"],
        positionRows.slice(9).map((row) => [row.label, row.value]),
      ),
      flows,
      ...shown.map((period) =>
        table(
          `Movimientos por concepto y medio · ${period.label}`,
          [
            "Concepto",
            "Medio",
            "Ingresos",
            "Egresos",
            "Traslado recibido",
            "Traslado enviado",
          ],
          period.groups.map((row) => [
            cashKinds[row.kind] ?? row.kind,
            methods[row.method],
            reportMoney(row.incoming),
            reportMoney(row.outgoing),
            reportMoney(row.transferredIn),
            reportMoney(row.transferredOut),
          ]),
        ),
      ),
    ],
    note:
      "La posición abarca toda Caja. El remanente expresa cuánto queda después de las obligaciones monetarias, antes de otros compromisos o del cálculo de ganancia." +
      (position.pendingAccounts
        ? ` Hay ${position.pendingAccounts} cuentas con arrastre pendiente.`
        : ""),
    empty: shown.every((row) => row.groups.length === 0),
  };
}

export function obligationsModel({
  total,
  accounts,
  origins,
  releases,
}: ReportResult<"obligations">["data"]): ReportModel {
  return {
    summary: [
      {
        ...metric("Pendiente de pagar a proveedoras", total.knownObligations),
        icon: "people",
        help: "Dinero que Reinventarse debe a sus proveedoras, incluido el saldo en espera.",
      },
      {
        ...metric("Disponible para retirar", total.eligible),
        icon: "arrow-up",
        help: "Parte del saldo que las proveedoras ya pueden retirar en dinero.",
      },
      {
        ...metric("En espera para retiro", total.waiting),
        icon: "archive",
        help: "Saldo que todavía está en espera para retiro y puede usarse para comprar.",
      },
      {
        ...metric("Poder de compra", total.buyingPower),
        icon: "cart",
        help: "Importe que las proveedoras pueden usar para comprar con su saldo y el beneficio que les corresponda.",
      },
    ],
    period: "Saldos vigentes al momento de la consulta",
    charts: [
      {
        title: "Composición de la deuda monetaria",
        controlsLayout: "inline",
        label: "Importes",
        help: "La deuda conocida se divide en saldo retirable y saldo en espera. El poder de compra se consulta por separado.",
        styles: ["ring", "columns"],
        unit: "ARS",
        points: [
          { label: "Retirable", value: total.eligible },
          { label: "En espera", value: total.waiting },
        ],
      },
      {
        title: "Origen del saldo pendiente",
        controlsLayout: "inline",
        label: "Importes",
        unit: "ARS",
        styles: ["columns", "ring"],
        help: "Compara lo que aún queda de los saldos iniciales y de los generados por ventas.",
        points: (origins ?? []).map((row) => ({
          label: row.key === "opening" ? "Saldo inicial" : "Ventas",
          value: row.amount,
        })),
      },
      {
        title: "Cuándo se habilita el retiro",
        controlsLayout: "inline",
        label: "Próximos 30 días",
        unit: "ARS",
        styles: ["columns", "ranking", "ring"],
        showEmptyRing: true,
        help: "Saldo pendiente que pasa a estar disponible según la fecha de cada crédito. No anticipa retiros.",
        points: (releases ?? [])
          .toSorted((a, b) => a.through - b.through)
          .map((row) => ({
            label: (
              {
                7: "1 a 7 días",
                15: "8 a 15 días",
                23: "16 a 23 días",
                30: "24 a 30 días",
              } as Record<number, string>
            )[row.through]!,
            value: row.amount,
          })),
      },
    ],
    tables: [
      table(
        "Obligaciones por proveedora",
        [
          "Proveedora",
          "Estado",
          "Obligación conocida",
          "Retirable",
          "En espera",
          "Poder de compra",
        ],
        accounts.map((row) => [
          row.label,
          [
            row.archived ? "Archivada" : "Activa",
            row.openingPending ? "arrastre pendiente" : "",
          ]
            .filter(Boolean)
            .join(" · "),
          reportMoney(row.knownObligations),
          reportMoney(row.eligible),
          reportMoney(row.waiting),
          reportMoney(row.buyingPower),
        ]),
        {
          supplierIds: accounts.map(({ id }) => id),
          exportAs: "suppliers",
          total: [
            "Total",
            "—",
            reportMoney(total.knownObligations),
            reportMoney(total.eligible),
            reportMoney(total.waiting),
            reportMoney(total.buyingPower),
          ],
        },
      ),
    ],
    note:
      "El total monetario incluye las obligaciones en espera. El poder de compra se muestra por separado." +
      (total.pendingAccounts
        ? ` Arrastres pendientes: ${total.pendingAccounts}.`
        : ""),
    empty: accounts.length === 0,
  };
}

export function usesModel({
  first,
  second,
  periods,
  difference,
}: ReportResult<"balance-uses">["data"]): ReportModel {
  const shown = [{ ...first, label: periodLabel(periods.first) }];
  if (second && periods.second)
    shown.push({ ...second, label: periodLabel(periods.second) });
  const totals = table(
    "Uso monetario del saldo",
    ["Período", "Retiros", "Reinversión", "Beneficio", "Compra cubierta"],
    shown.map((row) => [
      row.label,
      reportMoney(row.withdrawn),
      reportMoney(row.reinvested),
      reportMoney(row.benefit),
      reportMoney(row.purchaseCovered),
    ]),
  );
  if (difference)
    totals.rows.push([
      "Segundo período menos primero",
      reportMoney(difference.withdrawn),
      reportMoney(difference.reinvested),
      reportMoney(difference.benefit),
      "—",
    ]);
  const balanceTimelines = [first, second].flatMap((row, index) => {
    const period = index ? periods.second : periods.first;
    if (!row?.timeline?.points.length || !period) return [];
    const timeline = row.timeline;
    const grains =
      timeline.grain === "day" && period.from !== period.to
        ? (["day", "week"] as const)
        : [timeline.grain];
    return grains.map((grain): ChartSeries => ({
      label:
        grainLabel[grain] +
        (second ? (index ? " · Comparación" : " · Principal") : ""),
      unit: "ARS",
      points: [
        ...timelinePoints(
          period,
          timeline,
          "ARS",
          (point) => point.withdrawn,
          "Retiros",
          grain,
        ),
        ...timelinePoints(
          period,
          timeline,
          "ARS",
          (point) => point.reinvested,
          "Saldo usado",
          grain,
        ),
      ],
    }));
  });
  const [balanceTrend, ...balanceOptions] = balanceTimelines;
  const byMethod = first.withdrawalsByMethod ?? [];
  return {
    summary: [
      {
        ...metric("Retiros confirmados", first.withdrawn, shown[0]!.label),
        icon: "arrow-up",
        help: "Dinero que retiraron las proveedoras en el período consultado.",
      },
      {
        ...metric("Saldo usado en compras", first.reinvested, shown[0]!.label),
        icon: "cart",
        help: "Parte monetaria del saldo que se usó para comprar.",
      },
      {
        ...metric("Beneficio aplicado", first.benefit, shown[0]!.label),
        icon: "tag",
        help: "Importe adicional reconocido al reinvertir saldo elegible. No es dinero ingresado en Caja.",
      },
    ],
    period: shown.map(({ label }) => label).join(" · Comparación con "),
    tables: [
      totals,
      table(
        "Proveedoras según el uso del saldo",
        ["Período", "Solo retiro", "Solo reinversión", "Ambos", "Total"],
        shown.map((row) => [
          row.label,
          row.withdrawalOnly,
          row.purchaseOnly,
          row.both,
          row.participants,
        ]),
        {
          help: "Cada proveedora cuenta una vez por período, según haya retirado, reinvertido o hecho ambas cosas.",
        },
      ),
    ],
    pairedCharts: true,
    charts: [
      ...(balanceTrend
        ? [
            {
              ...balanceTrend,
              title: "Retiros y compras en el tiempo",
              wide: true,
              chronological: true,
              help: "Compara retiros confirmados y saldo usado en compras. El beneficio se muestra en otro gráfico.",
              styles: ["columns", "line"] as ChartStyle[],
              alternatives: balanceOptions,
            },
          ]
        : []),
      {
        title: "Retiros por medio",
        label: "Importe",
        unit: "ARS",
        styles: ["columns", "ring"],
        help: "Retiros confirmados según el medio registrado. Cada retiro cuenta una vez.",
        points: byMethod.map((row) => ({
          label: methods[row.method],
          value: row.amount,
        })),
        alternatives: [
          {
            label: "Retiros",
            unit: "retiros",
            points: byMethod.map((row) => ({
              label: methods[row.method],
              value: row.count,
            })),
          },
        ],
      },
      {
        title: "Cómo usaron su saldo las proveedoras",
        label: "Proveedoras",
        help: "El primer período separa las proveedoras que solo retiraron, solo reinvirtieron o hicieron ambas cosas.",
        unit: "proveedoras",
        styles: ["ring", "columns"],
        points: [
          { label: "Solo retiro", value: first.withdrawalOnly },
          { label: "Solo reinversión", value: first.purchaseOnly },
          { label: "Ambos usos", value: first.both },
        ],
      },
      {
        title: "Reinversión por proveedora",
        label: "Saldo usado en compras",
        unit: "ARS",
        ranking: true,
        styles: ["ranking", "columns"],
        showWhenEmpty: true,
        help: "Ordena a las proveedoras por el saldo monetario que usaron en compras durante el período principal.",
        points: (first.reinvestingSuppliers ?? []).map(({ label, amount }, index) => ({
          label,
          axisKey: String(index),
          value: amount,
        })),
      },
      {
        title: "Retiros, reinversión y beneficio",
        label: "Importes",
        help: "Compara importes sin sumar el beneficio a los retiros ni tratarlo como dinero de Caja.",
        styles: ["columns", "ranking"],
        unit: "ARS",
        points: shown.flatMap((row, index) =>
          [
            { label: "Retiro", value: row.withdrawn },
            { label: "Reinversión", value: row.reinvested },
            { label: "Beneficio", value: row.benefit },
          ].map((point) =>
            shown.length === 1
              ? point
              : { ...point, group: `Período ${index + 1}` },
          ),
        ),
      },
    ],
    note: "La base incluye a las proveedoras con un retiro confirmado o saldo aplicado en una compra durante el período.",
    empty: shown.every((row) => row.participants === 0),
  };
}

export const reportModels = {
  sales: salesModel,
  inventory: inventoryModel,
  cash: cashModel,
  obligations: obligationsModel,
  "balance-uses": usesModel,
} satisfies {
  [K in ReportKind]: (data: ReportResult<K>["data"]) => ReportModel;
};
