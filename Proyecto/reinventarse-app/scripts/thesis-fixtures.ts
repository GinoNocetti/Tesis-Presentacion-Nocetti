import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Kysely } from "kysely";
import type {
  Correction,
  InventoryItem,
  SaleQuoteRequest,
  Supplier,
} from "@reinventarse/contracts";
import type { DatabaseSchema } from "../apps/api/src/database/types.js";
import { HttpError } from "../apps/api/src/http/errors.js";
import { InventoryService } from "../apps/api/src/modules/f03/application/inventory-service.js";
import { PricingService } from "../apps/api/src/modules/f03/application/pricing-service.js";
import { SupplierService } from "../apps/api/src/modules/f03/application/supplier-service.js";
import { businessDate } from "../apps/api/src/modules/f03/domain/rules.js";
import type { PrivateMediaStore } from "../apps/api/src/modules/f03/infrastructure/media-store.js";
import { EconomicService } from "../apps/api/src/modules/f04/application/economic-service.js";
import { SalesService } from "../apps/api/src/modules/f05/application/sales-service.js";
import { CashOperations } from "../apps/api/src/modules/f06/application/operations.js";
import { CorrectionsService } from "../apps/api/src/modules/f07/application/corrections.js";
import { setPublication } from "../apps/api/src/modules/f10/publication.js";
import {
  PortalAccess,
  type PortalIdentityProvider,
} from "../apps/api/src/modules/f09/access.js";
import { OrdersService } from "../apps/api/src/modules/f11/orders.js";
import type { StaffActor } from "../apps/api/src/modules/security/application/admin-session-service.js";

const people = [
  ["Malena Ferreyra", "yes"],
  ["Clara Soria", "no"],
  ["Julieta Roldán", "unknown"],
  ["Inés Bustamante", "yes"],
  ["Marina Ledesma", "no"],
] as const;

const tariffs = {
  Básica: 1_250_000,
  Clásica: 1_900_000,
  Selección: 2_450_000,
  Especial: 3_200_000,
};

// Name, photo, category, subcategory, size, color, tariff, supplier, days since intake.
const garments = [
  [
    "Campera matelaseada verde",
    "campera",
    "Abrigos",
    "Camperas",
    "M",
    "Verde oscuro",
    "Especial",
    0,
    77,
  ],
  [
    "Botas cortas marrón",
    "botas",
    "Calzado",
    "Botas",
    "39",
    "Marrón",
    "Especial",
    1,
    71,
  ],
  [
    "Jean recto índigo",
    "jean",
    "Pantalones",
    "Jeans",
    "42",
    "Azul",
    "Selección",
    2,
    49,
  ],
  [
    "Sobrecamisa terracota de algodón",
    "sobrecamisa",
    "Camisas",
    "Sobrecamisas",
    "XL",
    "Terracota",
    "Selección",
    3,
    31,
  ],
  [
    "Remera de lino blanca, cuello camisero",
    "lino",
    "Camisas",
    "Lino",
    "M",
    "Blanco",
    "Básica",
    2,
    31,
  ],
  [
    "Pantalón sastrero arena",
    "sastrero",
    "Pantalones",
    "De vestir",
    "44",
    "Arena",
    "Selección",
    3,
    24,
  ],
  [
    "Camisa rayada celeste",
    "rayas",
    "Camisas",
    "Rayadas",
    "L",
    "Celeste",
    "Selección",
    1,
    22,
  ],
  [
    "Suéter de punto crudo",
    "tejido",
    "Abrigos",
    "Tejidos",
    "S",
    "Crudo",
    "Selección",
    0,
    19,
  ],
  [
    "Mocasines negros de cuero",
    "mocasines",
    "Calzado",
    "Mocasines",
    "40",
    "Negro",
    "Clásica",
    2,
    19,
  ],
  [
    "Sandalias de tiras color suela",
    "sandalias",
    "Calzado",
    "Sandalias",
    "37",
    "Marrón",
    "Básica",
    3,
    18,
  ],
  [
    "Zapatillas de lona blanca",
    "zapatillas",
    "Calzado",
    "Zapatillas",
    "38",
    "Blanco",
    "Clásica",
    0,
    15,
  ],
  [
    "Pantalón cargo verde oliva",
    "cargo",
    "Pantalones",
    "Cargo",
    "40",
    "Verde oliva",
    "Selección",
    1,
    15,
  ],
  [
    "Camisa de lino de corte recto",
    "lino",
    "Camisas",
    "Lino",
    "S",
    "Blanco",
    "Clásica",
    2,
    27,
  ],
  [
    "Botines de caña baja en cuero marrón",
    "botas",
    "Calzado",
    "Botas",
    "37",
    "Marrón",
    "Especial",
    3,
    13,
  ],
  [
    "Jean azul de tiro medio",
    "jean",
    "Pantalones",
    "Jeans",
    "40",
    "Azul",
    "Selección",
    0,
    39,
  ],
  [
    "Camisa celeste a rayas finas",
    "rayas",
    "Camisas",
    "Rayadas",
    "M",
    "Celeste",
    "Clásica",
    1,
    12,
  ],
  [
    "Sandalias planas con hebilla",
    "sandalias",
    "Calzado",
    "Sandalias",
    "39",
    "Marrón",
    "Básica",
    1,
    53,
  ],
  [
    "Suéter acanalado en tono crudo",
    "tejido",
    "Abrigos",
    "Tejidos",
    "M",
    "Crudo",
    "Básica",
    0,
    765,
  ],
  [
    "Pantalón clásico color arena",
    "sastrero",
    "Pantalones",
    "De vestir",
    "40",
    "Arena",
    "Clásica",
    3,
    10,
  ],
  [
    "Zapatillas urbanas de lona",
    "zapatillas",
    "Calzado",
    "Zapatillas",
    "36",
    "Blanco",
    "Clásica",
    4,
    11,
  ],
  [
    "Camisa blanca de lino liviano",
    "lino",
    "Camisas",
    "Lino",
    "L",
    "Blanco",
    "Selección",
    4,
    11,
  ],
  [
    "Sobrecamisa de gabardina terracota",
    "sobrecamisa",
    "Camisas",
    "Sobrecamisas",
    "L",
    "Terracota",
    "Selección",
    3,
    8,
  ],
  [
    "Campera verde con cierre frontal",
    "campera",
    "Abrigos",
    "Camperas",
    "L",
    "Verde oscuro",
    "Especial",
    4,
    6,
  ],
  [
    "Mocasines clásicos de punta redonda",
    "mocasines",
    "Calzado",
    "Mocasines",
    "38",
    "Negro",
    "Clásica",
    4,
    4,
  ],
  [
    "Pantalón utilitario verde oliva",
    "cargo",
    "Pantalones",
    "Cargo",
    "38",
    "Verde oliva",
    "Clásica",
    2,
    3,
  ],
  [
    "Suéter liviano de punto claro",
    "tejido",
    "Abrigos",
    "Tejidos",
    "XS",
    "Crudo",
    "Clásica",
    4,
    2,
  ],
] as const;

export async function seedPresentation(
  db: Kysely<DatabaseSchema>,
  media: PrivateMediaStore,
  sociaEmail: string,
  runtimeRoot: string,
) {
  const file = path.join(runtimeRoot, "seed-date");
  await writeFile(file, new Date().toISOString(), { flag: "wx" }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    },
  );
  const anchor = new Date(await readFile(file, "utf8"));
  const day = (ago: number) => new Date(+anchor - ago * 86_400_000);
  await withOfflineActor(
    db,
    sociaEmail,
    anchor,
    async (actor, atFixtureTime) => {
      const suppliers = new SupplierService(db);
      const inventory = new InventoryService(db, media);
      const pricing = new PricingService(db);
      const contacts: Supplier[] = [];
      for (const [index, [name, donationConsent]] of people.entries()) {
        const email = name
          .normalize("NFD")
          .replace(/\p{Diacritic}/gu, "")
          .toLowerCase()
          .replace(" ", ".");
        contacts.push(
          await suppliers.create(
            { name, donationConsent, email: `${email}@example.invalid` },
            actor.id,
            `tesis-proveedora-${index}`,
            day(785),
          ),
        );
      }
      const supplier = (index: number) => contacts[index]!.id;
      await atFixtureTime(day(82));
      const initial = new EconomicService(db, () => day(82));
      await initial.recordOpeningFund(actor, "tesis-fondo", {
        cash: "200000.00",
        transfer: "140000.00",
      });
      await initial.recordOpeningBalances(actor, "tesis-saldos-anteriores", {
        sourceKey: "saldos-de-apertura",
        entries: [
          {
            supplierId: supplier(0),
            sourceReference: "cierre-feria-001",
            amount: "3500.00",
          },
          {
            supplierId: supplier(1),
            sourceReference: "cierre-feria-002",
            amount: "2800.00",
          },
          {
            supplierId: supplier(4),
            sourceReference: "cierre-feria-003",
            amount: "4200.00",
          },
        ],
      });

      for (const [label, priceCents] of Object.entries(tariffs)) {
        if (
          !(await pricing.listTariffs()).some((entry) => entry.label === label)
        )
          await pricing.upsertTariff({ label, priceCents }, day(785));
      }

      type Kind = Parameters<InventoryService["createClassification"]>[0];
      async function classification(
        kind: Kind,
        name: string,
        parentId?: string,
      ) {
        return (
          (await inventory.listClassifications(kind, parentId)).find(
            (entry) => entry.name === name,
          ) ?? inventory.createClassification(kind, name, parentId, day(785))
        );
      }
      const adult = await classification("segment", "Adultos");
      const youth = await classification("segment", "Juvenil");
      const items: InventoryItem[] = [];
      for (const [
        index,
        [
          productName,
          photo,
          group,
          subgroup,
          size,
          color,
          tariffLabel,
          owner,
          age,
        ],
      ] of garments.entries()) {
        const category = await classification("category", group);
        const subcategory = await classification(
          "subcategory",
          subgroup,
          category.id,
        );
        const received = day(age);
        const item = await inventory.create(
          {
            supplierId: supplier(owner),
            categoryId: category.id,
            subcategoryId: subcategory.id,
            segmentId: (index % 6 === 3 ? youth : adult).id,
            productName,
            tariffLabel,
            color,
            size,
            receivedOn: businessDate(received),
          },
          actor.id,
          `tesis-prenda-${index}`,
          received,
        );
        let detail = await inventory.get(item.id);
        if (!detail.photos.length) {
          const bytes = await readFile(
            `scripts/fixtures/f10-photos/${photo}.jpg`,
          );
          detail = await inventory.addPhoto(
            item.id,
            bytes,
            "image/jpeg",
            actor.id,
            received,
          );
          if (index === 20) {
            for (const alternate of ["lino-detalle", "lino-espalda"]) {
              detail = await inventory.addPhoto(
                item.id,
                await readFile(`scripts/fixtures/f10-photos/${alternate}.jpg`),
                "image/jpeg",
                actor.id,
                received,
              );
            }
          }
        }
        if (
          ![16, 17, 22, 25].includes(index) &&
          detail.item.status === "available"
        ) {
          await setPublication(
            db,
            item.id,
            true,
            detail.item.version,
            actor.id,
            received,
          );
        }
        items.push(item);
      }
      const item = (index: number) => items[index]!;
      const shirts = await classification("category", "Camisas");
      const outerwear = await classification("category", "Abrigos");
      const campaigns = [
        {
          name: "Camisas de verano",
          scope: "category",
          categoryId: shirts.id,
          percentBasisPoints: 1500,
          startsOn: businessDate(day(3)),
          endsOn: businessDate(day(-21)),
        },
        {
          name: "Fin de semana de abrigos",
          scope: "category",
          categoryId: outerwear.id,
          percentBasisPoints: 1000,
          startsOn: businessDate(day(1)),
          endsOn: businessDate(day(-6)),
        },
        {
          name: "Feria de primavera",
          scope: "all",
          percentBasisPoints: 1000,
          startsOn: businessDate(day(62)),
          endsOn: businessDate(day(44)),
        },
        {
          name: "Selección de fin de mes",
          scope: "all",
          percentBasisPoints: 500,
          startsOn: businessDate(day(-24)),
          endsOn: businessDate(day(-29)),
        },
      ] as const;
      for (const campaign of campaigns) {
        if (
          !(await pricing.listCampaigns()).some(
            (entry) => entry.name === campaign.name,
          )
        )
          await pricing.createCampaign(campaign, day(65));
      }

      async function sell(
        number: number,
        age: number,
        indexes: readonly number[],
        method: "cash" | "transfer",
        funding: SaleQuoteRequest["funding"] = { kind: "external" },
        orderId?: string,
      ) {
        const sales = new SalesService(db, () => day(age));
        const key = `tesis-venta-${number}`;
        try {
          return await sales.attempt(actor, key);
        } catch (error) {
          if (!(error instanceof HttpError) || error.statusCode !== 404)
            throw error;
        }
        const input = {
          codes: indexes.map((index) => item(index).code),
          funding,
          ...(orderId && { orderId }),
        };
        await atFixtureTime(day(age));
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

      await sell(1, 66, [0], "cash");
      await sell(2, 59, [1], "transfer");
      await sell(3, 22, [2], "cash");
      await sell(4, 14, [3], "transfer");
      await sell(5, 12, [4], "cash", {
        kind: "price",
        supplierId: supplier(0),
      });
      await sell(6, 10, [5], "transfer", {
        kind: "balance",
        supplierId: supplier(1),
        amount: "6000.00",
      });
      const rectified = await sell(7, 9, [6], "transfer");
      const exchanged = await sell(8, 8, [7], "cash");
      const cancelled = await sell(9, 7, [9], "cash");
      async function correct(number: number, age: number, input: Correction) {
        if (
          await db
            .selectFrom("economic_corrections")
            .select("id")
            .where("reason", "=", input.reason)
            .executeTakeFirst()
        )
          return;
        await atFixtureTime(day(age));
        const service = new CorrectionsService(db, () => day(age));
        const { revision } = await service.preview(actor, input);
        await service.confirm(actor, `tesis-correccion-${number}`, {
          input,
          revision,
        });
      }
      await correct(1, 8, {
        kind: "price",
        lineId: rectified.lines[0]!.id,
        tariffLabel: "Clásica",
        reason: "Se registró el precio de otra prenda en la venta.",
      });
      await correct(2, 5, {
        kind: "exchange",
        lineId: exchanged.lines[0]!.id,
        code: item(8).code,
        inspected: true,
        reason:
          "La compradora trajo la prenda en buen estado y eligió otro artículo.",
      });
      await correct(3, 6, {
        kind: "void",
        saleId: cancelled.id,
        reason: "Se confirmó por error una venta que no se concretó.",
      });

      const orders = [
        { name: "Emilia Torres", index: [10], age: 10, action: "completed" },
        { name: "Tomás Aguirre", index: [11, 12], age: 8, action: "partial" },
        { name: "Florencia Peralta", index: [13], age: 6, action: "discarded" },
        { name: "Victoria Medina", index: [14], age: 18, action: "expired" },
        {
          name: "Nicolás Salvatierra",
          index: [15, 19],
          age: 2,
          action: "pending",
        },
      ] as const;
      for (const [index, order] of orders.entries()) {
        const service = new OrdersService(db, () => day(order.age));
        const key = `43257000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
        const codes = order.index.map((number) => item(number).code);
        let receipt;
        try {
          receipt = await service.recover(key);
        } catch (error) {
          if (!(error instanceof HttpError) || error.statusCode !== 404)
            throw error;
          receipt = await service.create(key, {
            codes,
            name: order.name,
            email: `pedido-${index + 1}@example.invalid`,
            revision: (await service.cart(codes)).revision,
          });
        }
        const { id, status } = await db
          .selectFrom("digital_orders")
          .select(["id", "status"])
          .where("code", "=", receipt.code)
          .executeTakeFirstOrThrow();
        if (order.action === "completed" || order.action === "partial") {
          await sell(
            10 + index,
            order.age - 1,
            [order.index[0]],
            "cash",
            { kind: "external" },
            id,
          );
        }
        if (order.action === "discarded" && status === "pending") {
          await atFixtureTime(day(order.age - 1));
          await new OrdersService(db, () => day(order.age - 1)).discard(
            actor,
            id,
            "La persona avisó que no iba a retirar el pedido.",
          );
        }
      }

      await inventory.transition(
        item(16).id,
        "returned",
        "La proveedora retiró el par antes del cambio de temporada.",
        actor.id,
        "tesis-devolucion",
        day(16),
      );
      await inventory.transition(
        item(17).id,
        "donated",
        "Entrega al ropero comunitario al finalizar la temporada.",
        actor.id,
        "tesis-donacion",
        day(20),
      );
      await atFixtureTime(day(4));
      const cash = new CashOperations(db, () => day(4));
      await cash.registerDirect(actor, "tesis-gasto-bolsas", {
        kind: "expense",
        amount: "4750.00",
        method: "cash",
        concept: "Bolsas de papel y etiquetas",
      });
      await cash.registerDirect(actor, "tesis-aporte", {
        kind: "contribution",
        amount: "18000.00",
        method: "transfer",
        partnerId: actor.id,
      });
      await cash.registerDirect(actor, "tesis-traslado", {
        kind: "internal-transfer",
        amount: "12000.00",
        method: "cash",
        destination: "transfer",
      });
      for (const [index, amount] of [
        [0, "2000.00"],
        [4, "4200.00"],
      ] as const) {
        const rail = index === 0 ? "cash" : "transfer";
        const record = await cash.prepare(
          actor,
          supplier(index),
          `tesis-retiro-${index}`,
          { amount, method: rail },
        );
        await cash.resolve(actor, record.id, `tesis-entrega-${index}`, {
          decision: "delivered",
        });
      }
    },
  );
}

export async function withOfflineActor<T>(
  db: Kysely<DatabaseSchema>,
  sociaEmail: string,
  anchor: Date,
  action: (
    actor: StaffActor,
    atFixtureTime: (at: Date) => Promise<void>,
  ) => Promise<T>,
) {
  const actorRow = await db
    .selectFrom("staff_accounts")
    .select(["id", "firebase_uid", "email", "display_name"])
    .where("email_normalized", "=", sociaEmail)
    .where("role", "=", "socia")
    .where("is_enabled", "=", true)
    .executeTakeFirstOrThrow();
  const actor: StaffActor = {
    id: actorRow.id,
    firebaseUid: actorRow.firebase_uid,
    email: actorRow.email,
    displayName: actorRow.display_name,
    role: "socia",
    capabilities: [],
    authTime: anchor,
    expiresAt: new Date(+anchor + 86_400_000),
    sessionTokenHash: randomBytes(32).toString("hex"),
  };
  // Contexto exclusivo de la carga fuera de línea. Se guarda un digest aleatorio
  // sin token de sesión correspondiente y se retira antes de iniciar el servidor.
  async function atFixtureTime(at: Date) {
    const times = {
      firebase_auth_time: at,
      created_at: at,
      last_active_at: at,
      firebase_checked_at: at,
      expires_at: new Date(+at + 1_800_000),
      revoked_at: null,
    };
    await db
      .insertInto("admin_sessions")
      .values({
        session_token_hash: actor.sessionTokenHash,
        staff_id: actor.id,
        ...times,
      })
      .onConflict((conflict) =>
        conflict.column("session_token_hash").doUpdateSet(times),
      )
      .execute();
  }
  try {
    return await action(actor, atFixtureTime);
  } finally {
    await db
      .deleteFrom("admin_sessions")
      .where("session_token_hash", "=", actor.sessionTokenHash)
      .execute();
  }
}

// La invitación utiliza el enlace normal del Portal. En esta operación local
// se guarda para entregarlo manualmente al titular. No se envía correo.
export async function writePortalInvitation(
  db: Kysely<DatabaseSchema>,
  identity: PortalIdentityProvider,
  origin: string,
  csrfSecret: string,
  sociaEmail: string,
  recipient: string,
  runtimeRoot: string,
) {
  const now = new Date();
  const { id } = await db
    .selectFrom("suppliers")
    .select("id")
    .where("email", "=", "malena.ferreyra@example.invalid")
    .executeTakeFirstOrThrow();
  const file = path.join(runtimeRoot, "invitacion-portal.local.txt");
  await withOfflineActor(db, sociaEmail, now, async (actor, atFixtureTime) => {
    await atFixtureTime(now);
    const portal = new PortalAccess(
      db,
      identity,
      origin,
      csrfSecret,
      {
        real: false,
        async deliver({ email, link, purpose }) {
          if (email !== recipient || purpose !== "invite")
            throw new Error("Destinatario de presentación no autorizado.");
          await writeFile(file, link + "\n");
        },
      },
      () => now,
    );
    await portal.invite(actor, id, { purpose: "invite", email: recipient });
  });
}
