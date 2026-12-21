import { crc32, deflateRawSync } from "node:zlib";

export const workbookMime =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const spreadsheet = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const officeRelationship =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const relationship =
  "http://schemas.openxmlformats.org/package/2006/relationships";
const contentType =
  "http://schemas.openxmlformats.org/package/2006/content-types";
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const prefix = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
const green = "FF285D48";
const leaf = "FFE5EEE8";
const warm = "FFFAF6ED";

const reportStyles = {
  band: 16,
  amount: 17,
  date: 18,
  dateTime: 19,
  percent: 20,
  wrapped: 21,
  title: 22,
} as const;

export type ExportCell =
  | string
  | number
  | null
  | { amount: string }
  | { percent: number }
  | { date: string }
  | { dateTime: string };
export type ExportRow = ExportCell[];
export type WorkbookSheet = {
  title: string;
  name: string;
  headers?: ExportRow;
  rows: ExportRow[];
  fitContents?: boolean;
  mergeTitleAcross?: number;
  topAlignBody?: boolean;
  endAlignedHeaders?: readonly number[];
  reportLayout?: boolean;
};

function escapeXml(value: string) {
  return value
    .replace(/\p{Cc}/gu, (character) =>
      character.charCodeAt(0) >= 32 || "\t\r\n".includes(character)
        ? character
        : "\uFFFD",
    )
    .replace(/[\uFFFE\uFFFF]/g, "\uFFFD")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function zip(entries: Map<string, string>) {
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [entry, value] of entries) {
    const name = Buffer.from(entry);
    const plain = Buffer.from(value);
    const data = deflateRawSync(plain);
    const checksum = crc32(plain);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(33, 12); // DOS date 1980-01-01.
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(plain.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, local.length);
    central.writeUInt32LE(offset, 42);
    directory.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const metadata = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.size, 8);
  end.writeUInt16LE(entries.size, 10);
  end.writeUInt32LE(metadata.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, metadata, end]);
}

function inline(cell: string, ref: string, style: number) {
  return (
    '<c r="' +
    ref +
    '" s="' +
    style +
    '" t="inlineStr"><is><t xml:space="preserve">' +
    escapeXml(cell) +
    "</t></is></c>"
  );
}

function cellXml(cell: ExportCell, ref: string, style: number): string {
  const banded = style === reportStyles.band;
  if (cell === null) return "";
  if (typeof cell === "string") return inline(cell, ref, style);
  if (typeof cell === "number")
    return '<c r="' + ref + '" s="' + style + '"><v>' + cell + "</v></c>";
  if ("percent" in cell)
    return (
      '<c r="' +
      ref +
      '" s="' +
      (banded ? reportStyles.percent : 15) +
      '"><v>' +
      cell.percent +
      "</v></c>"
    );
  if ("dateTime" in cell) {
    const serial =
      (Date.parse(cell.dateTime + "Z") - Date.UTC(1899, 11, 30)) / 86_400_000;
    return serial >= 61
      ? '<c r="' +
          ref +
          '" s="' +
          (banded ? reportStyles.dateTime : style === 10 ? 11 : 7) +
          '"><v>' +
          serial +
          "</v></c>"
      : inline(cell.dateTime.replace("T", " "), ref, style);
  }
  if ("date" in cell) {
    // Excel's serials retain its historical leap-year compatibility.
    const millis = Date.parse(cell.date + "T00:00:00Z");
    const days = (millis - Date.UTC(1899, 11, 31)) / 86_400_000;
    if (days < 1)
      return inline(cell.date.split("-").reverse().join("/"), ref, style);
    const serial = days + (days >= 60 ? 1 : 0);
    return (
      '<c r="' +
      ref +
      '" s="' +
      (banded ? reportStyles.date : style === 10 ? 13 : 4) +
      '"><v>' +
      serial +
      "</v></c>"
    );
  }
  // Excel preserves 15 significant digits. Keep exceptional values exact as text.
  if (cell.amount.replace(/^-?0*/, "").replace(".", "").length > 15)
    return inline("$" + cell.amount.replace(".", ","), ref, style);
  return (
    '<c r="' +
    ref +
    '" s="' +
    (style === 2 ? 6 : banded ? reportStyles.amount : style === 10 ? 12 : 3) +
    '"><v>' +
    cell.amount +
    "</v></c>"
  );
}

function col(index: number) {
  return String.fromCharCode(65 + index);
}

function visibleLength(cell: ExportCell, fitContents?: boolean) {
  if (cell === null) return 0;
  if (fitContents && typeof cell === "string")
    return cell
      .split(/\r?\n/)
      .reduce((max, line) => Math.max(max, line.length), 0);
  if (typeof cell !== "object") return String(cell).length;
  if ("amount" in cell) return cell.amount.length + 5;
  if ("percent" in cell) return 8;
  return "dateTime" in cell ? 18 : 12;
}

function worksheet(sheet: WorkbookSheet, workbookTitle: string) {
  const title: ExportRow = [sheet.headers ? sheet.title : workbookTitle];
  const mergeTitleAcross = sheet.mergeTitleAcross ?? 1;
  while (title.length < mergeTitleAcross) title.push("");
  const rows = sheet.headers
    ? [title, sheet.headers, ...sheet.rows]
    : [title, ...sheet.rows];
  const columns = rows.reduce((max, row) => Math.max(max, row.length), 1);
  if (rows.length > 1_048_576 || columns > 26)
    throw new RangeError("El informe supera el tamaño de la hoja");
  const widths = Array.from({ length: columns }, (_, i): number =>
    sheet.fitContents ? 12 : i === 0 ? 28 : 13,
  );
  rows.forEach((row, rowIndex) => {
    if (sheet.fitContents && rowIndex === 0) return;
    row.forEach((cell, i) => {
      const padding =
        sheet.headers && rowIndex === 1 && sheet.endAlignedHeaders?.includes(i)
          ? 7
          : 4;
      widths[i] = Math.min(
        54,
        Math.max(widths[i]!, visibleLength(cell, sheet.fitContents) + padding),
      );
    });
  });
  const body = rows
    .map((row, rowIndex) => {
      const bodyIndex = rowIndex - (sheet.headers ? 2 : 1);
      const banded = Boolean(sheet.reportLayout && bodyIndex % 2 === 1);
      const style =
        rowIndex === 0
          ? sheet.reportLayout
            ? reportStyles.title
            : mergeTitleAcross > 1
              ? 9
              : 1
          : (sheet.headers && rowIndex === 1) || row[0] === "Total"
            ? 2
            : banded
              ? reportStyles.band
              : sheet.topAlignBody
                ? 10
                : 0;
      let lines = 1;
      const cells = row.map((cell, i) => {
        if (
          sheet.fitContents &&
          (style === 0 || style === 10 || style === reportStyles.band) &&
          typeof cell === "string"
        ) {
          const capacity = widths[i]! - 4;
          const wrapped = cell
            .split(/\r?\n/)
            .reduce(
              (count, line) =>
                count +
                (line.length <= capacity
                  ? 1
                  : Math.ceil(line.length / (capacity * 0.75))),
              0,
            );
          if (wrapped > 1) {
            lines = Math.max(lines, wrapped + 1);
            return cellXml(
              cell,
              col(i) + (rowIndex + 1),
              banded ? reportStyles.wrapped : 8,
            );
          }
        }
        const alignEnd =
          sheet.headers &&
          rowIndex === 1 &&
          sheet.endAlignedHeaders?.includes(i);
        return cellXml(cell, col(i) + (rowIndex + 1), alignEnd ? 14 : style);
      });
      return (
        '<row r="' +
        (rowIndex + 1) +
        '"' +
        (rowIndex === 0
          ? sheet.reportLayout
            ? ' ht="32" customHeight="1"'
            : ' ht="26" customHeight="1"'
          : style === 2
            ? ' ht="23" customHeight="1"'
            : lines > 1
              ? ' ht="' + Math.min(409, 15 * lines) + '" customHeight="1"'
              : sheet.reportLayout
                ? ' ht="19" customHeight="1"'
                : "") +
        ">" +
        cells.join("") +
        "</row>"
      );
    })
    .join("");
  const cols = widths
    .map(
      (width, i) =>
        '<col min="' +
        (i + 1) +
        '" max="' +
        (i + 1) +
        '" width="' +
        width +
        '" customWidth="1"/>',
    )
    .join("");
  const last = col(columns - 1);
  const filter =
    sheet.headers && sheet.rows.length
      ? '<autoFilter ref="A2:' +
        last +
        (sheet.rows.at(-1)?.[0] === "Total" ? rows.length - 1 : rows.length) +
        '"/>'
      : "";
  return (
    xml +
    '<worksheet xmlns="' +
    spreadsheet +
    '"><sheetViews><sheetView workbookViewId="0"' +
    (sheet.reportLayout ? ' showGridLines="0"' : "") +
    ">" +
    (sheet.headers
      ? '<pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/>'
      : "") +
    "</sheetView></sheetViews><cols>" +
    cols +
    "</cols><sheetData>" +
    body +
    "</sheetData>" +
    filter +
    (mergeTitleAcross > 1
      ? '<mergeCells count="1"><mergeCell ref="A1:' +
        col(mergeTitleAcross - 1) +
        '1"/></mergeCells>'
      : "") +
    "</worksheet>"
  );
}

const styles =
  xml +
  '<styleSheet xmlns="' +
  spreadsheet +
  '">' +
  '<numFmts count="4"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/><numFmt numFmtId="166" formatCode="&quot;$&quot;#,##0"/><numFmt numFmtId="167" formatCode="dd/mm/yyyy hh:mm"/></numFmts>' +
  '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="' +
  green +
  '"/><name val="Calibri"/></font></fonts>' +
  '<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="' +
  green +
  '"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="' +
  leaf +
  '"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="' +
  warm +
  '"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="23">' +
  [
    [0, 0, 0],
    [0, 1, 2],
    [0, 2, 3],
    [164, 0, 0],
    [165, 0, 0],
    [166, 0, 0],
    [164, 2, 3],
    [167, 0, 0],
  ]
    .map(
      ([num, font, fill]) =>
        '<xf numFmtId="' +
        num +
        '" fontId="' +
        font +
        '" fillId="' +
        fill +
        '" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1" applyFont="1"/>',
    )
    .join("") +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
  [0, 167, 164, 165]
    .map(
      (format) =>
        '<xf numFmtId="' +
        format +
        '" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf>',
    )
    .join("") +
  '<xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1"><alignment horizontal="right" indent="1"/></xf>' +
  '<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  [0, 164, 165, 167, 10, 0]
    .map(
      (format, index) =>
        '<xf numFmtId="' +
        format +
        '" fontId="0" fillId="4" borderId="0" xfId="0" applyFill="1" applyNumberFormat="1" applyAlignment="1">' +
        (index === 5
          ? '<alignment vertical="top" wrapText="1"/>'
          : '<alignment vertical="top"/>') +
        "</xf>",
    )
    .join("") +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>' +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

export function writeWorkbook(sheets: WorkbookSheet[], title: string) {
  const files = new Map<string, string>();
  const relation = (id: number, type: string, target: string) =>
    '<Relationship Id="rId' +
    id +
    '" Type="' +
    officeRelationship +
    "/" +
    type +
    '" Target="' +
    target +
    '"/>';
  const relations = (body: string) =>
    xml +
    '<Relationships xmlns="' +
    relationship +
    '">' +
    body +
    "</Relationships>";
  const override = (part: string, type: string) =>
    '<Override PartName="/xl/' +
    part +
    '" ContentType="' +
    prefix +
    type +
    '+xml"/>';
  files.set(
    "_rels/.rels",
    relations(relation(1, "officeDocument", "xl/workbook.xml")),
  );
  files.set(
    "[Content_Types].xml",
    xml +
      '<Types xmlns="' +
      contentType +
      '">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      override("workbook.xml", "sheet.main") +
      override("styles.xml", "styles") +
      sheets
        .map((_, index) =>
          override("worksheets/sheet" + (index + 1) + ".xml", "worksheet"),
        )
        .join("") +
      "</Types>",
  );
  files.set(
    "xl/_rels/workbook.xml.rels",
    relations(
      sheets
        .map((_, index) =>
          relation(
            index + 1,
            "worksheet",
            "worksheets/sheet" + (index + 1) + ".xml",
          ),
        )
        .join("") + relation(sheets.length + 1, "styles", "styles.xml"),
    ),
  );
  files.set(
    "xl/workbook.xml",
    xml +
      '<workbook xmlns="' +
      spreadsheet +
      '" xmlns:r="' +
      officeRelationship +
      '"><bookViews><workbookView/></bookViews><sheets>' +
      sheets
        .map((sheet, index) => {
          return (
            '<sheet name="' +
            escapeXml(sheet.name) +
            '" sheetId="' +
            (index + 1) +
            '" r:id="rId' +
            (index + 1) +
            '"/>'
          );
        })
        .join("") +
      "</sheets></workbook>",
  );
  files.set("xl/styles.xml", styles);
  sheets.forEach((sheet, index) =>
    files.set(
      "xl/worksheets/sheet" + (index + 1) + ".xml",
      worksheet(sheet, title),
    ),
  );
  return zip(files);
}
