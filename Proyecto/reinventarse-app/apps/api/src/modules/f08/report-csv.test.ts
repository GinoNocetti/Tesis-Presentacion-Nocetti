import { inflateRawSync } from "node:zlib";
import { expect, it } from "vitest";
import { exportReportCsv } from "./report-csv.js";
import {
  exportInventorySubcategoriesXlsx,
  exportReportXlsx,
  exportSupplierObligationsXlsx,
} from "./report-xlsx.js";

const inventoryFixture = {
  snapshot: {
    at: "2026-11-10T10:00:00Z",
    revision: "1:1:",
    source: "postgresql",
    currency: "ARS",
    zone: "America/Argentina/Cordoba",
  },
  scope: "inventory",
  data: {
    filters: {},
    on: "2026-11-10",
    units: 2,
    availableUnits: 2,
    privateContact: "inner-secret",
    groups: [
      { dimension: "category", key: null, label: " \t=1+2", units: 1 },
      {
        dimension: "category",
        key: "synthetic",
        label: 'Una; "otra"',
        units: 1,
      },
    ],
  },
};

it("resguarda fórmulas y conserva los datos del CSV", () => {
  const csv = exportReportCsv("inventory", inventoryFixture);
  expect(csv).toContain(`"' \t=1+2";"1";""`);
  expect(csv).toContain(`"Una; ""otra""";"1";"synthetic"`);
  expect(csv).toContain('"Inventario al";"10/11/2026"');
  expect(csv).not.toContain("inner-secret");
  expect(csv.startsWith("\uFEFF")).toBe(true);
});

function workbookFiles(zip: Buffer) {
  const files = new Map<string, string>();
  for (let offset = 0; zip.readUInt32LE(offset) === 0x04034b50;) {
    const length = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const start = offset + 30 + nameLength + zip.readUInt16LE(offset + 28);
    const name = zip.subarray(offset + 30, offset + 30 + nameLength).toString();
    files.set(
      name,
      inflateRawSync(zip.subarray(start, start + length)).toString(),
    );
    offset = start + length;
  }
  return files;
}

it("empaqueta las hojas con fechas y cantidades tipadas y nombres tratados como texto", () => {
  const files = workbookFiles(exportReportXlsx("inventory", inventoryFixture));
  expect(files.get("xl/workbook.xml")).toContain('name="Resumen"');
  const summary = files.get("xl/worksheets/sheet1.xml");
  expect(summary).toMatch(/s="(?:13|18)"><v>[0-9]+<\/v>/);
  expect(summary).toContain('<mergeCell ref="A1:B1"/>');
  const groups = [...files.values()].find((file) =>
    file.includes("Una; &quot;otra&quot;"),
  );
  expect(groups).toContain('<mergeCell ref="A1:C1"/>');
  expect(groups).toContain('<pane ySplit="2" topLeftCell="A3"');
  expect(groups).toContain('<autoFilter ref="A2:C4"/>');
  expect(groups).toContain('<c r="B4" s="16"><v>1</v></c>');
  const content = [...files.values()].join("\n");
  expect(content).toContain("=1+2</t>");
  expect(content).toContain("Una; &quot;otra&quot;");
  expect(content).not.toContain("<f>");
  expect(content).not.toContain("inner-secret");
  expect(content).toContain("<autoFilter");
});

it("exporta solo Grupo y Prendas de Subcategorías con el orden solicitado", () => {
  const files = workbookFiles(
    exportInventorySubcategoriesXlsx(
      [
        {
          dimension: "category",
          key: "1",
          label: "Categoría fuera de la tabla",
          units: 20,
        },
        { dimension: "subcategory", key: "2", label: "Tejidos", units: 7 },
        { dimension: "subcategory", key: null, label: null, units: 2 },
        { dimension: "subcategory", key: "3", label: "=Abrigos", units: 1 },
      ],
      "count-asc",
    ),
  );
  const sheet = files.get("xl/worksheets/sheet1.xml");
  expect(files.get("xl/workbook.xml")).toContain('name="Subcategorías"');
  expect(sheet).toContain('<autoFilter ref="A2:B5"/>');
  expect(sheet).toContain('<mergeCell ref="A1:B1"/>');
  expect(sheet).toContain(">Grupo</t>");
  expect(sheet).toContain(">Prendas</t>");
  expect(sheet).toContain('r="A3" s="10" t="inlineStr"');
  expect(sheet).toContain(">=Abrigos</t>");
  expect(sheet).toContain('<c r="B3" s="10"><v>1</v></c>');
  expect(sheet).toContain(">Sin clasificar</t>");
  expect(sheet).toContain('<c r="B4" s="16"><v>2</v></c>');
  expect(sheet).toContain('<c r="B5" s="10"><v>7</v></c>');
  expect(sheet).not.toContain("Categoría fuera de la tabla");
  expect(sheet).not.toContain("<f>");
});

it("exporta la proveedora seleccionada con importes numéricos y conserva el total del informe", () => {
  const amounts = {
    knownObligations: "200.00",
    eligible: "100.00",
    waiting: "100.00",
    buyingPower: "240.00",
  };
  const accounts = [
    {
      ...amounts,
      id: "seleccionada",
      label: "Proveedora de prueba A",
      archived: false,
      openingPending: true,
    },
    {
      ...amounts,
      id: "otra",
      label: "Proveedora de prueba B",
      archived: false,
      openingPending: false,
    },
  ];
  const total = { ...amounts, knownObligations: "400.00", pendingAccounts: 1 };
  const files = workbookFiles(
    exportSupplierObligationsXlsx({ accounts, total }, accounts[0]!.id),
  );
  const sheet = files.get("xl/worksheets/sheet1.xml");
  expect(sheet).toContain("Proveedora de prueba A");
  expect(sheet).toContain("Activa · arrastre pendiente");
  expect(sheet).not.toContain("Proveedora de prueba B");
  expect(sheet).toContain('<c r="C3" s="12"><v>200.00</v></c>');
  expect(sheet).toContain('<c r="C4" s="6"><v>400.00</v></c>');
  expect(sheet).toContain('<autoFilter ref="A2:F3"/>');
});
