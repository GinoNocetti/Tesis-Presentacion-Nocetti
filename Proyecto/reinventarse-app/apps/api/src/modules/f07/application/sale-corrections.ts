import { randomUUID } from "node:crypto";
import type { Correction } from "@reinventarse/contracts";
import { HttpError } from "../../../http/errors.js";
import { PricingService } from "../../f03/application/pricing-service.js";
import { calculateDiscountCents, normalizeText } from "../../f03/domain/rules.js";
import { readConditions } from "../../f04/application/economic-service.js";
import { captureSaleOrigins } from "../../f04/application/sale-economics.js";
import {
  cents,
  initialBenefit,
  share,
  sumMoney,
} from "../../f04/domain/money.js";
import { boundaries } from "../../f04/domain/time.js";
import { requireRecordedFunds } from "../../f06/application/cash-ledger.js";
import {
  figure,
  guardAccounts,
  record,
  reject,
  type CorrectionActor,
  type Db,
  type Plan,
  type Tx,
} from "./correction-plan.js";

type SaleCorrection = Extract<
  Correction,
  { kind: "void" | "price" | "exchange" }
>;
const minus = (left: string, right: string) =>
  cents(left).minus(cents(right)).div(100).toFixed(2);
const ars = (value: number) =>
  String(value).padStart(3, "0").replace(/(..)$/, ".$1");

function lineQuery(db: Db) {
  return db
    .selectFrom("economic_sale_lines as line")
    .innerJoin("economic_sales as sale", "sale.id", "line.sale_id")
    .innerJoin("economic_sale_funding as funding", "funding.sale_id", "sale.id")
    .innerJoin(
      "economic_line_complements as complement",
      "complement.line_id",
      "line.id",
    )
    .innerJoin("credit_origins as origin", "origin.sale_line_id", "line.id")
    .innerJoin("inventory_items as item", "item.id", "line.item_id")
    .innerJoin("suppliers as owner", "owner.id", "line.supplier_id")
    .selectAll("line")
    .select([
      "sale.registered_at",
      "sale.sale_ordinal",
      "sale.buyer_supplier_id",
      "sale.buyer_name",
      "funding.external_method",
      "complement.amount as external",
      "origin.id as origin_id",
      "origin.initial_amount",
      "origin.remaining_amount",
      "origin.purchased_amount",
      "origin.withdrawn_amount",
      "origin.benefit_applied",
      "origin.benefit_removed",
      "origin.benefit_budget",
      "origin.factor_numerator",
      "origin.factor_denominator",
      "item.status as item_status",
      "item.version as item_version",
      "item.code as current_item_code",
      "item.product_name as current_product",
      "owner.name as current_supplier",
    ]);
}
type Line = Awaited<
  ReturnType<ReturnType<typeof lineQuery>["executeTakeFirstOrThrow"]>
>;

async function financing(db: Db, lines: Line[]) {
  return db
    .selectFrom("economic_financing_cells as cell")
    .innerJoin(
      "credit_applications as application",
      "application.id",
      "cell.application_id",
    )
    .innerJoin("credit_origins as origin", "origin.id", "application.origin_id")
    .select([
      "cell.line_id",
      "cell.application_id",
      "cell.debit",
      "cell.benefit",
      "application.origin_id",
      "application.debit as original_debit",
      "application.benefit as original_benefit",
      "origin.remaining_amount",
      "origin.purchased_amount",
      "origin.benefit_applied",
    ])
    .where(
      "cell.line_id",
      "in",
      lines.map(({ id }) => id),
    )
    .where("application.active", "=", true)
    .orderBy("origin.fifo_ordinal")
    .orderBy("cell.line_id")
    .execute();
}
type Cells = Awaited<ReturnType<typeof financing>>;

async function restoreFinancing(tx: Tx, cells: Cells) {
  const byApplication = new Map<string, Cells>();
  for (const cell of cells) {
    const grouped = byApplication.get(cell.application_id) ?? [];
    grouped.push(cell);
    byApplication.set(cell.application_id, grouped);
  }
  for (const [id, grouped] of byApplication) {
    const original = grouped[0]!;
    const debit = sumMoney(grouped.map((cell) => cell.debit));
    const benefit = sumMoney(grouped.map((cell) => cell.benefit));
    const left = minus(original.original_debit, debit);
    const remainingBenefit = minus(original.original_benefit, benefit);
    await tx
      .updateTable("credit_origins")
      .set({
        remaining_amount: sumMoney([original.remaining_amount, debit]),
        purchased_amount: minus(original.purchased_amount, debit),
        benefit_applied: minus(original.benefit_applied, benefit),
      })
      .where("id", "=", original.origin_id)
      .executeTakeFirstOrThrow();
    await tx
      .updateTable("credit_applications")
      .set(
        left === "0.00" && remainingBenefit === "0.00"
          ? { active: false }
          : { debit: left, benefit: remainingBenefit },
      )
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
  }
}

async function reverseLine(
  tx: Tx,
  line: Line,
  revision: string,
  actor: CorrectionActor,
  at: Date,
  releaseItem: boolean,
) {
  await tx
    .updateTable("economic_sale_lines")
    .set({ active: false })
    .where("id", "=", line.id)
    .executeTakeFirstOrThrow();
  await tx
    .updateTable("credit_origins")
    .set({
      initial_amount: "0.00",
      remaining_amount: "0.00",
      benefit_budget: "0.00",
    })
    .where("id", "=", line.origin_id)
    .executeTakeFirstOrThrow();
  await tx
    .insertInto("economic_line_reversals")
    .values({ line_id: line.id, correction_id: revision })
    .execute();
  if (!releaseItem) return;
  await tx
    .updateTable("inventory_items")
    .set({
      status: "available",
      version: line.item_version + 1,
      updated_at: at,
    })
    .where("id", "=", line.item_id)
    .executeTakeFirstOrThrow();
  await tx
    .insertInto("inventory_item_history")
    .values({
      id: randomUUID(),
      inventory_item_id: line.item_id,
      actor_staff_id: actor.id,
      action: "updated",
      reason: null,
      before_state: { status: "sold", saleId: line.sale_id },
      after_state: { status: "available", correctionId: revision },
      created_at: at,
    })
    .execute();
}

async function hasUsedCredit(db: Db, lines: Line[]) {
  return db
    .selectFrom("credit_applications")
    .select("id")
    .where(
      "origin_id",
      "in",
      lines.map(({ origin_id }) => origin_id),
    )
    .executeTakeFirst();
}

async function saleMovement(db: Db, saleId: string) {
  return db
    .selectFrom("economic_cash_movements")
    .select(["id", "method", "amount"])
    .where("sale_id", "=", saleId)
    .where("active", "=", true)
    .executeTakeFirst();
}

async function reduceCash(db: Db, method: "cash" | "transfer", amount: string) {
  if (amount === "0.00") return;
  const fund = await db
    .selectFrom("opening_fund")
    .select("singleton_id")
    .executeTakeFirst();
  if (fund) await requireRecordedFunds(db, method, amount);
}

async function planVoid(
  db: Db,
  input: Extract<SaleCorrection, { kind: "void" }>,
  lines: Line[],
  cells: Cells,
): Promise<Plan> {
  const first = lines[0]!;
  if (input.duplicateOf) {
    if (input.duplicateOf === input.saleId)
      reject("Indicá la venta real que debe conservarse.");
    const retained = await lineQuery(db)
      .where("line.sale_id", "=", input.duplicateOf)
      .where("line.active", "=", true)
      .execute();
    if (
      retained.length !== lines.length ||
      lines.some(
        (line) =>
          !retained.some(
            (item) =>
              item.item_id === line.item_id &&
              item.final_price === line.final_price,
          ),
      )
    )
      reject(
        "No se pudo comprobar el duplicado contra la venta real vinculada.",
      );
  }
  const cash = await saleMovement(db, first.sale_id);
  const cancelled = sumMoney(lines.map((line) => line.external));
  if (cents(cancelled).gt(cents(cash?.amount ?? "0.00")))
    reject(
      "El cobro de la línea está vinculado a otra operación.",
    );
  const remainingCash = cash ? minus(cash.amount, cancelled) : "0.00";
  if (cash) await reduceCash(db, cash.method, cancelled);
  if (cells.length && first.buyer_supplier_id) {
    const later = await db
      .selectFrom("credit_applications as application")
      .innerJoin(
        "credit_origins as origin",
        "origin.id",
        "application.origin_id",
      )
      .leftJoin("economic_sales as sale", "sale.id", "application.sale_id")
      .leftJoin(
        "withdrawal_intents as withdrawal",
        "withdrawal.id",
        "application.withdrawal_id",
      )
      .select("application.id")
      .where("application.active", "=", true)
      .where("origin.supplier_id", "=", first.buyer_supplier_id)
      .where((eb) =>
        eb.or([
          eb("sale.sale_ordinal", ">", first.sale_ordinal),
          eb("withdrawal.resolved_at", ">=", first.registered_at),
        ]),
      )
      .where("application.origin_id", "not in", [
        ...new Set(cells.map((cell) => cell.origin_id)),
      ])
      .executeTakeFirst();
    if (later)
      reject(
        "La devolución de financiación modificaría el orden de aplicaciones posteriores.",
      );
  }
  return {
    rows: [
      figure(
        "Venta vigente",
        sumMoney(lines.map((line) => line.final_price)),
        "0.00",
      ),
      figure(
        "Créditos generados",
        sumMoney(lines.map((line) => line.initial_amount)),
        "0.00",
      ),
      figure("Cobro documental", cash?.amount ?? "0.00", remainingCash),
      figure(
        "Saldo aplicado",
        sumMoney(cells.map((cell) => cell.debit)),
        "0.00",
      ),
    ],
    snapshot: { lines, cells, cash },
    apply: async (tx, actor, at, rows) => {
      await restoreFinancing(tx, cells);
      let id = "";
      for (const line of lines) {
        const recorded = await record(
          tx,
          { sale_line_id: line.id },
          input,
          actor,
          at,
          {
            line,
            financing: cells.filter((cell) => cell.line_id === line.id),
            cash,
          },
          { active: false, duplicateOf: input.duplicateOf ?? null },
          rows,
        );
        id ||= recorded;
        await reverseLine(tx, line, recorded, actor, at, !input.duplicateOf);
      }
      if (cash)
        await tx
          .updateTable("economic_cash_movements")
          .set(
            remainingCash === "0.00"
              ? { active: false }
              : { amount: remainingCash },
          )
          .where("id", "=", cash.id)
          .execute();
      return { id, replacementSaleId: null };
    },
  };
}

async function planPrice(
  db: Db,
  input: Extract<SaleCorrection, { kind: "price" }>,
  line: Line,
  cells: Cells,
): Promise<Plan> {
  const tariff = await db.selectFrom("price_tariffs")
    .select(["label", "price_cents", "version", "updated_at"])
    .where("label_normalized", "=", normalizeText(input.tariffLabel).toLowerCase())
    .executeTakeFirst();
  if (!tariff)
    throw new HttpError(422, "TARIFF_NOT_CONFIGURED", "Elegí una tarifa vigente del tarifario.");
  const base = ars(tariff.price_cents);
  const amount = ars(tariff.price_cents - calculateDiscountCents(tariff.price_cents, line.discount_bps));
  if (amount === line.final_price)
    throw new HttpError(
      422,
      "CORRECTION_UNCHANGED",
      "El precio indicado coincide con el precio registrado.",
    );
  if (cents(amount).isZero())
    reject("La tarifa y el descuento registrados dejan el precio corregido en cero.");
  const uses = sumMoney([line.purchased_amount, line.withdrawn_amount]);
  const { owner } = share(
    amount,
    String(line.factor_denominator),
    "10000",
  );
  const balance = minus(owner, uses);
  const budget = initialBenefit(
    owner,
    String(line.factor_numerator),
    String(line.factor_denominator),
  );
  if (
    balance.startsWith("-") ||
    cents(budget).lt(
      cents(sumMoney([line.benefit_applied, line.benefit_removed])),
    )
  )
    reject(
      "El crédito corregido no respalda las aplicaciones posteriores registradas.",
    );
  const fixedFunding = sumMoney(
    cells.flatMap((cell) => [cell.debit, cell.benefit]),
  );
  const external = minus(amount, fixedFunding);
  if (external.startsWith("-"))
    reject("El nuevo precio requeriría reasignar financiación histórica.");
  const cash = await saleMovement(db, line.sale_id);
  const delta = minus(line.external, external);
  if (!cash && external !== line.external)
    reject("No hay un cobro vinculado que justifique el importe corregido.");
  if (cash && !delta.startsWith("-")) await reduceCash(db, cash.method, delta);
  const nextCash = cash
    ? minus(sumMoney([cash.amount, external]), line.external)
    : "0.00";
  if (nextCash.startsWith("-"))
    reject("El cobro atribuido a la línea supera el movimiento vinculado.");
  return {
    rows: [
      figure("Precio base", line.base_price, base),
      figure("Precio de la prenda", line.final_price, amount),
      figure("Crédito generado", line.initial_amount, owner),
      figure("Saldo del crédito", line.remaining_amount, balance),
      figure("Cobro atribuido", line.external, external),
    ],
    snapshot: { line, cells, cash, tariff },
    apply: async (tx, actor, at, rows) => {
      const id = await record(
        tx,
        { sale_line_id: line.id },
        input,
        actor,
        at,
        { line, cash, cells },
        {
          amount,
          basePrice: base,
          tariffLabel: tariff.label,
          tariffVersion: tariff.version,
          owner,
          balance,
          budget,
          external,
          cashAmount: nextCash,
        },
        rows,
      );
      await tx
        .updateTable("economic_sale_lines")
        .set({ base_price: base, final_price: amount })
        .where("id", "=", line.id)
        .execute();
      await tx
        .updateTable("credit_origins")
        .set({
          initial_amount: owner,
          remaining_amount: balance,
          benefit_budget: budget,
        })
        .where("id", "=", line.origin_id)
        .execute();
      await tx
        .updateTable("economic_line_complements")
        .set({ amount: external })
        .where("line_id", "=", line.id)
        .execute();
      if (cash)
        await tx
          .updateTable("economic_cash_movements")
          .set(nextCash === "0.00" ? { active: false } : { amount: nextCash })
          .where("id", "=", cash.id)
          .execute();
      return { id, replacementSaleId: null };
    },
  };
}

async function planExchange(
  db: Db,
  input: Extract<SaleCorrection, { kind: "exchange" }>,
  line: Line,
  cells: Cells,
  at: Date,
): Promise<Plan> {
  const end = boundaries(line.registered_at.toISOString()).exchangeExclusive;
  if (!end || at >= new Date(end))
    reject("Venció el plazo de cambio de esta prenda.");
  if (BigInt(input.code) > 9223372036854775807n)
    reject("No encontramos la prenda de reemplazo.");
  const item = await db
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
      "item.supplier_id",
      "item.status",
      "item.version",
      "item.product_name",
      "supplier.name as supplier",
      "category.name as category",
      "subcategory.name as subcategory",
      "segment.name as segment",
    ])
    .where("item.code", "=", input.code)
    .executeTakeFirst();
  if (!item || item.status !== "available")
    reject("La prenda de reemplazo no está disponible.");
  await guardAccounts(db, [item.supplier_id]);
  const tariff = await new PricingService(db).quote(item.id, undefined, at);
  const conditions = await readConditions(db);
  const price = ars(tariff.finalPriceCents);
  const funded = sumMoney(cells.flatMap((cell) => [cell.debit, cell.benefit]));
  const appliedExternal = minus(price, funded);
  if (appliedExternal.startsWith("-"))
    reject(
      "El reemplazo requiere redistribuir financiación sin una regla aprobada.",
    );
  const difference = minus(price, line.final_price);
  const additional = difference.startsWith("-") ? "0.00" : difference;
  const retained = difference.startsWith("-") ? difference.slice(1) : "0.00";
  if (additional !== "0.00" && !input.method)
    reject("Indicá el medio del cobro adicional.");
  const newCredit = share(
    price,
    String(conditions.monetary_supplier_bps),
    "10000",
  ).owner;
  return {
    rows: [
      figure("Precio", line.final_price, price),
      {
        label: "Prenda y proveedora",
        before: `Prenda #${line.item_code ?? line.current_item_code} · ${line.product_name ?? line.current_product ?? "Prenda sin nombre"} · ${line.supplier_name ?? line.current_supplier}`,
        after: `Prenda #${item.code} · ${item.product_name ?? "Prenda sin nombre"} · ${item.supplier}`,
        monetary: false,
      },
      figure("Crédito de la proveedora", line.initial_amount, newCredit),
      figure(
        "Variación de obligaciones",
        "0.00",
        minus(newCredit, line.initial_amount),
      ),
      figure("Financiación externa atribuida", line.external, appliedExternal),
      figure("Cobro adicional", "0.00", additional),
      figure("Diferencia comercial", "0.00", retained),
      figure(
        "Saldo reaplicado",
        sumMoney(cells.map((cell) => cell.debit)),
        sumMoney(cells.map((cell) => cell.debit)),
      ),
      figure(
        "Beneficio reaplicado",
        sumMoney(cells.map((cell) => cell.benefit)),
        sumMoney(cells.map((cell) => cell.benefit)),
      ),
    ],
    snapshot: {
      line,
      cells,
      item,
      price,
      base: tariff.basePriceCents,
      discount: tariff.discountBasisPoints,
      campaign: tariff.appliedCampaignId,
      conditions: conditions.version,
    },
    apply: async (tx, actor, now, rows) => {
      const saleId = randomUUID();
      const lineId = randomUUID();
      await tx
        .insertInto("economic_sales")
        .values({
          id: saleId,
          actor_staff_id: actor.id,
          actor_name:
            actor.display_name ??
            (actor.role === "socia" ? "Socia" : "Empleada"),
          buyer_supplier_id: line.buyer_supplier_id,
          buyer_name: line.buyer_name,
          conditions_version: conditions.version,
          registered_at: now,
        })
        .execute();
      await tx
        .insertInto("economic_sale_lines")
        .values({
          id: lineId,
          sale_id: saleId,
          ordinal: 1,
          item_id: item.id,
          supplier_id: item.supplier_id,
          item_code: item.code,
          product_name: item.product_name,
          supplier_name: item.supplier,
          category_name: item.category,
          subcategory_name: item.subcategory,
          segment_name: item.segment,
          base_price: ars(tariff.basePriceCents),
          discount_bps: tariff.discountBasisPoints,
          campaign_id: tariff.appliedCampaignId,
          campaign_name: tariff.appliedCampaignName,
          final_price: price,
        })
        .execute();
      await tx
        .insertInto("economic_sale_funding")
        .values({
          sale_id: saleId,
          algorithm: "f00-budget-v2",
          external_amount: appliedExternal,
          external_method:
            appliedExternal === "0.00"
              ? null
              : ((additional !== "0.00"
                  ? input.method
                  : line.external_method) ?? null),
        })
        .execute();
      await tx
        .insertInto("economic_line_complements")
        .values({ line_id: lineId, sale_id: saleId, amount: appliedExternal })
        .execute();
      await restoreFinancing(tx, cells);
      for (const cell of cells) {
        const applicationId = randomUUID();
        await tx
          .insertInto("credit_applications")
          .values({
            id: applicationId,
            sale_id: saleId,
            withdrawal_id: null,
            origin_id: cell.origin_id,
            debit: cell.debit,
            benefit: cell.benefit,
            benefit_removed: "0.00",
          })
          .execute();
        await tx
          .insertInto("economic_financing_cells")
          .values({
            application_id: applicationId,
            sale_id: saleId,
            line_id: lineId,
            debit: cell.debit,
            benefit: cell.benefit,
          })
          .execute();
        await tx
          .updateTable("credit_origins")
          .set({
            remaining_amount: cell.remaining_amount,
            purchased_amount: cell.purchased_amount,
            benefit_applied: cell.benefit_applied,
          })
          .where("id", "=", cell.origin_id)
          .execute();
      }
      await captureSaleOrigins(tx, saleId);
      const id = await record(
        tx,
        { sale_line_id: line.id },
        input,
        actor,
        now,
        { line, cells },
        {
          saleId,
          lineId,
          price,
          newCredit,
          additional,
          retained,
          appliedExternal,
        },
        rows,
      );
      await reverseLine(tx, line, id, actor, now, true);
      await tx
        .updateTable("inventory_items")
        .set({ status: "sold", version: item.version + 1, updated_at: now })
        .where("id", "=", item.id)
        .execute();
      await tx
        .insertInto("inventory_item_history")
        .values({
          id: randomUUID(),
          inventory_item_id: item.id,
          actor_staff_id: actor.id,
          action: "sold",
          reason: null,
          before_state: { status: "available" },
          after_state: { status: "sold", saleId },
          created_at: now,
        })
        .execute();
      if (additional !== "0.00" && input.method)
        await tx
          .insertInto("economic_cash_movements")
          .values({
            id: randomUUID(),
            sale_id: saleId,
            withdrawal_id: null,
            amount: additional,
            method: input.method,
            recorded_at: now,
            actor_staff_id: actor.id,
          })
          .execute();
      return { id, replacementSaleId: saleId };
    },
  };
}

export async function planSale(
  db: Db,
  input: SaleCorrection,
  at: Date,
): Promise<Plan> {
  const duplicate = input.kind === "void" && Boolean(input.duplicateOf);
  const lookup = lineQuery(db);
  const lines = await (
    input.kind === "void"
      ? lookup
          .where("line.sale_id", "=", input.saleId)
          .where((eb) =>
            duplicate
              ? eb.not(
                  eb.exists(
                    eb
                      .selectFrom("economic_line_reversals")
                      .select("line_id")
                      .whereRef("line_id", "=", "line.id"),
                  ),
                )
              : eb("line.active", "=", true),
          )
      : lookup.where("line.id", "=", input.lineId)
  )
    .orderBy("line.ordinal")
    .execute();
  const first = lines[0];
  if (!first)
    throw new HttpError(
      404,
      "CORRECTION_SOURCE_NOT_FOUND",
      "No se encontró una venta vigente para esta operación.",
    );
  if (
    lines.some(
      (line) => (!duplicate && !line.active) || line.item_status !== "sold",
    )
  )
    reject(
      "La línea original ya no está vigente o su prenda tiene un movimiento posterior.",
    );
  await guardAccounts(db, [
    ...lines.map((line) => line.supplier_id),
    first.buyer_supplier_id,
  ]);
  const cells = await financing(db, lines);
  if (
    lines.some(
      (line) =>
        sumMoney([
          line.external,
          ...cells
            .filter((cell) => cell.line_id === line.id)
            .flatMap((cell) => [cell.debit, cell.benefit]),
        ]) !== line.final_price,
    )
  )
    reject(
      "La financiación de la venta no está conciliada. Revisá sus aplicaciones de origen.",
    );
  if (input.kind === "price") return planPrice(db, input, first, cells);
  if (
    (await hasUsedCredit(db, lines)) ||
    lines.some((line) => line.initial_amount !== line.remaining_amount)
  )
    reject(
      "El crédito específico de la venta tiene aplicaciones.",
    );
  return input.kind === "void"
    ? planVoid(db, input, lines, cells)
    : planExchange(db, input, first, cells, at);
}
