import { randomUUID } from "node:crypto";
import { sql, type Kysely, type Transaction } from "kysely";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";
import { discountInCents } from "../../f03/domain/rules.js";
import { matrix } from "../domain/financing.js";
import {
  algorithm,
  cents,
  initialBenefit,
  purchase,
  purchaseUsingBalance,
  share,
  sumMoney,
  type Origin,
} from "../domain/money.js";
import { boundaries } from "../domain/time.js";

type FundingSelection =
  | { kind: "external" }
  | { kind: "price" }
  | { kind: "balance"; amount: string };
type SaleLine = { id: string; order: number; price: string };
type FinanceTransaction = Transaction<DatabaseSchema>;

export function finalPriceForLine(base: string, discountBps: number): string {
  const price = cents(base);
  if (
    !Number.isInteger(discountBps) ||
    discountBps < 0 ||
    discountBps > 10000
  ) {
    throw new Error("INVALID_DISCOUNT");
  }
  return price
    .minus(discountInCents(BigInt(price.toFixed(0)), discountBps).toString())
    .div(100)
    .toFixed(2);
}

export function quoteFunding(
  origins: readonly Origin[],
  lines: readonly SaleLine[],
  selection: FundingSelection,
) {
  if (
    !lines.length ||
    new Set(lines.map(({ id }) => id)).size !== lines.length ||
    new Set(lines.map(({ order }) => order)).size !== lines.length
  ) {
    throw new Error("INVALID_LINES");
  }
  const total = sumMoney(lines.map((line) => line.price));
  const funding =
    selection.kind === "balance"
      ? purchaseUsingBalance(origins, selection.amount, total)
      : purchase(selection.kind === "external" ? [] : origins, total);
  return {
    ...funding,
    total,
    financing: matrix(
      funding.applications,
      funding.external,
      [...lines].sort((a, b) => a.order - b.order),
    ),
  };
}

export async function loadFundingOrigins(
  database: Kysely<DatabaseSchema>,
  supplierId: string,
  at: Date,
  excludedSaleId?: string,
): Promise<Origin[]> {
  let query = database
    .selectFrom("credit_origins as origin")
    .leftJoin("economic_sale_lines as line", "line.id", "origin.sale_line_id")
    .leftJoin("economic_sales as sale", "sale.id", "line.sale_id")
    .selectAll("origin")
    .where("origin.supplier_id", "=", supplierId)
    .where("origin.remaining_amount", ">", "0.00")
    .orderBy(sql`origin.opening_entry_id IS NULL`)
    .orderBy("sale.registered_at", "asc")
    .orderBy("origin.fifo_ordinal", "asc");
  if (excludedSaleId) {
    query = query.where((expression) =>
      expression.or([
        expression("line.sale_id", "is", null),
        expression("line.sale_id", "!=", excludedSaleId),
      ]),
    );
  }
  const rows = await query.execute();
  return rows.map((row, order) => ({
    id: row.id,
    order,
    money: row.remaining_amount,
    numerator: String(row.factor_numerator),
    denominator: String(row.factor_denominator),
    purchased: row.purchased_amount,
    benefit: row.benefit_applied,
    initialMoney: row.initial_amount,
    initialBonus: row.benefit_budget,
    removedBonus: row.benefit_removed,
    eligible: row.withdrawal_at === null || at >= row.withdrawal_at,
  }));
}

// Called inside the caller's coordinated transaction after validating the sale snapshot.
// The complement here is the attribution of payment. Caja records the actual receipt separately.
export async function persistSaleFunding(
  transaction: FinanceTransaction,
  saleId: string,
  selection: FundingSelection,
  external: { amount: string; method: "cash" | "transfer" | null },
) {
  const sale = await transaction
    .selectFrom("economic_sales")
    .selectAll()
    .where("id", "=", saleId)
    .executeTakeFirstOrThrow();
  if (selection.kind !== "external" && !sale.buyer_supplier_id) {
    throw new HttpError(
      422,
      "FUNDING_SUPPLIER_REQUIRED",
      "Identificá la cuenta que se usará para financiar la compra.",
    );
  }
  if (selection.kind !== "external" && sale.buyer_supplier_id) {
    const blocked = await transaction
      .selectFrom("withdrawal_intents")
      .select("id")
      .where("supplier_id", "=", sale.buyer_supplier_id)
      .where("status", "in", ["protected", "uncertain"])
      .executeTakeFirst();
    if (blocked) {
      throw new HttpError(
        409,
        "BALANCE_PROTECTED_BY_WITHDRAWAL",
        "La cuenta está protegida por un retiro pendiente de resolución.",
      );
    }
  }

  const rows = await transaction
    .selectFrom("economic_sale_lines")
    .select(["id", "ordinal", "base_price", "discount_bps", "final_price"])
    .where("sale_id", "=", saleId)
    .where("active", "=", true)
    .orderBy("ordinal")
    .execute();
  const lines = rows.map((row) => {
    if (
      finalPriceForLine(row.base_price, row.discount_bps) !== row.final_price
    ) {
      throw new Error("INVALID_SALE_LINE_PRICE");
    }
    return { id: row.id, order: row.ordinal, price: row.final_price };
  });
  const origins =
    sale.buyer_supplier_id && selection.kind !== "external"
      ? await loadFundingOrigins(
          transaction,
          sale.buyer_supplier_id,
          sale.registered_at,
          saleId,
        )
      : [];
  const result = quoteFunding(origins, lines, selection);
  if (
    result.external !== external.amount ||
    (result.external === "0.00"
      ? external.method !== null
      : external.method !== "cash" && external.method !== "transfer")
  ) {
    throw new HttpError(
      409,
      "FUNDING_COMPLEMENT_MISMATCH",
      "El complemento informado no coincide con el importe o medio requerido.",
    );
  }

  await transaction
    .insertInto("economic_sale_funding")
    .values({
      sale_id: saleId,
      algorithm,
      external_amount: result.external,
      external_method: external.method,
    })
    .execute();
  await transaction
    .insertInto("economic_line_complements")
    .values(
      result.financing.external.map(({ line, amount }) => ({
        line_id: line,
        sale_id: saleId,
        amount,
      })),
    )
    .execute();

  const applicationIds = new Map<string, string>();
  const resultingOrigins = new Map(
    result.origins.map((origin) => [origin.id, origin]),
  );
  for (const application of result.applications) {
    const id = randomUUID();
    const updated = resultingOrigins.get(application.origin)!;
    applicationIds.set(application.origin, id);
    await transaction
      .updateTable("credit_origins")
      .set({
        remaining_amount: updated.money,
        purchased_amount: updated.purchased,
        benefit_applied: updated.benefit,
      })
      .where("id", "=", application.origin)
      .executeTakeFirstOrThrow();
    await transaction
      .insertInto("credit_applications")
      .values({
        id,
        origin_id: application.origin,
        sale_id: saleId,
        withdrawal_id: null,
        debit: application.debit,
        benefit: application.benefit,
        benefit_removed: "0.00",
      })
      .execute();
  }
  const cells = result.financing.cells.filter(
    (cell) => cell.debit !== "0.00" || cell.benefit !== "0.00",
  );
  if (cells.length) {
    await transaction
      .insertInto("economic_financing_cells")
      .values(
        cells.map((cell) => ({
          application_id: applicationIds.get(cell.origin)!,
          line_id: cell.line,
          sale_id: saleId,
          debit: cell.debit,
          benefit: cell.benefit,
        })),
      )
      .execute();
  }
  return result;
}

// The sale coordinator captures one conditions version, funds the sale, then creates its origins.
export async function captureSaleOrigins(
  transaction: FinanceTransaction,
  saleId: string,
) {
  const sale = await transaction
    .selectFrom("economic_sales as sale")
    .innerJoin("economic_sale_funding as funding", "funding.sale_id", "sale.id")
    .innerJoin(
      "economic_conditions as conditions",
      "conditions.version",
      "sale.conditions_version",
    )
    .select([
      "sale.registered_at",
      "conditions.monetary_supplier_bps",
      "conditions.reinvestment_supplier_bps",
    ])
    .where("sale.id", "=", saleId)
    .executeTakeFirstOrThrow();
  const lines = await transaction
    .selectFrom("economic_sale_lines")
    .select(["id", "supplier_id", "final_price"])
    .where("sale_id", "=", saleId)
    .where("active", "=", true)
    .orderBy("ordinal")
    .execute();

  const numerator = String(sale.reinvestment_supplier_bps);
  const denominator = String(sale.monetary_supplier_bps);
  const withdrawalAt = boundaries(sale.registered_at.toISOString()).withdrawal;
  if (!withdrawalAt) throw new Error("INVALID_WITHDRAWAL_DATE");
  const created = lines.map((line) => {
    const { owner } = share(line.final_price, denominator, "10000");
    return {
      id: randomUUID(),
      supplier_id: line.supplier_id,
      sale_line_id: line.id,
      opening_entry_id: null,
      factor_numerator: sale.reinvestment_supplier_bps,
      factor_denominator: sale.monetary_supplier_bps,
      initial_amount: owner,
      remaining_amount: owner,
      benefit_budget: initialBenefit(owner, numerator, denominator),
      withdrawal_at: withdrawalAt,
    };
  });
  await transaction.insertInto("credit_origins").values(created).execute();
  return created;
}
