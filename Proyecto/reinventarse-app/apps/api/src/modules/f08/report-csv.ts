import {
  reportSchemas,
  type ReportKind,
  type ReportPeriod,
  type ReportResult,
} from "@reinventarse/contracts";
import { Value } from "@sinclair/typebox/value";

export type ExportCell =
  string | number | null | { amount: string } | { date: string } | { percent: number };
export type ExportRow = ExportCell[];
type Cell = ExportCell;
type Row = ExportRow;

const reportNames: Record<ReportKind, string> = {
  sales: "Ventas",
  inventory: "Inventario",
  cash: "Caja",
  obligations: "Obligaciones",
  "balance-uses": "Retiros y reinversiones",
};
const methods = { cash: "Efectivo", transfer: "Transferencia" };
const funding = { ...methods, balance: "Saldo aplicado" };
const states = {
  available: "Disponible",
  sold: "Vendida",
  returned: "Devuelta",
  donated: "Donada",
};
const ages = {
  unknown: "Fecha desconocida",
  upToTwoYears: "Hasta dos años",
  overTwoYears: "Más de dos años",
};
const units = {
  day: "Día",
  week: "Semana",
  month: "Mes",
  year: "Año",
  custom: "Rango libre",
};
const dimensions: Record<string, string> = {
  status: "Estado",
  category: "Categoría",
  subcategory: "Subcategoría",
  segment: "Segmento",
  age: "Tiempo en el local",
};
const cashKinds: Record<string, string> = {
  sale: "Cobro por venta",
  withdrawal: "Retiro de proveedora",
  expense: "Gasto",
  contribution: "Aporte de socia",
  "partner-payout": "Retiro de socia",
  "internal-transfer": "Traslado interno",
};
const stamp = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "short",
  timeStyle: "medium",
  timeZone: "America/Argentina/Cordoba",
});
const percent = new Intl.NumberFormat("es-AR", {
  style: "percent",
  maximumFractionDigits: 2,
});
const fecha = (iso: string) => iso.split("-").reverse().join("/");
const periodText = (period: ReportPeriod) =>
  period.from === period.to
    ? fecha(period.from)
    : fecha(period.from) + " al " + fecha(period.to);
const amount = (value: string | null) =>
  value === null ? "Indeterminado" : { amount: value };
const dateCell = (value: string): Cell => ({ date: value });

function escapeCell(value: Cell) {
  const text =
    value === null
      ? ""
      : typeof value === "object"
        ? "amount" in value
          ? value.amount.replace(".", ",")
          : "percent" in value
            ? percent.format(value.percent)
            : fecha(value.date)
        : String(value);
  const startsWithFormula = /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]/u.test(text);
  const literalNegativeNumber =
    typeof value === "number" ||
    (value !== null && typeof value === "object" && "amount" in value);
  const protectedText =
    /^[\t\r\n]/.test(text) || (startsWithFormula && !literalNegativeNumber)
      ? "'" + text
      : text;
  return '"' + protectedText.replaceAll('"', '""') + '"';
}

function section(title: string, headers: string[], data: Row[]): Row[] {
  return [[], [title], headers, ...data];
}

function applied(values: Row[]): Row[] {
  return section(
    "Filtros aplicados",
    ["Filtro", "Valor", "Referencia de selección"],
    values.length ? values : [["Todos los registros"]],
  );
}

function periods(first: ReportPeriod, second?: ReportPeriod) {
  return section(
    "Períodos consultados",
    ["Período", "Tipo", "Desde", "Hasta"],
    [
      [
        "Principal",
        units[first.unit],
        dateCell(first.from),
        dateCell(first.to),
      ],
      ...(second
        ? [
            [
              "Comparación",
              units[second.unit],
              dateCell(second.from),
              dateCell(second.to),
            ],
          ]
        : []),
    ],
  );
}

function visiblePeriods<T>(data: {
  periods: { first: ReportPeriod; second?: ReportPeriod };
  first: T;
  second: T | null;
}) {
  const result = [
    { label: periodText(data.periods.first), values: data.first },
  ];
  if (data.second && data.periods.second)
    result.push({
      label: periodText(data.periods.second),
      values: data.second,
    });
  return result;
}

function clean<K extends ReportKind>(kind: K, response: unknown) {
  const body = Value.Clean(reportSchemas[kind], structuredClone(response));
  if (
    !body ||
    typeof body !== "object" ||
    !("snapshot" in body) ||
    !("data" in body)
  )
    throw new Error("Invalid report export");
  return body as ReportResult<K>;
}

function temporalRows<T>(
  title: string,
  label: string,
  timeline:
    | {
        grain: Exclude<ReportPeriod["unit"], "custom">;
        points: (T & { on: string })[];
      }
    | undefined,
  headers: string[],
  values: (row: T) => Row,
) {
  return !timeline?.points.length
    ? []
    : section(
        title + " · " + label,
        ["Desde", "Agrupación", ...headers],
        timeline.points.map((row) => [
          dateCell(row.on),
          units[timeline.grain],
          ...values(row),
        ]),
      );
}

function salesRows({ data }: ReportResult<"sales">) {
  const { filters, difference, periods: time } = data;
  const displayed = visiblePeriods(data);
  const filterRows: Row[] = [];
  if (filters.category) {
    const category = displayed
      .flatMap(({ values }) => values.categories)
      .find((row) => row.key === filters.category);
    filterRows.push([
      "Categoría histórica",
      category?.label ??
        (filters.category === "unclassified"
          ? "Sin categoría"
          : filters.category.replace(/^category:/, "")),
    ]);
  }
  if (filters.payment)
    filterRows.push(["Financiación", funding[filters.payment]]);
  if (filters.supplierId) {
    const supplier = displayed
      .flatMap(({ values }) => values.suppliers)
      .find((row) => row.id === filters.supplierId);
    filterRows.push([
      "Proveedora",
      supplier?.label ?? "Selección aplicada",
      filters.supplierId,
    ]);
  }
  const totals = displayed.map<Row>(({ label, values: { total } }) => [
    label,
    amount(total.sold),
    total.units,
    total.sales,
  ]);
  if (difference)
    totals.push([
      "Comparación menos principal",
      amount(difference.sold),
      difference.units,
      difference.sales,
    ]);
  return [
    ...periods(time.first, time.second),
    ...displayed.flatMap(({ label, values }) =>
      temporalRows(
        "Evolución de ventas",
        label,
        values.timeline,
        ["Vendido (ARS)", "Prendas", "Operaciones"],
        (row) => [amount(row.sold), row.units, row.sales],
      ),
    ),
    ...applied(filterRows),
    ...section(
      "Ventas por período",
      [
        "Período",
        "Total vendido (ARS)",
        "Prendas vendidas",
        "Ventas realizadas",
      ],
      totals,
    ),
    ...section(
      "Composición de la venta",
      [
        "Período",
        "Saldo aplicado (ARS)",
        "Beneficio (ARS)",
        "Efectivo atribuido (ARS)",
        "Transferencia atribuida (ARS)",
        "Diferencia comercial (ARS)",
      ],
      displayed.map(({ label, values: { total } }) => [
        label,
        amount(total.balanceUsed),
        amount(total.benefit),
        amount(total.cashAllocated),
        amount(total.transferAllocated),
        amount(total.commercialDifference),
      ]),
    ),
    ...displayed.flatMap(({ label, values }) => {
      const rank = new Map(
        values.categoryKeysByAmount.map((key, index) => [key, index + 1]),
      );
      return [
        ...section(
          "Categorías · " + label,
          [
            "Categoría histórica",
            "Prendas",
            "Importe (ARS)",
            "Puesto por importe",
          ],
          [
            ...values.categories.map<Row>((row) => [
              row.label ?? "Sin categoría",
              row.units,
              amount(row.sold),
              rank.get(row.key) ?? null,
            ]),
            ["Total", values.total.units, amount(values.total.sold)],
          ],
        ),
        ...section(
          "Proveedoras · " + label,
          ["Proveedora", "Prendas", "Importe (ARS)", "Referencia"],
          [
            ...values.suppliers.map<Row>((row) => [
              row.label,
              row.units,
              amount(row.sold),
              row.id,
            ]),
            ["Total", values.total.units, amount(values.total.sold)],
          ],
        ),
        ...(
          [
            [
              "Subcategorías",
              values.subcategories,
              "Sin subcategoría registrada",
            ],
            ["Segmentos", values.segments, "Sin segmento registrado"],
          ] as const
        ).flatMap(([name, groups, unknown]) =>
          groups?.some((group) => group.label)
            ? section(
                name + " · " + label,
                ["Grupo", "Prendas", "Importe (ARS)"],
                [
                  ...groups.map<Row>((group) => [
                    group.label ?? unknown,
                    group.units,
                    amount(group.sold),
                  ]),
                  ["Total", values.total.units, amount(values.total.sold)],
                ],
              )
            : [],
        ),
      ];
    }),
  ];
}

function inventoryRows({ data }: ReportResult<"inventory">) {
  const { filters } = data;
  const groupLabels: Record<string, string> = { ...states, ...ages };
  const filterRows: Row[] = [];
  if (filters.status) filterRows.push(["Estado", states[filters.status]]);
  if (filters.age) filterRows.push(["Tiempo en el local", ages[filters.age]]);
  for (const dimension of ["category", "subcategory", "segment"] as const) {
    const key = filters[`${dimension}Id` as const];
    if (key) {
      const label = data.groups.find(
        (group) => group.dimension === dimension && group.key === key,
      )?.label;
      filterRows.push([
        dimensions[dimension]!,
        label ?? "Selección aplicada",
        key,
      ]);
    }
  }
  return [
    ["Inventario al", dateCell(data.on)],
    ...applied(filterRows),
    ...(data.availableAge?.length
      ? section(
          "Tiempo en el local · Prendas disponibles",
          ["Tramo", "Prendas"],
          Object.entries({
            sixMonths: "Hasta 6 meses",
            oneYear: "Más de 6 meses a 1 año",
            twoYears: "Más de 1 a 2 años",
            overTwoYears: "Más de 2 años",
            unknown: "Fecha desconocida",
          }).map(([key, label]) => [
            label,
            data.availableAge?.find((row) => row.key === key)?.units ?? 0,
          ]),
        )
      : []),
    ...section(
      "Totales de inventario",
      ["Indicador", "Prendas"],
      [
        ["Prendas en este informe", data.units],
        ["Prendas disponibles", data.availableUnits],
      ],
    ),
    ...Object.entries(dimensions).flatMap(([dimension, label]) =>
      section(
        label,
        ["Grupo", "Prendas", "Referencia"],
        data.groups
          .filter((group) => group.dimension === dimension)
          .map((group) => [
            group.label ?? groupLabels[group.key ?? ""] ?? "Sin clasificar",
            group.units,
            groupLabels[group.key ?? ""] ? null : group.key,
          ]),
      ),
    ),
  ];
}

function cashRows({ data }: ReportResult<"cash">) {
  const { filters, position, difference, periods: time } = data;
  const displayed = visiblePeriods(data);
  const flows = displayed.map<Row>(({ label, values }) => [
    label,
    amount(values.incoming),
    amount(values.outgoing),
    amount(values.transferredIn),
    amount(values.transferredOut),
    amount(values.net),
  ]);
  if (difference)
    flows.push([
      "Comparación menos principal",
      amount(difference.incoming),
      amount(difference.outgoing),
      null,
      null,
      amount(difference.net),
    ]);
  return [
    ...periods(time.first, time.second),
    ...displayed.flatMap(({ label, values }) =>
      temporalRows(
        "Evolución de Caja",
        label,
        values.timeline,
        ["Ingresos (ARS)", "Egresos (ARS)"],
        (row) => [amount(row.incoming), amount(row.outgoing)],
      ),
    ),
    ...applied(
      filters.method ? [["Medio del movimiento", methods[filters.method]]] : [],
    ),
    ...section(
      "Posición de Caja · total general",
      ["Concepto", "Importe (ARS)"],
      [
        ["Dinero registrado", amount(position.registered)],
        ["Obligaciones conocidas", amount(position.knownObligations)],
        ["Caja después de obligaciones", amount(position.afterObligations)],
        ["Fondo inicial en efectivo", amount(position.openingCash)],
        ["Fondo inicial en transferencias", amount(position.openingTransfer)],
        ["Efectivo registrado", amount(position.cash)],
        ["Transferencias registradas", amount(position.transfer)],
        ["Ingresos acumulados", amount(position.cashIn)],
        ["Egresos acumulados", amount(position.cashOut)],
        ["Obligaciones retirables", amount(position.eligible)],
        ["Obligaciones en espera", amount(position.waiting)],
      ],
    ),
    ["Cuentas con arrastre pendiente", position.pendingAccounts],
    ...section(
      "Flujos del período",
      [
        "Período",
        "Ingresos (ARS)",
        "Egresos (ARS)",
        "Traslado recibido (ARS)",
        "Traslado enviado (ARS)",
        "Variación (ARS)",
      ],
      flows,
    ),
    ...displayed.flatMap(({ label, values }) =>
      section(
        "Movimientos por concepto y medio · " + label,
        [
          "Concepto",
          "Medio",
          "Ingresos (ARS)",
          "Egresos (ARS)",
          "Traslado recibido (ARS)",
          "Traslado enviado (ARS)",
          "Variación (ARS)",
        ],
        values.groups.map((row) => [
          cashKinds[row.kind] ?? row.kind,
          methods[row.method],
          amount(row.incoming),
          amount(row.outgoing),
          amount(row.transferredIn),
          amount(row.transferredOut),
          amount(row.net),
        ]),
      ),
    ),
  ];
}

function obligationsRows({ data }: ReportResult<"obligations">) {
  const { filters, total, accounts } = data;
  return [
    ["Período", "Saldos vigentes al momento de la consulta"],
    ...applied(
      filters.supplierId
        ? [
            [
              "Proveedora",
              accounts.find((row) => row.id === filters.supplierId)?.label ??
                "Selección aplicada",
              filters.supplierId,
            ],
          ]
        : [],
    ),
    ...section(
      "Resumen de obligaciones",
      ["Indicador", "Importe (ARS)"],
      [
        ["Pendiente de pagar a proveedoras", amount(total.knownObligations)],
        ["Disponible para retirar", amount(total.eligible)],
        ["En espera para retiro", amount(total.waiting)],
        ["Poder de compra", amount(total.buyingPower)],
      ],
    ),
    ...(data.origins?.length
      ? section(
          "Origen del saldo pendiente",
          ["Origen", "Saldo (ARS)"],
          data.origins.map((row) => [
            row.key === "opening" ? "Saldo inicial" : "Ventas",
            amount(row.amount),
          ]),
        )
      : []),
    ...(data.releases?.length
      ? section(
          "Habilitación de retiros",
          ["Hasta (días)", "Saldo (ARS)"],
          data.releases.map((row) => [row.through, amount(row.amount)]),
        )
      : []),
    ["Cuentas con arrastre pendiente", total.pendingAccounts],
    ...section(
      "Obligaciones por proveedora",
      [
        "Proveedora",
        "Estado",
        "Arrastre pendiente",
        "Obligación conocida (ARS)",
        "Retirable (ARS)",
        "En espera (ARS)",
        "Poder de compra (ARS)",
        "Referencia",
      ],
      [
        ...accounts.map<Row>((row) => [
          row.label,
          row.archived ? "Archivada" : "Activa",
          row.openingPending ? "Sí" : "No",
          amount(row.knownObligations),
          amount(row.eligible),
          amount(row.waiting),
          amount(row.buyingPower),
          row.id,
        ]),
        [
          "Total",
          null,
          null,
          amount(total.knownObligations),
          amount(total.eligible),
          amount(total.waiting),
          amount(total.buyingPower),
        ],
      ],
    ),
  ];
}

function balanceRows({ data }: ReportResult<"balance-uses">) {
  const { filters, difference, periods: time } = data;
  const displayed = visiblePeriods(data);
  const totals = displayed.map<Row>(({ label, values }) => [
    label,
    amount(values.withdrawn),
    amount(values.reinvested),
    amount(values.benefit),
    amount(values.purchaseCovered),
  ]);
  if (difference)
    totals.push([
      "Comparación menos principal",
      amount(difference.withdrawn),
      amount(difference.reinvested),
      amount(difference.benefit),
      null,
    ]);
  return [
    ...periods(time.first, time.second),
    ...displayed.flatMap(({ label, values }) => [
      ...temporalRows(
        "Evolución de usos del saldo",
        label,
        values.timeline,
        ["Retiros (ARS)", "Saldo usado (ARS)", "Beneficio (ARS)"],
        (row) => [
          amount(row.withdrawn),
          amount(row.reinvested),
          amount(row.benefit),
        ],
      ),
      ...(values.withdrawalsByMethod?.length
        ? section(
            "Retiros por medio · " + label,
            ["Medio", "Importe (ARS)", "Retiros"],
            values.withdrawalsByMethod.map((row) => [
              methods[row.method],
              amount(row.amount),
              row.count,
            ]),
          )
        : []),
    ]),
    ...applied(
      filters.supplierId
        ? [["Proveedora", "Selección aplicada", filters.supplierId]]
        : [],
    ),
    ...section(
      "Uso monetario del saldo",
      [
        "Período",
        "Retiros (ARS)",
        "Saldo usado en compras (ARS)",
        "Beneficio (ARS)",
        "Compra cubierta (ARS)",
      ],
      totals,
    ),
    ...section(
      "Proveedoras según el uso del saldo",
      ["Período", "Solo retiro", "Solo reinversión", "Ambos usos", "Total"],
      displayed.map(({ label, values }) => [
        label,
        values.withdrawalOnly,
        values.purchaseOnly,
        values.both,
        values.participants,
      ]),
    ),
  ];
}

export function reportExportRows(
  report: ReportKind,
  response: unknown,
): ExportRow[] {
  function build<K extends ReportKind>(
    kind: K,
    render: (data: ReportResult<K>) => Row[],
  ) {
    const body = clean(kind, response);
    return { snapshot: body.snapshot, content: render(body) };
  }
  const { snapshot, content } = {
    sales: () => build("sales", salesRows),
    inventory: () => build("inventory", inventoryRows),
    cash: () => build("cash", cashRows),
    obligations: () => build("obligations", obligationsRows),
    "balance-uses": () => build("balance-uses", balanceRows),
  }[report]();
  return [
    ["Reinventarse · " + reportNames[report]],
    ["Consulta (hora de Argentina)", stamp.format(new Date(snapshot.at))],
    ["Revisión de los datos", snapshot.revision],
    ["Moneda", snapshot.currency],
    ["Fuente", "Registros de Reinventarse"],
    ...content,
  ];
}

export function exportReportCsv(report: ReportKind, response: unknown) {
  return encodeReportCsv(reportExportRows(report, response));
}

export function encodeReportCsv(rows: readonly ExportRow[]) {
  const width = rows.reduce((maximum, row) => Math.max(maximum, row.length), 0);
  return (
    "\uFEFF" +
    rows
      .map((row) =>
        Array.from({ length: width }, (_, index) =>
          escapeCell(row[index] ?? null),
        ).join(";"),
      )
      .join("\r\n") +
    "\r\n"
  );
}
