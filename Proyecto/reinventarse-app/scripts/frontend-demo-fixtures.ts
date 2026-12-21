import type { Kysely } from "kysely";
import type { SaleQuoteRequest } from "@reinventarse/contracts";
import type { DatabaseSchema } from "../apps/api/src/database/types.js";
import { InventoryService } from "../apps/api/src/modules/f03/application/inventory-service.js";
import { SupplierService } from "../apps/api/src/modules/f03/application/supplier-service.js";
import { EconomicService } from "../apps/api/src/modules/f04/application/economic-service.js";
import { SalesService } from "../apps/api/src/modules/f05/application/sales-service.js";
import { CashOperations } from "../apps/api/src/modules/f06/application/operations.js";
import type { StaffActor } from "../apps/api/src/modules/security/application/admin-session-service.js";

export async function seedFrontendFund(
  db: Kysely<DatabaseSchema>,
  actor: StaffActor,
) {
  await new EconomicService(db).recordOpeningFund(actor, "frontend-demo-fund", {
    cash: "180000.00",
    transfer: "140000.00",
  });
}

export async function seedFrontendDemo(
  db: Kysely<DatabaseSchema>,
  actor: StaffActor,
) {
  const suppliers = new SupplierService(db);
  const inventory = new InventoryService(db, null);
  const sales = new SalesService(db);
  const cash = new CashOperations(db);
  const now = new Date();
  const category = (await inventory.listClassifications("category")).find(
    ({ name }) => name === "Camisas",
  );
  if (!category) throw new Error("Falta la categoría sintética Camisas.");
  const infant =
    (await inventory.listClassifications("segment")).find(
      ({ name }) => name === "Infantil",
    ) ??
    (await inventory.createClassification(
      "segment",
      "Infantil",
      undefined,
      now,
    ));

  for (let index = 1; index <= 22; index++) {
    const label = String(index).padStart(2, "0");
    const supplier = await suppliers.create(
      {
        name:
          index === 22
            ? "Proveedora sintética con nombre extenso para verificar el ajuste de las columnas"
            : `Proveedora de demostración ${label}`,
        donationConsent:
          index % 3 === 0 ? "yes" : index % 3 === 1 ? "no" : "unknown",
        email: `prueba-${label}@example.invalid`,
      },
      actor.id,
      `frontend-demo-supplier-${label}`,
      now,
    );
    const item = await inventory.create(
      {
        supplierId: supplier.id,
        categoryId: category.id,
        ...(index % 4 === 0
          ? { segmentId: infant.id, size: "8" }
          : { size: "M" }),
        productName:
          index === 22
            ? "Camisa de demostración con una descripción larga para probar el ancho del listado"
            : `Camisa de demostración ${label}`,
        tariffLabel: "F10 · Azul",
        color: index % 2 ? "Celeste" : "Azul",
      },
      actor.id,
      `frontend-demo-item-${label}`,
      now,
    );
    // An earlier attempt may already have sold this item when restarting the demo.
    if (
      index <= 16 &&
      (await inventory.get(item.id)).item.status === "available"
    ) {
      const input: SaleQuoteRequest = {
        codes: [item.code],
        funding: { kind: "external" },
      };
      const quote = await sales.quote(actor, input);
      await sales.confirm(actor, `frontend-demo-sale-${label}`, {
        ...input,
        revision: quote.revision,
        external: {
          amount: quote.external,
          method: index % 2 ? "cash" : "transfer",
        },
      });
    }
    if (index <= 12) {
      await cash.registerDirect(
        actor,
        `frontend-demo-cash-${label}`,
        index % 3 === 0
          ? {
              kind: "contribution",
              method: "transfer",
              amount: "1550.00",
              partnerId: actor.id,
            }
          : {
              kind: "expense",
              method: index % 2 ? "cash" : "transfer",
              amount: "780.50",
              concept: `Gasto sintético de demostración ${label}`,
            },
      );
    }
  }
}
