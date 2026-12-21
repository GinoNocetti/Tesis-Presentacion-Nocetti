import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Kysely } from "kysely";
import type { DatabaseSchema } from "../apps/api/src/database/types.js";
import { InventoryService } from "../apps/api/src/modules/f03/application/inventory-service.js";
import { PricingService } from "../apps/api/src/modules/f03/application/pricing-service.js";
import type { PrivateMediaStore } from "../apps/api/src/modules/f03/infrastructure/media-store.js";
import { setPublication } from "../apps/api/src/modules/f10/publication.js";
import { OrdersService } from "../apps/api/src/modules/f11/orders.js";

export async function f11FunctionalFixtures(
  db: Kysely<DatabaseSchema>,
  media: PrivateMediaStore,
  actorId: string,
) {
  const now = new Date();
  const tariffLabel = "F11 · Validación de precio";
  const pricing = new PricingService(db);
  const inventory = new InventoryService(db, media);
  const productName = "Camisa de ensayo para cambio de precio F11";
  const item = await db
    .selectFrom("inventory_items")
    .select(["id", "code"])
    .where("product_name", "=", productName)
    .executeTakeFirst();
  let code = item?.code;
  if (!code) {
    if (
      !(await pricing.listTariffs()).some(({ label }) => label === tariffLabel)
    )
      await pricing.upsertTariff(
        { label: tariffLabel, priceCents: 1000000 },
        now,
      );
    const model = await db
      .selectFrom("inventory_items")
      .select(["supplier_id", "category_id", "subcategory_id", "segment_id"])
      .where("catalog_published", "=", true)
      .where("category_id", "is not", null)
      .where("subcategory_id", "is not", null)
      .where("segment_id", "is not", null)
      .orderBy("code")
      .executeTakeFirstOrThrow();
    const created = await inventory.create(
      {
        supplierId: model.supplier_id,
        categoryId: model.category_id!,
        subcategoryId: model.subcategory_id!,
        segmentId: model.segment_id!,
        productName,
        tariffLabel,
        color: "Blanco",
        size: "M",
      },
      actorId,
      "f11-functional-price-scenario",
      now,
    );
    const image = await readFile(
      path.resolve("scripts/fixtures/f10-photos/lino.jpg"),
    );
    await inventory.addPhoto(created.id, image, "image/jpeg", actorId);
    await setPublication(
      db,
      created.id,
      true,
      (await inventory.get(created.id)).item.version,
      actorId,
      now,
    );
    code = created.code;
  }

  const email = "vencido-f11@example.invalid";
  let expired = await db
    .selectFrom("digital_orders")
    .select(["id", "code"])
    .where("customer_email", "=", email)
    .executeTakeFirst();
  if (!expired) {
    const beforeExpiry = new Date(now.getTime() - 15 * 86_400_000);
    const orders = new OrdersService(db, () => beforeExpiry);
    const cart = await orders.cart([code]);
    const receipt = await orders.create(
      "11000000-0000-4000-8000-000000000099",
      {
        codes: [code],
        name: "Pedido sintético para vencimiento",
        email,
        revision: cart.revision,
      },
    );
    expired = await db
      .selectFrom("digital_orders")
      .select(["id", "code"])
      .where("code", "=", receipt.code)
      .executeTakeFirstOrThrow();
  }
  return { garment: code, tariff: tariffLabel, expired };
}
