import { sql, type Kysely } from "kysely";
import {
  ArsAmountSchema,
  type PortalOperation,
  type PortalPurchaseReceipt,
  type PortalRevisions,
} from "@reinventarse/contracts";
import type { DatabaseSchema } from "../../database/types.js";
import { HttpError } from "../../http/errors.js";
import { saleExternal, saleTotal } from "../f05/application/sale-queries.js";
import { hashOpaqueToken } from "../security/domain/session.js";

const pageSize = 25;
const amountPattern = new RegExp(ArsAmountSchema.pattern!);
const ownAmount = (value: string | null) =>
  value && amountPattern.test(value) ? value : null;
const missing = () =>
  new HttpError(
    404,
    "PORTAL_DETAIL_NOT_FOUND",
    "No encontramos ese detalle en tu cuenta.",
  );

const operationReference = (supplierId: string, operationId: string) =>
  hashOpaqueToken(supplierId + ":" + operationId)
    .slice(0, 12)
    .toUpperCase();

const applicationAmounts = [
  sql<string>`sum(use.debit)::numeric(38,2)::text`.as("debit"),
  sql<string>`sum(use.benefit)::numeric(38,2)::text`.as("benefit"),
] as const;

function ownPortalApplications(db: Kysely<DatabaseSchema>, supplierId: string) {
  return db
    .selectFrom("credit_applications as use")
    .innerJoin("credit_origins as origin", "origin.id", "use.origin_id")
    .leftJoin("economic_sales as sale", "sale.id", "use.sale_id")
    .leftJoin(
      "withdrawal_intents as withdrawal",
      "withdrawal.id",
      "use.withdrawal_id",
    )
    .where("origin.supplier_id", "=", supplierId)
    .where("use.active", "=", true)
    .where((eb) =>
      eb.or([
        eb("sale.buyer_supplier_id", "=", supplierId),
        eb.and([
          eb("withdrawal.supplier_id", "=", supplierId),
          eb("withdrawal.status", "=", "confirmed"),
        ]),
      ]),
    );
}

function portalPurchaseLines(
  db: Kysely<DatabaseSchema>,
  supplierId: string,
  saleIds: string[],
) {
  return db
    .selectFrom("economic_sale_lines as line")
    .innerJoin("economic_sales as sale", "sale.id", "line.sale_id")
    .innerJoin("inventory_items as item", "item.id", "line.item_id")
    .select([
      "line.sale_id",
      sql<string>`coalesce(line.item_code, item.code::text)`.as("code"),
      sql<string | null>`coalesce(line.product_name, item.product_name)`.as(
        "product",
      ),
    ])
    .where("sale.buyer_supplier_id", "=", supplierId)
    .where("line.sale_id", "in", saleIds)
    .where("line.active", "=", true)
    .orderBy("line.sale_id")
    .orderBy("line.ordinal");
}

export async function readPortalPurchasedProducts(
  db: Kysely<DatabaseSchema>,
  supplierId: string,
  saleIds: string[],
) {
  const products = new Map<string, string[]>();
  if (!saleIds.length) return products;
  const lines = await portalPurchaseLines(db, supplierId, saleIds).execute();

  for (const line of lines) {
    const name = line.product ?? `Prenda #${line.code}`;
    const purchase = products.get(line.sale_id);
    if (purchase) purchase.push(name);
    else products.set(line.sale_id, [name]);
  }
  return products;
}

export async function readPortalPurchaseReceipt(
  db: Kysely<DatabaseSchema>,
  supplierId: string,
  applicationId: string,
): Promise<PortalPurchaseReceipt> {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (tx) => {
      const ownPurchase = ownPortalApplications(tx, supplierId).where(
        "sale.buyer_supplier_id",
        "=",
        supplierId,
      );
      const purchase = await ownPurchase
        .innerJoin(
          "economic_sale_funding as funding",
          "funding.sale_id",
          "sale.id",
        )
        .select([
          "sale.id",
          "sale.registered_at",
          "funding.external_method as method",
        ])
        .select([
          sql<string>`${saleTotal}::text`.as("total"),
          saleExternal.as("external"),
        ])
        .where("use.id", "=", applicationId)
        .executeTakeFirst();
      if (!purchase?.id || !purchase.registered_at) throw missing();

      const lines = await portalPurchaseLines(tx, supplierId, [purchase.id])
        .select("line.final_price as price")
        .execute();
      if (!lines.length) throw missing();
      const amounts = await ownPurchase
        .where("use.sale_id", "=", purchase.id)
        .select(applicationAmounts)
        .executeTakeFirstOrThrow();
      return {
        reference: operationReference(supplierId, purchase.id),
        registeredAt: purchase.registered_at.toISOString(),
        method: purchase.method,
        total: purchase.total,
        external: purchase.external,
        ...amounts,
        items: lines.map(({ code, product, price }) => ({
          code,
          product,
          price,
        })),
      };
    });
}

export async function readPortalOperation(
  db: Kysely<DatabaseSchema>,
  supplierId: string,
  applicationId: string,
  after?: string,
): Promise<PortalOperation> {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (tx) => {
      const own = ownPortalApplications(tx, supplierId);
      const source = await own
        .select([
          "use.sale_id",
          "use.withdrawal_id",
          "sale.registered_at",
          "withdrawal.resolved_at",
        ])
        .where("use.id", "=", applicationId)
        .executeTakeFirst();
      const at = source?.registered_at ?? source?.resolved_at;
      const operationId = source?.sale_id ?? source?.withdrawal_id;
      if (!source || !at || !operationId) throw missing();
      const kind = source.sale_id ? "purchase" : "withdrawal";
      const related = own.where(
        source.sale_id ? "use.sale_id" : "use.withdrawal_id",
        "=",
        operationId,
      );
      const totals = await related
        .select(applicationAmounts)
        .executeTakeFirstOrThrow();
      let page = related
        .leftJoin(
          "economic_sale_lines as line",
          "line.id",
          "origin.sale_line_id",
        )
        .leftJoin("inventory_items as item", "item.id", "line.item_id")
        .select([
          "use.id as applicationId",
          "origin.id",
          "use.debit",
          "use.benefit",
          sql<string | null>`coalesce(line.item_code, item.code::text)`.as(
            "code",
          ),
          sql<string | null>`coalesce(line.product_name, item.product_name)`.as(
            "product",
          ),
        ]);
      if (after) {
        page = page.where(
          sql<boolean>`(origin.fifo_ordinal, use.id) > (${related
            .select(["origin.fifo_ordinal", "use.id"])
            .where("use.id", "=", after)})`,
        );
      }
      const rows = await page
        .orderBy("origin.fifo_ordinal")
        .orderBy("use.id")
        .limit(pageSize + 1)
        .execute();
      const purchasedProducts = source.sale_id
        ? ((
            await readPortalPurchasedProducts(tx, supplierId, [source.sale_id])
          ).get(source.sale_id) ?? [])
        : [];
      return {
        kind,
        purchasedProducts,
        at: at.toISOString(),
        reference: operationReference(supplierId, operationId),
        ...totals,
        next: rows.length > pageSize ? rows[pageSize - 1]!.applicationId : null,
        items: rows
          .slice(0, pageSize)
          .map(({ id, debit, benefit, code, product }) => ({
            id,
            debit,
            benefit,
            code,
            product,
          })),
      };
    });
}

export async function readPortalRevisions(
  db: Kysely<DatabaseSchema>,
  supplierId: string,
  originId: string,
  after?: string,
): Promise<PortalRevisions> {
  const origin = await db
    .selectFrom("credit_origins")
    .select(["opening_entry_id", "sale_line_id"])
    .where("id", "=", originId)
    .where("supplier_id", "=", supplierId)
    .executeTakeFirst();
  if (!origin) throw missing();
  let revisions = db.selectFrom("economic_corrections as revision").select([
    "revision.id",
    "revision.recorded_at",
    sql<
      string | null
    >`CASE WHEN revision.kind = 'opening' THEN before_state->>'initial_amount'
      ELSE before_state->'line'->>'initial_amount' END`.as("before"),
    sql<string | null>`CASE revision.kind
      WHEN 'opening' THEN after_state->'data'->>'initial'
      WHEN 'price' THEN after_state->'data'->>'owner'
      ELSE '0.00' END`.as("after"),
  ]);
  if (origin.opening_entry_id) {
    revisions = revisions
      .where("revision.opening_entry_id", "=", origin.opening_entry_id)
      .where("revision.kind", "=", "opening");
  } else {
    revisions = revisions
      .where("revision.sale_line_id", "=", origin.sale_line_id)
      .where("revision.kind", "in", ["price", "void", "exchange"]);
  }
  const page = after
    ? revisions.where(
        sql<boolean>`(revision.recorded_at, revision.id) < (${revisions
          .clearSelect()
          .select(["revision.recorded_at", "revision.id"])
          .where("revision.id", "=", after)})`,
      )
    : revisions;
  const rows = await page
    .orderBy("revision.recorded_at", "desc")
    .orderBy("revision.id", "desc")
    .limit(pageSize + 1)
    .execute();
  return {
    next: rows.length > pageSize ? rows[pageSize - 1]!.id : null,
    items: rows.slice(0, pageSize).map((row) => ({
      id: row.id,
      at: row.recorded_at.toISOString(),
      before: ownAmount(row.before),
      after: ownAmount(row.after),
    })),
  };
}
