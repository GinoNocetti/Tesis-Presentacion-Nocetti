import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { sql, type Kysely } from "kysely";
import type {
  Correction,
  InventoryItem,
  SaleQuoteRequest,
} from "@reinventarse/contracts";
import type { DatabaseSchema } from "../apps/api/src/database/types.js";
import { withCoordinatedTransaction } from "../apps/api/src/database/connection.js";
import { HttpError } from "../apps/api/src/http/errors.js";
import { InventoryService } from "../apps/api/src/modules/f03/application/inventory-service.js";
import { PricingService } from "../apps/api/src/modules/f03/application/pricing-service.js";
import { SupplierService } from "../apps/api/src/modules/f03/application/supplier-service.js";
import { businessDate } from "../apps/api/src/modules/f03/domain/rules.js";
import type { PrivateMediaStore } from "../apps/api/src/modules/f03/infrastructure/media-store.js";
import { EconomicService } from "../apps/api/src/modules/f04/application/economic-service.js";
import { SalesService } from "../apps/api/src/modules/f05/application/sales-service.js";
import {
  readBalance,
  readCash,
} from "../apps/api/src/modules/f05/application/account-queries.js";
import { CashOperations } from "../apps/api/src/modules/f06/application/operations.js";
import { CorrectionsService } from "../apps/api/src/modules/f07/application/corrections.js";
import { setPublication } from "../apps/api/src/modules/f10/publication.js";
import { OrdersService } from "../apps/api/src/modules/f11/orders.js";
import { withOfflineActor } from "./thesis-fixtures.js";

const people = [
  ["Lucía Benítez", "lucia.benitez", "yes"],
  ["Paula Acosta", "paula.acosta", "no"],
  ["Marta Quiroga", "marta.quiroga", "yes"],
  ["Daniela Peralta", "daniela.peralta", "unknown"],
  ["Rocío Méndez", "rocio.mendez", "no"],
] as const;

const tariffs = {
  Rosa: 3_500_000,
  Azul: 3_000_000,
  Roja: 2_500_000,
  Verde: 2_000_000,
  Amarillo: 1_500_000,
  Naranja: 1_000_000,
};

// Modelo, subcategoría, segmento, color, talles, tarifa y archivos de producto.
type Model = readonly [
  string,
  string,
  "Mujeres" | "Niños",
  string,
  readonly [string, string, string],
  keyof typeof tariffs,
  string,
  string?,
];
const products: Readonly<Record<string, readonly Model[]>> = {
  Pantalones: [
    [
      "Jean recto azul",
      "Jeans",
      "Mujeres",
      "Azul",
      ["36", "38", "40"],
      "Azul",
      "existentes/jean.jpg",
      "detalle-1.jpg",
    ],
    [
      "Pantalón sastrero clásico",
      "Sastreros",
      "Mujeres",
      "Arena",
      ["38", "40", "42"],
      "Rosa",
      "existentes/sastrero.jpg",
    ],
    [
      "Pantalón cargo verde",
      "Cargo",
      "Niños",
      "Verde oliva",
      ["6", "8", "10"],
      "Verde",
      "pantalones-3.jpg",
    ],
    [
      "Chino liviano beige",
      "Chinos",
      "Niños",
      "Beige",
      ["8", "10", "12"],
      "Roja",
      "pantalones-4.jpg",
    ],
  ],
  "Pantalones cortos": [
    [
      "Short de jean celeste",
      "Shorts de jean",
      "Mujeres",
      "Celeste",
      ["36", "38", "40"],
      "Roja",
      "cortos-1.jpg",
    ],
    [
      "Bermuda de lino arena",
      "Bermudas",
      "Mujeres",
      "Arena",
      ["38", "40", "42"],
      "Azul",
      "cortos-2.jpg",
      "detalle-2.jpg",
    ],
    [
      "Bermuda corta de gabardina",
      "Bermudas",
      "Niños",
      "Azul",
      ["6", "8", "10"],
      "Amarillo",
      "cortos-3.jpg",
    ],
    [
      "Short cargo oliva",
      "Shorts cargo",
      "Niños",
      "Verde oliva",
      ["8", "10", "12"],
      "Verde",
      "cortos-4.jpg",
    ],
  ],
  Camisas: [
    [
      "Camisa de lino marfil",
      "Camisas de lino",
      "Mujeres",
      "Marfil",
      ["S", "M", "L"],
      "Rosa",
      "existentes/lino.jpg",
      "existentes/lino-detalle.jpg",
    ],
    [
      "Camisa a rayas celestes",
      "Camisas estampadas",
      "Mujeres",
      "Celeste",
      ["S", "M", "L"],
      "Azul",
      "existentes/rayas.jpg",
    ],
    [
      "Camisa de franela a cuadros",
      "Camisas estampadas",
      "Niños",
      "Terracota",
      ["6", "8", "10"],
      "Roja",
      "camisas-3.jpg",
    ],
    [
      "Camisa de algodón celeste",
      "Camisas lisas",
      "Niños",
      "Celeste",
      ["8", "10", "12"],
      "Verde",
      "camisas-4.jpg",
    ],
  ],
  Remeras: [
    [
      "Remera negra de cuello redondo",
      "Remeras lisas",
      "Mujeres",
      "Negro",
      ["S", "M", "L"],
      "Roja",
      "remeras-1.jpg",
    ],
    [
      "Remera blanca de algodón",
      "Remeras lisas",
      "Mujeres",
      "Blanco",
      ["S", "M", "L"],
      "Verde",
      "remeras-2.jpg",
    ],
    [
      "Remera básica verde salvia",
      "Remeras lisas",
      "Niños",
      "Verde",
      ["6", "8", "10"],
      "Naranja",
      "remeras-3.jpg",
    ],
    [
      "Remera a rayas amarillas",
      "Remeras estampadas",
      "Niños",
      "Amarillo",
      ["8", "10", "12"],
      "Amarillo",
      "remeras-4.jpg",
    ],
  ],
  Calzado: [
    [
      "Mocasines negros clásicos",
      "Mocasines",
      "Mujeres",
      "Negro",
      ["36", "37", "38"],
      "Rosa",
      "existentes/mocasines.jpg",
    ],
    [
      "Zapatos bajos color topo",
      "Zapatos bajos",
      "Mujeres",
      "Topo",
      ["36", "37", "38"],
      "Azul",
      "calzado-2.jpg",
    ],
    [
      "Zapatillas urbanas verdes",
      "Zapatillas",
      "Niños",
      "Verde",
      ["28", "29", "30"],
      "Roja",
      "calzado-3.jpg",
    ],
    [
      "Zapatillas de lona natural",
      "Zapatillas",
      "Niños",
      "Crudo",
      ["29", "30", "31"],
      "Roja",
      "calzado-4.jpg",
      "detalle-4.jpg",
    ],
  ],
};

const orderItems = new Set([35, 37, 38, 39, 40, 43, 46, 47, 50]);
const money = (amount: number) => amount.toFixed(2);
const mailDomain = "outlook.test";

const orders = [
  {
    buyer: "Tomás Vera",
    alias: "tomas.vera",
    dni: "12345671",
    indexes: [40],
    age: 22,
    state: "expired",
  },
  {
    buyer: "Silvia Núñez",
    alias: "silvia.nunez",
    dni: "12345672",
    indexes: [38, 39],
    age: 9,
    state: "completed",
  },
  {
    buyer: "Eva Salas",
    alias: "eva.salas",
    dni: "12345678",
    indexes: [35, 37],
    age: 8,
    state: "partial",
  },
  {
    buyer: "Nadia López",
    alias: "nadia.lopez",
    dni: "12345674",
    indexes: [47],
    age: 6,
    state: "discarded",
  },
  {
    buyer: "Andrea Díaz",
    alias: "andrea.diaz",
    dni: "12345675",
    indexes: [43, 46],
    age: 3,
    state: "pending",
  },
  {
    buyer: "Julieta Vidal",
    alias: "julieta.vidal",
    dni: "12345676",
    indexes: [50],
    age: 1,
    state: "pending",
  },
] as const;

const garmentAlternatives = [
  ["Jean de denim índigo", "Pantalón de jean de pierna recta"],
  ["Pantalón de vestir color arena", "Sastrero recto de tiro medio"],
  ["Cargo infantil color oliva", "Pantalón infantil con bolsillos laterales"],
  ["Chino infantil de gabardina clara", "Pantalón beige de corte chino"],
  ["Short de denim lavado", "Short vaquero celeste de corte recto"],
  ["Bermuda de lino con cordón", "Short de lino de cintura elástica"],
  ["Bermuda azul para niños", "Short infantil de gabardina azul"],
  ["Bermuda cargo de bolsillos amplios", "Short de algodón color oliva"],
  ["Camisa clara de lino con botones", "Camisa marfil de corte relajado"],
  ["Camisa celeste a rayas finas", "Camisa de poplina con rayado vertical"],
  ["Camisa infantil de cuadros terracota", "Camisa de franela de manga larga"],
  ["Camisa para niños de poplina celeste", "Camisa infantil lisa con cuello"],
  ["Remera lisa negra de algodón", "Camiseta negra de manga corta"],
  ["Remera blanca de cuello redondo", "Camiseta clara básica"],
  ["Remera infantil verde de manga corta", "Camiseta salvia de algodón"],
  [
    "Camiseta infantil a franjas amarillas",
    "Remera rayada en amarillo y crema",
  ],
  [
    "Calzado negro de vestir tipo mocasín",
    "Mocasines lisos de punta redondeada",
  ],
  ["Zapatos sin cordones color topo", "Calzado bajo de punta redonda"],
  ["Zapatillas infantiles color menta", "Calzado deportivo verde con cordones"],
  ["Zapatillas infantiles de lona cruda", "Calzado de lona crema con cordones"],
] as const;

// Corrige los rótulos ficticios en sus referencias de exhibición. Se usa solo en la base de defensa.
export async function polishDefense(db: Kysely<DatabaseSchema>) {
  await withCoordinatedTransaction(db, async (tx) => {
    const models = Object.values(products).flat();
    const items = await tx
      .selectFrom("inventory_items")
      .select(["id", "code", "product_name"])
      .orderBy("code")
      .execute();
    assert.equal(items.length, models.length * 3);
    assert.equal(models.length, garmentAlternatives.length);
    for (const [index, item] of items.entries()) {
      const model = index % models.length;
      const variant = Math.floor(index / models.length);
      const original = models[model]![0];
      const label =
        variant === 0 ? original : garmentAlternatives[model]![variant - 1]!;
      assert.equal(
        Number(item.code),
        index + 1,
        "La numeración no coincide con la carga de defensa.",
      );
      assert(
        item.product_name === original || item.product_name === label,
        "Hay una prenda fuera de la carga de defensa.",
      );
      if (item.product_name === label) continue;
      await tx
        .updateTable("inventory_items")
        .set({ product_name: label, version: sql<number>`version + 1` })
        .where("id", "=", item.id)
        .execute();
      await tx
        .updateTable("economic_sale_lines")
        .set({ product_name: label })
        .where("item_id", "=", item.id)
        .where("product_name", "=", original)
        .execute();
      await tx
        .updateTable("digital_order_lines")
        .set({ item_name: label })
        .where("item_id", "=", item.id)
        .where("item_name", "=", original)
        .execute();
      await sql`UPDATE inventory_item_history
        SET before_state = CASE WHEN before_state ->> 'productName' = ${original}
            THEN jsonb_set(before_state, '{productName}', to_jsonb(${label}::text)) ELSE before_state END,
          after_state = CASE WHEN after_state ->> 'productName' = ${original}
            THEN jsonb_set(after_state, '{productName}', to_jsonb(${label}::text)) ELSE after_state END
        WHERE inventory_item_id = ${item.id}
          AND (before_state ->> 'productName' = ${original} OR after_state ->> 'productName' = ${original})`.execute(
        tx,
      );
    }
    for (const [name, alias] of people) {
      const oldEmail = `${alias}@example.invalid`;
      const email = `${alias}@${mailDomain}`;
      const updated = await tx
        .updateTable("suppliers")
        .set({ email, version: sql<number>`version + 1` })
        .where("name", "=", name)
        .where("email", "=", oldEmail)
        .returning("id")
        .executeTakeFirst();
      const { id } =
        updated ??
        (await tx
          .selectFrom("suppliers")
          .select("id")
          .where("name", "=", name)
          .where("email", "=", email)
          .executeTakeFirstOrThrow());
      await sql`UPDATE supplier_history
        SET before_state = CASE WHEN before_state ->> 'email' = ${oldEmail}
            THEN jsonb_set(before_state, '{email}', to_jsonb(${email}::text)) ELSE before_state END,
          after_state = CASE WHEN after_state ->> 'email' = ${oldEmail}
            THEN jsonb_set(after_state, '{email}', to_jsonb(${email}::text)) ELSE after_state END
        WHERE supplier_id = ${id}
          AND (before_state ->> 'email' = ${oldEmail} OR after_state ->> 'email' = ${oldEmail})`.execute(
        tx,
      );
    }
    for (const [index, order] of orders.entries()) {
      const [name, surname] = order.buyer.split(" ") as [string, string];
      const email = `${order.alias}@${mailDomain}`;
      const updated = await tx
        .updateTable("digital_orders")
        .set({
          customer_name: name,
          customer_surname: surname,
          customer_dni: order.dni,
          customer_email: email,
        })
        .where("customer_name", "=", order.buyer)
        .where("customer_email", "in", [
          email,
          `pedido-${index + 1}@example.invalid`,
        ])
        .executeTakeFirst();
      if (updated.numUpdatedRows === 0n) {
        await tx
          .selectFrom("digital_orders")
          .select("id")
          .where("customer_email", "=", email)
          .where("customer_name", "=", name)
          .where("customer_surname", "=", surname)
          .where("customer_dni", "=", order.dni)
          .executeTakeFirstOrThrow();
      }
    }
  });
}

export async function seedDefense(
  db: Kysely<DatabaseSchema>,
  media: PrivateMediaStore,
  socia: string,
  root: string,
) {
  const anchorFile = path.join(root, "seed-date");
  await writeFile(anchorFile, new Date().toISOString(), { flag: "wx" }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    },
  );
  const anchor = new Date(await readFile(anchorFile, "utf8"));
  const daysAgo = (days: number) => new Date(+anchor - days * 86_400_000);
  const businessDay = (days: number) => businessDate(daysAgo(days));

  await withOfflineActor(db, socia, anchor, async (actor, atFixtureTime) => {
    const supplierService = new SupplierService(db);
    const inventory = new InventoryService(db, media, true);
    const pricing = new PricingService(db);
    const supplierIds: string[] = [];
    for (const [index, [name, address, donationConsent]] of people.entries()) {
      const supplier = await supplierService.create(
        {
          name,
          donationConsent,
          email: `${address}@${mailDomain}`,
        },
        actor.id,
        `defensa-proveedora-${index}`,
        daysAgo(1155),
      );
      supplierIds.push(supplier.id);
    }
    const supplier = (index: number) => supplierIds[index]!;
    await atFixtureTime(daysAgo(100));
    const economics = new EconomicService(db, () => daysAgo(100));
    const conditions = await economics.getConditions(actor);
    await economics.changeConditions(actor, "defensa-porcentajes", {
      expectedVersion: conditions.version,
      monetarySupplierBps: 5000,
      monetaryBusinessBps: 5000,
      reinvestmentSupplierBps: 6000,
      reinvestmentBusinessBps: 4000,
    });
    await economics.recordOpeningFund(actor, "defensa-fondo", {
      cash: "200000.00",
      transfer: "140000.00",
    });
    await economics.recordOpeningBalances(actor, "defensa-arrastres", {
      sourceKey: "cierre-anterior-de-la-feria",
      entries: (
        [
          [0, 28000],
          [1, 14000],
          [4, 11000],
        ] as const
      ).map(([index, amount]) => ({
        supplierId: supplier(index),
        sourceReference: `cierre-saldo-${index + 1}`,
        amount: money(amount),
      })),
    });

    for (const [label, priceCents] of Object.entries(tariffs)) {
      if (
        !(await pricing.listTariffs()).some((tariff) => tariff.label === label)
      )
        await pricing.upsertTariff({ label, priceCents }, daysAgo(1154));
    }
    type ClassificationKind = Parameters<
      InventoryService["createClassification"]
    >[0];
    async function classification(
      kind: ClassificationKind,
      name: string,
      parentId?: string,
    ) {
      return (
        (await inventory.listClassifications(kind, parentId)).find(
          (entry) => entry.name === name,
        ) ?? inventory.createClassification(kind, name, parentId, daysAgo(1154))
      );
    }
    const women = await classification("segment", "Mujeres");
    const children = await classification("segment", "Niños");
    const items: InventoryItem[] = [];
    const photos = new Map<string, Buffer>();
    async function photo(file: string) {
      const existing = photos.get(file);
      if (existing) return existing;
      const photoPath = file.startsWith("existentes/")
        ? path.join("scripts", "fixtures", "f10-photos", path.basename(file))
        : path.join(root, "catalog-assets", file);
      const bytes = await readFile(photoPath);
      photos.set(file, bytes);
      return bytes;
    }
    for (const variant of [0, 1, 2] as const) {
      for (const [categoryName, models] of Object.entries(products)) {
        const category = await classification("category", categoryName);
        for (const [
          model,
          subcategoryName,
          segment,
          color,
          sizes,
          tariffLabel,
          primary,
          detail,
        ] of models) {
          const index = items.length;
          const old = index === 52 || index === 55 || index === 58;
          const owner = old
            ? index === 52
              ? 0
              : 2
            : (index + variant) % people.length;
          const age = old ? 1120 + index : 100 + (index % 19);
          const subcategory = await classification(
            "subcategory",
            subcategoryName,
            category.id,
          );
          const item = await inventory.create(
            {
              supplierId: supplier(owner),
              categoryId: category.id,
              subcategoryId: subcategory.id,
              segmentId: segment === "Mujeres" ? women.id : children.id,
              productName: model,
              color,
              size: sizes[variant],
              tariffLabel,
              receivedOn: businessDay(age),
            },
            actor.id,
            `defensa-prenda-${index}`,
            daysAgo(age),
          );
          const photographed =
            orderItems.has(index) || (variant !== 1 && index % 5 !== 1);
          const sources = photographed
            ? detail
              ? [primary, detail]
              : [primary]
            : [];
          let current = await inventory.get(item.id);
          for (const source of sources.slice(current.photos.length)) {
            current = await inventory.addPhoto(
              item.id,
              await photo(source),
              "image/jpeg",
              actor.id,
              daysAgo(age),
            );
          }
          if (
            current.item.status === "available" &&
            current.photos.length &&
            (orderItems.has(index) ||
              (index % 3 !== 1 && index !== 55 && index !== 56))
          ) {
            await setPublication(
              db,
              item.id,
              true,
              current.item.version,
              actor.id,
              daysAgo(age),
            );
          }
          items.push(item);
        }
      }
    }
    const item = (index: number) => items[index]!;
    const shirts = await classification("category", "Camisas");
    const campaigns = [
      {
        name: "Feria de fin de temporada",
        scope: "all",
        percentBasisPoints: 1000,
        startsOn: businessDay(10),
        endsOn: businessDay(-18),
        isActive: true,
      },
      {
        name: "Vuelta a clases",
        scope: "segment",
        segmentId: children.id,
        percentBasisPoints: 1500,
        startsOn: businessDay(-24),
        endsOn: businessDay(-34),
        isActive: true,
      },
      {
        name: "Especial de camisas",
        scope: "category",
        categoryId: shirts.id,
        percentBasisPoints: 1200,
        startsOn: businessDay(45),
        endsOn: businessDay(33),
        isActive: true,
      },
      {
        name: "Promoción de prueba suspendida",
        scope: "segment",
        segmentId: women.id,
        percentBasisPoints: 500,
        startsOn: businessDay(5),
        endsOn: businessDay(-6),
        isActive: false,
      },
    ] as const;
    for (const campaign of campaigns) {
      if (
        !(await pricing.listCampaigns()).some(
          ({ name }) => name === campaign.name,
        )
      )
        await pricing.createCampaign(campaign, daysAgo(80));
    }

    async function sell(
      key: string,
      age: number,
      indexes: number[],
      method: "cash" | "transfer",
      funding: SaleQuoteRequest["funding"] = { kind: "external" },
      orderId?: string,
    ) {
      const sales = new SalesService(db, () => daysAgo(age));
      try {
        return await sales.attempt(actor, key);
      } catch (error) {
        if (!(error instanceof HttpError) || error.statusCode !== 404)
          throw error;
      }
      const input = {
        codes: indexes.map((index) => item(index).code),
        funding,
        ...(orderId ? { orderId } : {}),
      };
      await atFixtureTime(daysAgo(age));
      const quote = await sales.quote(actor, input);
      return sales.confirm(actor, key, {
        ...input,
        revision: quote.revision,
        external: {
          amount: quote.external,
          method: quote.external === "0.00" ? null : method,
        },
      });
    }
    async function correct(key: string, age: number, input: Correction) {
      const existing = await db
        .selectFrom("economic_corrections")
        .select("id")
        .where("reason", "=", input.reason)
        .executeTakeFirst();
      if (existing) return;
      const service = new CorrectionsService(db, () => daysAgo(age));
      await atFixtureTime(daysAgo(age));
      const { revision } = await service.preview(actor, input);
      await service.confirm(actor, key, { input, revision });
    }
    const opening = await db
      .selectFrom("credit_origins")
      .select("id")
      .where("supplier_id", "=", supplier(0))
      .where("opening_entry_id", "is not", null)
      .executeTakeFirstOrThrow();
    await correct("defensa-rectificar-arrastre", 91, {
      kind: "opening",
      originId: opening.id,
      amount: "30000.00",
      source: "cierre-saldo-1",
      reason:
        "Al cotejar el cierre se encontró un importe omitido en el saldo inicial.",
    });

    for (const [index, age] of [71, 64, 57, 50, 43, 36].entries()) {
      await sell(
        `defensa-venta-antigua-${index}`,
        age,
        [index * 2, index * 2 + 1],
        index % 2 ? "transfer" : "cash",
      );
    }
    async function withdraw(
      key: string,
      age: number,
      index: number,
      amount: string,
      method: "cash" | "transfer",
    ) {
      const cash = new CashOperations(db, () => daysAgo(age));
      await atFixtureTime(daysAgo(age));
      const intent = await cash.prepare(
        actor,
        supplier(index),
        `${key}-preparar`,
        { amount, method },
      );
      await cash.resolve(actor, intent.id, `${key}-entregar`, {
        decision: "delivered",
      });
      return intent.id;
    }
    const withdrawalId = await withdraw(
      "defensa-retiro-antiguo",
      25,
      2,
      "10000.00",
      "cash",
    );
    await correct("defensa-rectificar-retiro", 24, {
      kind: "withdrawal",
      withdrawalId,
      supplierId: supplier(2),
      amount: "9000.00",
      method: "cash",
      reason: "El comprobante confirma que se entregaron nueve mil pesos.",
    });
    await sell("defensa-venta-actual-01", 19, [12, 13], "cash");
    await sell("defensa-venta-actual-02", 17, [14, 15, 16], "transfer");
    await sell("defensa-venta-actual-03", 14, [17, 18], "cash");
    await sell("defensa-venta-con-reinversion", 12, [19], "cash", {
      kind: "price",
      supplierId: supplier(3),
    });
    await sell("defensa-venta-actual-04", 10, [20, 21, 22], "transfer");
    const adjusted = await sell(
      "defensa-precio-incorrecto",
      9,
      [23],
      "transfer",
    );
    await correct("defensa-rectificar-precio", 8, {
      kind: "price",
      lineId: adjusted.lines[0]!.id,
      tariffLabel: "Verde",
      reason: "La etiqueta correcta de la prenda era Verde.",
    });
    await sell("defensa-venta-mixta", 7, [24, 25], "transfer", {
      kind: "balance",
      supplierId: supplier(2),
      amount: "8000.00",
    });
    await sell("defensa-venta-actual-05", 6, [26, 27, 28], "cash");
    await sell("defensa-venta-actual-06", 5, [29, 30, 31, 32], "transfer");

    for (const [index, order] of orders.entries()) {
      const service = new OrdersService(db, () => daysAgo(order.age));
      const key = `43257010-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
      const codes = order.indexes.map((position) => item(position).code);
      const receipt = await service
        .recover(key)
        .catch(async (error: unknown) => {
          if (!(error instanceof HttpError) || error.statusCode !== 404)
            throw error;
          return service.create(key, {
            codes,
            name: order.buyer,
            email: `${order.alias}@${mailDomain}`,
            revision: (await service.cart(codes)).revision,
          });
        });
      const row = await db
        .selectFrom("digital_orders")
        .select(["id", "status"])
        .where("code", "=", receipt.code)
        .executeTakeFirstOrThrow();
      if (order.state === "completed" || order.state === "partial") {
        await sell(
          `defensa-venta-pedido-${index}`,
          order.age - 1,
          order.state === "completed" ? [...order.indexes] : [order.indexes[0]],
          "cash",
          { kind: "external" },
          row.id,
        );
      } else if (order.state === "discarded" && row.status === "pending") {
        await atFixtureTime(daysAgo(order.age - 1));
        await new OrdersService(db, () => daysAgo(order.age - 1)).discard(
          actor,
          row.id,
          "La persona avisó que no iba a retirar el pedido.",
        );
      }
    }

    await inventory.transition(
      item(55).id,
      "donated",
      "Entrega al ropero del barrio.",
      actor.id,
      "defensa-donacion",
      daysAgo(11),
    );
    await inventory.transition(
      item(56).id,
      "returned",
      "La proveedora pasó a retirar la prenda.",
      actor.id,
      "defensa-devolucion",
      daysAgo(8),
    );
    await withdraw("defensa-retiro-efectivo", 4, 0, "11000.00", "cash");
    await withdraw("defensa-retiro-transferencia", 3, 1, "9000.00", "transfer");
    for (const [age, key, input] of [
      [
        15,
        "alquiler",
        {
          kind: "expense",
          amount: "110000.00",
          method: "transfer",
          concept: "Alquiler del local",
        },
      ],
      [
        11,
        "insumos",
        {
          kind: "expense",
          amount: "18500.00",
          method: "cash",
          concept: "Compra de bolsas, perchas y etiquetas",
        },
      ],
      [
        10,
        "servicios",
        {
          kind: "expense",
          amount: "14500.00",
          method: "transfer",
          concept: "Pago de electricidad",
        },
      ],
      [
        4,
        "traslado",
        {
          kind: "internal-transfer",
          amount: "35000.00",
          method: "cash",
          destination: "transfer",
        },
      ],
      [
        2,
        "retiro-socia",
        {
          kind: "partner-payout",
          amount: "25000.00",
          method: "transfer",
          partnerId: actor.id,
        },
      ],
    ] as const) {
      await atFixtureTime(daysAgo(age));
      await new CashOperations(db, () => daysAgo(age)).registerDirect(
        actor,
        `defensa-caja-${key}`,
        input,
      );
    }
    await supplierService.setArchived(supplier(4), true, actor.id, daysAgo(1));
  });

  await polishDefense(db);
  await verifyDefense(db, socia, anchor);
}

export async function verifyDefense(
  db: Kysely<DatabaseSchema>,
  socia: string,
  now: Date,
) {
  const staff = await db
    .selectFrom("staff_accounts")
    .select(["email_normalized", "role", "is_enabled"])
    .execute();
  assert.deepEqual(staff, [
    { email_normalized: socia, role: "socia", is_enabled: true },
  ]);
  const result = await sql<{
    garments: number;
    active: number;
    photos: number;
    multiple: number;
    suppliers: number;
    creditsWithoutOpening: number;
    invalidCredits: number;
    archived: number;
    withdrawn: number;
    published: number;
    missingPhotos: number;
    donated: number;
    returned: number;
    donationEligible: number;
  }>`SELECT
    (SELECT count(*)::int FROM inventory_items) AS garments,
    (SELECT count(*)::int FROM inventory_items WHERE status = 'available') AS active,
    (SELECT count(*)::int FROM inventory_photos) AS photos,
    (SELECT count(*)::int FROM (SELECT inventory_item_id FROM inventory_photos GROUP BY inventory_item_id HAVING count(*) > 1) p) AS multiple,
    (SELECT count(*)::int FROM suppliers) AS suppliers,
    (SELECT count(*)::int FROM suppliers s WHERE EXISTS(SELECT 1 FROM credit_origins c WHERE c.supplier_id = s.id AND c.sale_line_id IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM credit_origins c WHERE c.supplier_id = s.id AND c.opening_entry_id IS NOT NULL)) AS "creditsWithoutOpening",
    (SELECT count(*)::int FROM credit_origins WHERE remaining_amount < 0 OR remaining_amount + purchased_amount + withdrawn_amount <> initial_amount) AS "invalidCredits",
    (SELECT count(*)::int FROM suppliers WHERE archived_at IS NOT NULL) AS archived,
    (SELECT count(*)::int FROM withdrawal_intents WHERE status = 'confirmed') AS withdrawn,
    (SELECT count(*)::int FROM inventory_items WHERE status = 'available' AND catalog_published) AS published,
    (SELECT count(*)::int FROM inventory_items i WHERE NOT EXISTS (SELECT 1 FROM inventory_photos p WHERE p.inventory_item_id = i.id)) AS "missingPhotos",
    (SELECT count(*)::int FROM inventory_items WHERE status = 'donated') AS donated,
    (SELECT count(*)::int FROM inventory_items WHERE status = 'returned') AS returned,
    (SELECT count(*)::int FROM inventory_items i JOIN suppliers s ON s.id = i.supplier_id WHERE i.status = 'available' AND s.donation_consent = 'yes' AND i.received_on < (${businessDate(now)}::date - interval '2 years')) AS "donationEligible"
  `.execute(db);
  const row = result.rows[0]!;
  assert.equal(row.garments, 60);
  assert.equal(row.suppliers, 5);
  assert.equal(row.archived, 1);
  assert.equal(row.invalidCredits, 0);
  assert(row.creditsWithoutOpening >= 2 && row.withdrawn >= 3);
  assert(
    row.published > 5 &&
      row.published < row.active &&
      row.multiple > 0 &&
      row.missingPhotos > 0,
  );
  assert(row.donated > 0 && row.returned > 0 && row.donationEligible >= 2);
  const orderCounts = await new OrdersService(db, () => now).summarize();
  assert(
    orderCounts.completed > 0 &&
      orderCounts.partiallyCompleted > 0 &&
      orderCounts.pending > 0 &&
      orderCounts.expired > 0 &&
      orderCounts.discarded > 0,
  );
  const sales = await sql<{
    total: string;
    items: number;
    operations: number;
    benefit: string;
  }>`
    SELECT sum(final_price)::text AS total, count(*)::int AS items,
      count(DISTINCT sale_id)::int AS operations,
      (SELECT coalesce(sum(benefit_applied), 0)::text FROM credit_origins) AS benefit
    FROM economic_sale_lines WHERE active
  `
    .execute(db)
    .then(({ rows }) => rows[0]!);
  assert(Number(sales.total) >= 600000 && Number(sales.total) <= 3000000);
  assert(Number(sales.benefit) > 0);
  const correctedKinds = await db
    .selectFrom("economic_corrections")
    .select("kind")
    .execute();
  for (const kind of ["price", "withdrawal", "opening"]) {
    assert(
      correctedKinds.some((row) => row.kind === kind),
      `Falta una rectificación de ${kind}`,
    );
  }
  const cash = await readCash(db, undefined, {});
  const activeSuppliers = await db
    .selectFrom("suppliers")
    .select("id")
    .where("archived_at", "is", null)
    .execute();
  const balances = await Promise.all(
    activeSuppliers.map(({ id }) => readBalance(db, id)),
  );
  assert(
    balances.every(
      ({ eligible, waiting }) => Number(eligible) > 0 && Number(waiting) > 0,
    ),
  );
  console.log(
    JSON.stringify({
      inventory: row,
      orders: orderCounts,
      sales,
      cash: {
        total: cash.total,
        cash: cash.cash,
        transfer: cash.transfer,
        obligations: cash.obligations,
        eligible: cash.eligible,
        waiting: cash.waiting,
      },
    }),
  );
}
