import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import type {
  ConfirmSaleRequest,
  SaleDetail,
  SaleInventoryList,
  SaleQuote,
  SaleQuoteRequest,
} from "@reinventarse/contracts";
import { withCoordinatedTransaction } from "../../../database/connection.js";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";
import { hashRequest } from "../../../http/request-hash.js";
import { PricingService } from "../../f03/application/pricing-service.js";
import { InventoryService } from "../../f03/application/inventory-service.js";
import type { PrivateMediaStore } from "../../f03/infrastructure/media-store.js";
import {
  readConditions,
  requireCapability,
  revalidateStaff,
  type EconomicActor,
} from "../../f04/application/economic-service.js";
import {
  captureSaleOrigins,
  loadFundingOrigins,
  persistSaleFunding,
  quoteFunding,
} from "../../f04/application/sale-economics.js";
import { cents, purchase, purchaseUsingBalance } from "../../f04/domain/money.js";
import type { StaffActor } from "../../security/application/admin-session-service.js";
import { fundingAmounts, validateFundingErrors } from "./funding.js";
import { createSaleAnalyticsMessage } from "./analytics-outbox.js";
import { readSale } from "./sale-queries.js";
import { linkCompletedOrder, ordersPermission, validateOrderSelection } from "../../f11/sale-link.js";

const salesPermission = "sales.manage";

function asArs(integerCents: number): string {
  const digits = String(integerCents).padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

async function prepare(
  database: Kysely<DatabaseSchema>,
  input: SaleQuoteRequest,
  now: Date,
) {
  const codes = input.codes.map((code) => code.trim().toUpperCase());
  if (
    codes.some(
      (code) =>
        !/^[1-9][0-9]{0,18}$/.test(code) || BigInt(code) > 9223372036854775807n,
    )
  ) {
    throw new HttpError(
      422,
      "INVALID_SALE_ITEM_CODE",
      "Ingresá los códigos numéricos de las prendas.",
    );
  }
  if (new Set(codes).size !== codes.length) {
    throw new HttpError(
      422,
      "DUPLICATE_SALE_ITEM",
      "Cada prenda puede incluirse una sola vez.",
    );
  }
  if (input.orderId) await validateOrderSelection(database, input.orderId, codes, now);
  const items = await database
    .selectFrom("inventory_items as item")
    .innerJoin("suppliers as supplier", "supplier.id", "item.supplier_id")
    .leftJoin(
      "inventory_categories as category",
      "category.id",
      "item.category_id",
    )
    .leftJoin(
      "inventory_subcategories as subcategory",
      "subcategory.id",
      "item.subcategory_id",
    )
    .leftJoin("inventory_segments as segment", "segment.id", "item.segment_id")
    .select([
      "item.id",
      "item.code",
      "item.product_name",
      "item.version",
      "item.status",
      "item.supplier_id",
      "supplier.name as supplier_name",
      "category.name as category_name",
      "subcategory.name as subcategory_name",
      "segment.name as segment_name",
    ])
    .where("item.code", "in", codes)
    .execute();
  const byCode = new Map(items.map((item) => [item.code, item]));
  const pricing = new PricingService(database);
  const lines: {
    item: (typeof items)[number];
    order: number;
    campaignId: string | null;
    publicLine: SaleQuote["lines"][number];
  }[] = [];
  for (const [index, code] of codes.entries()) {
    const item = byCode.get(code);
    if (!item || item.status !== "available") {
      throw new HttpError(
        409,
        "SALE_ITEM_UNAVAILABLE",
        `La prenda ${code} no está disponible para vender.`,
      );
    }
    if (
      input.funding.kind !== "external" &&
      item.supplier_id === input.funding.supplierId
    ) {
      throw new HttpError(
        422,
        "SALE_OWN_SUPPLIER_ITEM",
        `La proveedora seleccionada no puede usar su saldo para comprar la prenda #${code}, que pertenece a su consignación.`,
      );
    }
    const price = await pricing.quote(item.id, undefined, now);
    lines.push({
      item,
      order: index + 1,
      campaignId: price.appliedCampaignId,
      publicLine: {
        itemId: item.id,
        code,
        product: item.product_name,
        supplier: item.supplier_name,
        base: asArs(price.basePriceCents),
        discountBps: price.discountBasisPoints,
        campaign: price.appliedCampaignName,
        price: asArs(price.finalPriceCents),
      },
    });
  }
  const buyer =
    input.funding.kind === "external"
      ? null
      : await database
          .selectFrom("suppliers")
          .select(["id", "name"])
          .where("id", "=", input.funding.supplierId)
          .executeTakeFirst();
  if (buyer === undefined)
    throw new HttpError(
      404,
      "SUPPLIER_NOT_FOUND",
      "No encontramos esa cuenta.",
    );
  const protectedAccounts = await database
    .selectFrom("withdrawal_intents")
    .select("supplier_id")
    .where("supplier_id", "in", [
      ...new Set([
        ...items.map((item) => item.supplier_id),
        ...(buyer ? [buyer.id] : []),
      ]),
    ])
    .where("status", "in", ["protected", "uncertain"])
    .execute();
  if (protectedAccounts.length)
    throw new HttpError(
      409,
      "BALANCE_PROTECTED_BY_WITHDRAWAL",
      buyer &&
        protectedAccounts.some((account) => account.supplier_id === buyer.id)
        ? "La proveedora seleccionada tiene un retiro pendiente de resolución. No es posible utilizar su saldo hasta que se resuelva."
        : "Una cuenta de esta venta está protegida por un retiro pendiente de resolución.",
    );

  const conditions = await readConditions(database);
  const origins = buyer
    ? await loadFundingOrigins(database, buyer.id, now)
    : [];
  const funding = validateFundingErrors(() =>
    quoteFunding(
      origins,
      lines.map(({ item, order, publicLine }) => ({
        id: item.id,
        order,
        price: publicLine.price,
      })),
      input.funding,
    ),
  );
  const amounts = fundingAmounts(funding, funding.total);
  const publicLines = lines.map(({ publicLine }) => publicLine);
  const revision = hashRequest({
    orderId: input.orderId,
    buyer,
    conditions: conditions.version,
    funding: input.funding,
    applications: funding.applications,
    amounts,
    lines: lines.map(({ item, campaignId, publicLine }) => ({
      ...publicLine,
      version: item.version,
      campaignId,
      category: item.category_name,
      subcategory: item.subcategory_name,
      segment: item.segment_name,
    })),
  });
  const quote: SaleQuote = { ...amounts, lines: publicLines, revision };
  return { quote, buyer, conditions, lines, origins };
}

function findAttempt(
  database: Kysely<DatabaseSchema>,
  actor: EconomicActor,
  key: string,
) {
  return database
    .selectFrom("idempotency_records")
    .select(["request_hash", "response_body"])
    .where("scope", "=", `f05:sale:${actor.id}`)
    .where("idempotency_key", "=", key)
    .where("status", "=", "completed")
    .executeTakeFirst();
}

export class SalesService {
  constructor(
    private readonly database: Kysely<DatabaseSchema>,
    private readonly clock = () => new Date(),
  ) {}

  async searchInventory(
    q: string | undefined,
    page: number,
    mediaStore?: PrivateMediaStore,
    codes?: readonly string[],
    pageSize?: number,
  ): Promise<SaleInventoryList> {
    const inventoryWithPrices = await this.database
      .transaction()
      .setIsolationLevel("repeatable read")
      .setAccessMode("read only")
      .execute(async (transaction) => {
        const inventoryService = new InventoryService(transaction, null);
        const inventory = codes?.length
          ? await inventoryService.list({
              codes,
              page: 1,
              pageSize: 50,
              status: "available",
            })
          : q === undefined && pageSize === undefined
            ? { data: await inventoryService.recent(9, "available") }
            : await inventoryService.list({
                ...(q === undefined ? {} : { q }),
                page,
                pageSize: pageSize ?? 12,
                status: "available",
                recentFirst: pageSize !== undefined,
              });
        const pricing = new PricingService(transaction);
        const now = this.clock();
        const items = await Promise.all(
          inventory.data.map(async (item) => {
            let price: string | null = null;
            try {
              price = asArs(
                (await pricing.quote(item.id, undefined, now)).finalPriceCents,
              );
            } catch (error) {
              if (
                !(error instanceof HttpError) ||
                error.code !== "TARIFF_NOT_CONFIGURED"
              )
                throw error;
            }
            const description = [
              item.categoryName,
              item.subcategoryName,
              item.brand,
              item.color,
              item.size,
            ]
              .filter(Boolean)
              .join(" · ");
            return {
              id: item.id,
              code: item.code,
              product: item.productName ?? (description || null),
              supplier: item.supplierName,
              supplierId: item.supplierId,
              price,
            };
          }),
        );
        const photos =
          mediaStore && items.length
            ? await transaction
                .selectFrom("inventory_photos")
                .select(["inventory_item_id", "object_key"])
                .distinctOn("inventory_item_id")
                .where(
                  "inventory_item_id",
                  "in",
                  items.map(({ id }) => id),
                )
                .orderBy("inventory_item_id")
                .orderBy("position")
                .execute()
            : [];
        return {
          items,
          total: "total" in inventory ? inventory.total : items.length,
          photos,
        };
      });
    const thumbnails = new Map<string, string>();
    if (mediaStore) {
      const expiresAt = new Date(this.clock().getTime() + 5 * 60_000);
      await Promise.all(
        inventoryWithPrices.photos.map(async (photo) => {
          try {
            thumbnails.set(
              photo.inventory_item_id,
              await mediaStore.createReadUrl(photo.object_key, expiresAt),
            );
          } catch {
            /* A photo without a signed URL leaves the sale picker usable. */
          }
        }),
      );
    }
    return {
      total: inventoryWithPrices.total,
      items: inventoryWithPrices.items.map(({ id, ...item }) => {
        const thumbnail = thumbnails.get(id);
        return thumbnail ? { ...item, thumbnail } : item;
      }),
    };
  }

  async quote(actor: StaffActor, input: SaleQuoteRequest): Promise<SaleQuote> {
    requireCapability(actor, salesPermission);
    if (input.orderId) requireCapability(actor, ordersPermission);
    return this.database
      .transaction()
      .setIsolationLevel("repeatable read")
      .setAccessMode("read only")
      .execute(async (transaction) => {
        const { quote, origins } = await prepare(transaction, input, this.clock());
        if (input.funding.kind !== "balance" || quote.external !== "0.00")
          return quote;

        const automatic = fundingAmounts(purchase(origins, quote.total));
        if (
          automatic.external !== "0.00" ||
          cents(automatic.debit).gte(cents(quote.debit))
        ) {
          return quote;
        }

        // Recheck the amount in the same manual mode the button will use.
        const adjusted = fundingAmounts(
          purchaseUsingBalance(origins, automatic.debit, quote.total),
        );
        if (adjusted.external !== "0.00") return quote;
        return {
          ...quote,
          suggestedBalance: { debit: adjusted.debit, benefit: adjusted.benefit },
        };
      });
  }

  async attempt(actor: StaffActor, key: string): Promise<SaleDetail> {
    requireCapability(actor, salesPermission);
    const previous = await findAttempt(this.database, actor, key);
    if (!previous?.response_body)
      throw new HttpError(
        404,
        "SALE_ATTEMPT_NOT_FOUND",
        "Todavía no encontramos una venta confirmada para esta operación.",
      );
    return previous.response_body as SaleDetail;
  }

  confirm(
    actor: EconomicActor,
    key: string,
    input: ConfirmSaleRequest,
  ): Promise<SaleDetail> {
    const requestHash = hashRequest(input);
    return withCoordinatedTransaction(
      this.database,
      async (transaction) => {
        const now = this.clock();
        const staff = await revalidateStaff(
          transaction,
          actor,
          salesPermission,
          now,
        );
        if (input.orderId) requireCapability(staff, ordersPermission);
        const previous = await findAttempt(transaction, actor, key);
        if (previous?.response_body) {
          if (previous.request_hash !== requestHash)
            throw new HttpError(
              409,
              "IDEMPOTENCY_CONFLICT",
              "La operación ya se usó con otros datos. Consultá la venta anterior.",
            );
          return previous.response_body as SaleDetail;
        }
        const { quote, conditions, buyer, lines } = await prepare(
          transaction,
          input,
          now,
        );
        if (quote.revision !== input.revision)
          throw new HttpError(
            409,
            "SALE_QUOTE_CHANGED",
            "Los datos de la venta cambiaron. Volvé a cotizar y revisá los importes.",
          );
        if (
          quote.external !== input.external.amount ||
          (input.external.method === null) !== (quote.external === "0.00")
        ) {
          throw new HttpError(
            422,
            "SALE_PAYMENT_INCOMPLETE",
            "El importe recibido y el medio deben coincidir con el complemento indicado.",
          );
        }
        const saleId = randomUUID();
        await transaction
          .insertInto("economic_sales")
          .values({
            id: saleId,
            actor_staff_id: actor.id,
            actor_name:
              staff.display_name ||
              (staff.role === "socia" ? "Socia" : "Empleada"),
            registered_at: now,
            conditions_version: conditions.version,
            buyer_supplier_id: buyer?.id ?? null,
            buyer_name: buyer?.name ?? null,
          })
          .execute();
        await transaction
          .insertInto("economic_sale_lines")
          .values(
            lines.map(({ item, order, campaignId, publicLine }) => ({
              id: randomUUID(),
              sale_id: saleId,
              ordinal: order,
              item_id: item.id,
              supplier_id: item.supplier_id,
              item_code: item.code,
              product_name: item.product_name,
              supplier_name: item.supplier_name,
              category_name: item.category_name,
              subcategory_name: item.subcategory_name,
              segment_name: item.segment_name,
              base_price: publicLine.base,
              discount_bps: publicLine.discountBps,
              campaign_id: campaignId,
              campaign_name: publicLine.campaign,
              final_price: publicLine.price,
            })),
          )
          .execute();
        await persistSaleFunding(
          transaction,
          saleId,
          input.funding,
          input.external,
        );
        for (const { item } of lines) {
          await transaction
            .updateTable("inventory_items")
            .set({ status: "sold", updated_at: now, version: item.version + 1 })
            .where("id", "=", item.id)
            .executeTakeFirstOrThrow();
          await transaction
            .insertInto("inventory_item_history")
            .values({
              id: randomUUID(),
              inventory_item_id: item.id,
              actor_staff_id: actor.id,
              action: "sold",
              reason: null,
              before_state: { status: item.status },
              after_state: { status: "sold", saleId },
              created_at: now,
            })
            .execute();
        }
        await captureSaleOrigins(transaction, saleId);
        if (input.orderId)
          await linkCompletedOrder(transaction, input.orderId, saleId, actor.id, this.clock());
        if (input.external.method) {
          await transaction
            .insertInto("economic_cash_movements")
            .values({
              id: randomUUID(),
              sale_id: saleId,
              withdrawal_id: null,
              amount: input.external.amount,
              method: input.external.method,
              recorded_at: now,
              actor_staff_id: actor.id,
            })
            .execute();
        }
        await transaction
          .insertInto("outbox_messages")
          .values(
            createSaleAnalyticsMessage(
              {
                transactionId: saleId,
                occurredAt: now.toISOString(),
                currency: "ARS",
                quantity: lines.length,
                value: quote.total,
                ...(input.orderId ? { channel: "order" as const } : {}),
              },
              now,
            ),
          )
          .execute();

        const detail = await readSale(transaction, saleId);
        await transaction
          .insertInto("idempotency_records")
          .values({
            id: randomUUID(),
            scope: `f05:sale:${actor.id}`,
            idempotency_key: key,
            request_hash: requestHash,
            status: "completed",
            response_status: 200,
            response_body: detail,
            created_at: now,
            expires_at: "infinity",
          })
          .execute();
        return detail;
      },
      { lockTimeoutMs: 4000, statementTimeoutMs: 5000 },
    );
  }
}
