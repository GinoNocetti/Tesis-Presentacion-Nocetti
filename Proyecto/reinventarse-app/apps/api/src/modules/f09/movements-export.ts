import { portalMovementLabels } from "@reinventarse/contracts";
import type { Kysely } from "kysely";
import type { DatabaseSchema } from "../../database/types.js";
import { writeWorkbook, type ExportRow } from "../../exports/xlsx.js";
import { PortalQueries } from "./queries.js";

const localTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Argentina/Cordoba",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function purchaseCells(products: string[]) {
  if (!products.length) return [];
  const cells = ["Prendas compradas"];
  let lines = 1;
  for (const product of products) {
    const name = product.replace(/\s+/g, " ").trim();
    const estimatedLines = Math.max(1, Math.ceil(name.length / 35));
    // Keep each cell within Excel's maximum visible row height.
    if (lines + estimatedLines > 22) {
      cells.push(name);
      lines = estimatedLines;
    } else {
      cells[cells.length - 1] += "\n" + name;
      lines += estimatedLines;
    }
  }
  return cells;
}

export async function exportPortalMovements(
  database: Kysely<DatabaseSchema>,
  supplierId: string,
) {
  const movements = await database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (transaction) => {
      const queries = new PortalQueries(transaction);
      const rows: {
        dateTime: string;
        label: string;
        products: string[];
        details: ExportRow;
      }[] = [];
      let after: string | undefined;
      do {
        const page = await queries.movementExportPage(supplierId, after);
        for (const movement of page.items) {
          rows.push({
            dateTime: localTime.format(new Date(movement.at)).replace(" ", "T"),
            label: portalMovementLabels[movement.kind],
            products:
              movement.kind === "purchase"
                ? purchaseCells(movement.purchasedProducts)
                : movement.product
                  ? [movement.product]
                  : [],
            details: [
              movement.corrected ? "Sí" : "No",
              { amount: movement.benefit },
              movement.resultingBalance === undefined
                ? null
                : { amount: movement.resultingBalance },
              { amount: movement.amount },
            ],
          });
        }
        after = page.next ?? undefined;
      } while (after);
      return rows;
    });
  const productColumns = movements.reduce(
    (max, movement) => Math.max(max, movement.products.length),
    1,
  );
  const title = "Movimientos de mi cuenta";
  return writeWorkbook(
    [
      {
        title,
        name: "Movimientos",
        headers: [
          "Fecha y hora",
          "Movimiento",
          "Prendas involucradas",
          ...Array.from(
            { length: productColumns - 1 },
            (_, index) => `Prendas involucradas (cont. ${index + 1})`,
          ),
          "Incluye corrección",
          "Beneficio",
          "Saldo restante",
          "Importe",
        ],
        rows: movements.map(({ dateTime, label, products, details }) => [
          { dateTime },
          label,
          ...Array.from(
            { length: productColumns },
            (_, index) => products[index] ?? null,
          ),
          ...details,
        ]),
        fitContents: true,
        mergeTitleAcross: 6 + productColumns,
        topAlignBody: true,
        endAlignedHeaders: [
          0,
          productColumns + 3,
          productColumns + 4,
          productColumns + 5,
        ],
      },
    ],
    title,
  );
}
