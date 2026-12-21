import {
  integer,
  reportMoney,
  type ChartSeries,
  type Point,
  type ReportTable,
} from "./report-model.js";

export type ReportPresentation = {
  report: string;
  period?: string;
  filters: string[];
  canExport: boolean;
};

export const reportWorkbookMime =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export async function downloadReportFile(
  path: string,
  filename: string,
  mime: string,
  signal: AbortSignal,
) {
  const response = await fetch(path, {
    credentials: "same-origin",
    signal,
    headers: { Accept: mime },
  });
  if (response.status === 401)
    window.dispatchEvent(new Event("reinventarse:session-invalid"));
  if (!response.ok || !response.headers.get("content-type")?.startsWith(mime))
    throw new Error("Descarga indisponible");
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const reportPercent = new Intl.NumberFormat("es-AR", {
  style: "percent",
  maximumFractionDigits: 1,
});

export function formatValue(unit: ChartSeries["unit"], value: Point["value"]) {
  return unit === "ARS"
    ? reportMoney(String(value))
    : integer.format(Number(value));
}

export function reportDifference(
  unit: ChartSeries["unit"],
  primary: Point["value"],
  comparison: Point["value"],
) {
  if (unit !== "ARS") return Number(primary) - Number(comparison);
  const minor = (value: Point["value"]) => {
    const [whole, cents = ""] = String(value).split(".");
    return BigInt(whole + cents.padEnd(2, "0"));
  };
  const difference = minor(primary) - minor(comparison);
  const digits = (difference < 0n ? -difference : difference)
    .toString()
    .padStart(3, "0");
  return (
    (difference < 0n ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2)
  );
}

export const reportSlug = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export function downloadReportTable(
  table: ReportTable,
  rows: ReportTable["rows"],
  context: ReportPresentation,
) {
  const csvRows = [
    ["Reinventarse · " + context.report],
    [table.title],
    ...(context.period ? [["Período", context.period]] : []),
    ...context.filters.map((filter) => [filter]),
    table.columns,
    ...rows,
    ...(table.total ? [table.total] : []),
  ];
  const csv = csvRows
    .map((row) =>
      row
        .map((cell) => {
          const text = String(cell);
          const amount = /^([−-]?)\$\s*([\d.]+(?:,\d{2})?)$/.exec(text);
          const value = amount
            ? (amount[1] ? "-" : "") + amount[2]!.replaceAll(".", "")
            : typeof cell === "number"
              ? text.replace(".", ",")
              : /^[\s\p{Cf}]*[=+@-]|^[\t\r\n]/u.test(text)
                ? "'" + text
                : text;
          return `"${value.replaceAll('"', '""')}"`;
        })
        .join(";"),
    )
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob(["\uFEFF", csv, "\r\n"], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `reinventarse-${reportSlug(table.title)}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
