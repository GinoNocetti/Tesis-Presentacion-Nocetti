import type {
  CatalogAnalytics,
  ReportKind,
  ReportResult,
} from "@reinventarse/contracts";
import { writeWorkbook, type WorkbookSheet } from "../../exports/xlsx.js";
import { encodeReportCsv, reportExportRows, type ExportRow } from "./report-csv.js";

export { workbookMime } from "../../exports/xlsx.js";

type Sheet = { title: string; headers?: ExportRow; rows: ExportRow[] };

function formatReportSheet(sheet: WorkbookSheet): WorkbookSheet {
  const columns = sheet.rows.reduce(
    (width, row) => Math.max(width, row.length),
    sheet.headers?.length ?? 1,
  );
  return {
    ...sheet,
    fitContents: true,
    mergeTitleAcross: columns,
    topAlignBody: true,
    reportLayout: true,
    endAlignedHeaders:
      sheet.endAlignedHeaders ??
      (sheet.headers ?? []).flatMap((_, column) =>
        column > 0 &&
        sheet.rows.some((row) => {
          const cell = row[column];
          return (
            typeof cell === "number" ||
            (typeof cell === "object" && cell !== null)
          );
        })
          ? [column]
          : [],
      ),
  };
}

function sheetsFrom(rows: ExportRow[]) {
  const sheets: Sheet[] = [{ title: "Resumen", rows: [] }];
  let section = sheets[0]!;
  let sectionTitle = false;
  for (const row of rows) {
    if (!row.length) {
      sectionTitle = true;
    } else if (sectionTitle) {
      section = { title: String(row[0]), rows: [] };
      sheets.push(section);
      sectionTitle = false;
    } else if (sheets.length > 1 && !section.headers) {
      section.headers = row;
    } else {
      if (row[0] === "Cuentas con arrastre pendiente")
        sheets[0]!.rows.push(row);
      else section.rows.push(row);
    }
  }
  return sheets;
}

export function exportReportXlsx(report: ReportKind, response: unknown) {
  const rows = reportExportRows(report, response);
  const sheets = sheetsFrom(rows).map((sheet, index): WorkbookSheet => {
    const section = sheet.title.split(" · ")[0]!.replace(/[[\]:*?/\\]/g, "");
    return formatReportSheet({
      ...sheet,
      name: index === 0 ? "Resumen" : index + " " + section.slice(0, 27),
      rows: sheet.headers ? sheet.rows : sheet.rows.slice(1),
    });
  });
  return writeWorkbook(sheets, String(rows[0]?.[0]));
}

export function exportInventorySubcategoriesXlsx(
  groups: ReportResult<"inventory">["data"]["groups"],
  order?: "group-asc" | "group-desc" | "count-asc" | "count-desc",
) {
  const title = "Subcategorías";
  const rows = groups
    .filter((group) => group.dimension === "subcategory")
    .map(({ label, units }): [string, number] => [
      label ?? "Sin clasificar",
      units,
    ]);
  if (order) {
    const direction = order.endsWith("-desc") ? -1 : 1;
    rows.sort(
      ([left, leftCount], [right, rightCount]) =>
        direction *
        (order.startsWith("count")
          ? leftCount - rightCount
          : left.localeCompare(right, "es-AR", { numeric: true })),
    );
  }
  return writeWorkbook(
    [
      formatReportSheet({
        name: title,
        title,
        headers: ["Grupo", "Prendas"],
        rows,
      }),
    ],
    title,
  );
}

export function exportSupplierObligationsXlsx(
  {
    accounts,
    total,
  }: Pick<ReportResult<"obligations">["data"], "accounts" | "total">,
  selectedSupplierId?: string,
  order?: string,
) {
  const title = "Obligaciones por proveedora";
  const amounts = (
    row: Pick<
      typeof total,
      "knownObligations" | "eligible" | "waiting" | "buyingPower"
    >,
  ) => [
    { amount: row.knownObligations },
    { amount: row.eligible },
    { amount: row.waiting },
    { amount: row.buyingPower },
  ];
  const rows = accounts
    .filter(({ id }) => !selectedSupplierId || id === selectedSupplierId)
    .map((row) => [
      row.label,
      (row.archived ? "Archivada" : "Activa") +
        (row.openingPending ? " · arrastre pendiente" : ""),
      ...amounts(row),
    ]);
  if (order) {
    const column = Number(order[0]);
    const direction = order.endsWith("-desc") ? -1 : 1;
    rows.sort((left, right) => {
      const a = left[column]!;
      const b = right[column]!;
      if (typeof a === "object" && typeof b === "object") {
        const difference =
          BigInt(a.amount.replace(".", "")) - BigInt(b.amount.replace(".", ""));
        return direction * (difference < 0n ? -1 : difference > 0n ? 1 : 0);
      }
      return (
        direction *
        String(a).localeCompare(String(b), "es-AR", { numeric: true })
      );
    });
  }
  return writeWorkbook(
    [
      formatReportSheet({
        name: title,
        title,
        headers: [
          "Proveedora",
          "Estado",
          "Obligación conocida",
          "Retirable",
          "En espera",
          "Poder de compra",
        ],
        rows: [...rows, ["Total", "—", ...amounts(total)]],
        endAlignedHeaders: [2, 3, 4, 5],
      }),
    ],
    title,
  );
}

type CatalogSheet = Omit<WorkbookSheet, "rows" | "headers"> & {
  rows: ExportRow[];
  headers?: ExportRow;
};

function catalogSheets(report: CatalogAnalytics): CatalogSheet[] {
  const statuses = {
    available: "Disponible",
    sold: "Vendida",
    returned: "Devuelta",
    donated: "Donada",
  };
  return [
      {
        title: "Analítica de catálogo",
        name: "Resumen",
        rows: [
          ["Fuente", "Google Analytics"],
          ["Desde", { date: report.from }],
          ["Hasta", { date: report.to }],
          ["Visitas al catálogo", report.visits],
          ["Vistas de prendas", report.views],
          [
            "Medición",
            report.status === "ready"
              ? "Disponible"
              : "Sin medición para el período",
          ],
        ],
      },
      {
        title: "Prendas más consultadas",
        name: "Prendas",
        headers: [
          "ID de prenda",
          "Prenda",
          "Categoría actual",
          "Vistas",
          "% de vistas del período",
          "Estado actual",
        ],
        rows: report.items.map((item) => [
          item.id,
          item.label ?? "Prenda sin identificar",
          item.category ??
            (item.inventoryStatus ? "Sin categoría" : "Sin vínculo"),
          item.views,
          report.views ? { percent: item.views / report.views } : null,
          item.inventoryStatus
            ? statuses[item.inventoryStatus]
            : "Sin vínculo con inventario",
        ]),
        endAlignedHeaders: [3, 4],
      },
  ];
}

export function exportCatalogXlsx(report: CatalogAnalytics) {
  return writeWorkbook(catalogSheets(report).map(formatReportSheet), "Analítica de catálogo");
}

export function exportCatalogCsv(report: CatalogAnalytics) {
  return encodeReportCsv(catalogSheets(report).flatMap(({ title, headers, rows }, index) => [
    ...(index > 0 ? [[]] : []),
    [title],
    ...(headers ? [headers] : []),
    ...rows,
  ]));
}
