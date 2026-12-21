import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import {
  OPENING_BALANCES_CAPABILITY,
  OPENING_FUND_CAPABILITY,
} from "@reinventarse/contracts";
import { withCoordinatedTransaction } from "../../database/connection.js";
import type { DatabaseSchema } from "../../database/types.js";
import { businessDate } from "../f03/domain/rules.js";
import {
  persistOpeningBalanceBatch,
  persistOpeningFund,
  requireCapability,
  revalidateStaff,
  type EconomicActor,
} from "../f04/application/economic-service.js";
import { sumMoney } from "../f04/domain/money.js";
import {
  transitionError,
  type TransitionManifest,
  type TransitionPlan,
} from "./transition-manifest.js";

type Db = Kysely<DatabaseSchema>;
type Lot = TransitionManifest["lots"][number];
type Receipt = {
  supplierCount: number;
  garmentCount: number;
  openingTotal: string;
  openingPending: number;
  suppliers: { reference: string; id: string }[];
  garments: { reference: string; id: string; code: string }[];
};

async function journal(db: Db, plan: TransitionPlan) {
  const rows = await db
    .selectFrom("f08_transition_batches")
    .select(["lot_number", "fingerprint", "receipt"])
    .where("source_key", "=", plan.manifest.sourceKey)
    .orderBy("lot_number")
    .execute();
  if (
    rows.some(
      (row, index) =>
        row.fingerprint !== plan.fingerprint ||
        row.lot_number !== index + 1 ||
        row.lot_number > plan.manifest.lots.length,
    )
  )
    transitionError(
      "TRANSITION_SOURCE_CHANGED",
      "La fuente difiere del ensayo iniciado. Conservá la versión y referencias originales.",
    );
  return rows;
}

async function checkFund(db: Db, plan: TransitionPlan) {
  const fund = await db
    .selectFrom("opening_fund")
    .select(["cash", "transfer"])
    .where("singleton_id", "=", 1)
    .executeTakeFirst();
  if (
    fund &&
    (fund.cash !== plan.manifest.openingFund.cash ||
      fund.transfer !== plan.manifest.openingFund.transfer)
  )
    transitionError(
      "TRANSITION_FUND_CONFLICT",
      "El fondo inicial registrado difiere del manifiesto.",
    );
  return Boolean(fund);
}

async function checkLot(db: Db, lot: Lot, cutoff: Date) {
  if (!lot.garments.length) return;
  const { garments } = lot;
  const unique = (values: (string | undefined)[]) => [
    ...new Set(values.filter((value): value is string => value !== undefined)),
  ];
  const tariffLabels = unique(garments.map((item) => item.tariffLabel));
  const categoryIds = unique(garments.map((item) => item.categoryId));
  const subcategoryIds = unique(garments.map((item) => item.subcategoryId));
  const segmentIds = unique(garments.map((item) => item.segmentId));
  const codes = await db
    .selectFrom("inventory_items")
    .select("code")
    .where(
      "code",
      "in",
      garments.map((item) => item.code),
    )
    .execute();
  const taken = new Set(codes.map((item) => item.code));
  const tariffs = new Set(
    (
      await db
        .selectFrom("price_tariffs")
        .select("label")
        .where("label", "in", tariffLabels)
        .execute()
    ).map((row) => row.label),
  );
  const categories = new Set(
    (categoryIds.length
      ? await db
          .selectFrom("inventory_categories")
          .select("id")
          .where("id", "in", categoryIds)
          .execute()
      : []
    ).map((row) => row.id),
  );
  const subcategories = new Map(
    (subcategoryIds.length
      ? await db
          .selectFrom("inventory_subcategories")
          .select(["id", "category_id"])
          .where("id", "in", subcategoryIds)
          .execute()
      : []
    ).map((row) => [row.id, row.category_id]),
  );
  const segments = new Set(
    (segmentIds.length
      ? await db
          .selectFrom("inventory_segments")
          .select("id")
          .where("id", "in", segmentIds)
          .execute()
      : []
    ).map((row) => row.id),
  );
  const lastDay = businessDate(cutoff);
  for (const garment of garments) {
    if (taken.has(garment.code))
      transitionError(
        "TRANSITION_CODE_EXISTS",
        `El código de ${garment.reference} ya existe.`,
      );
    if (!tariffs.has(garment.tariffLabel))
      transitionError(
        "TRANSITION_TARIFF_MISSING",
        `Falta el tarifario de ${garment.reference}.`,
      );
    if (
      (garment.categoryId && !categories.has(garment.categoryId)) ||
      (garment.subcategoryId &&
        subcategories.get(garment.subcategoryId) !== garment.categoryId) ||
      (garment.segmentId && !segments.has(garment.segmentId))
    )
      transitionError(
        "TRANSITION_CLASSIFICATION",
        `Revisá las clasificaciones de ${garment.reference}.`,
      );
    if (garment.receivedOn && garment.receivedOn > lastDay)
      transitionError(
        "TRANSITION_RECEIPT_DATE",
        `La fecha de ingreso de ${garment.reference} es posterior al corte.`,
      );
  }
}

export async function preflightTransition(database: Db, plan: TransitionPlan) {
  return database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (tx) => {
      const completed = await journal(tx, plan);
      await checkFund(tx, plan);
      for (const lot of plan.manifest.lots.slice(completed.length))
        await checkLot(tx, lot, plan.cutoff);
      const suppliers = plan.manifest.lots.flatMap((lot) => lot.suppliers);
      return {
        fingerprint: plan.fingerprint,
        cutoff: plan.cutoff.toISOString(),
        batches: {
          completed: completed.length,
          total: plan.manifest.lots.length,
        },
        inventory: plan.manifest.lots.reduce(
          (total, lot) => total + lot.garments.length,
          0,
        ),
        suppliers: suppliers.length,
        knownObligations: sumMoney(
          suppliers.flatMap((supplier) =>
            supplier.opening === null ? [] : [supplier.opening],
          ),
        ),
        pendingBalances: suppliers.filter(
          (supplier) => supplier.opening === null,
        ).length,
        openingMoney: sumMoney([
          plan.manifest.openingFund.cash,
          plan.manifest.openingFund.transfer,
        ]),
        pendingOperations: plan.manifest.pendingOperations,
      };
    });
}

export async function publishTransitionLot(
  database: Db,
  authenticated: EconomicActor,
  plan: TransitionPlan,
  lotNumber: number,
) {
  const lot = plan.manifest.lots[lotNumber - 1];
  if (!lot)
    transitionError(
      "TRANSITION_LOT_NOT_FOUND",
      "El número de lote no pertenece al manifiesto.",
    );
  return withCoordinatedTransaction(
    database,
    async (tx) => {
      const now = new Date();
      const staff = await revalidateStaff(
        tx,
        authenticated,
        OPENING_BALANCES_CAPABILITY,
        now,
      );
      requireCapability(staff, "suppliers.read");
      requireCapability(staff, "inventory.manage");
      requireCapability(staff, OPENING_FUND_CAPABILITY);
      const completed = await journal(tx, plan);
      const previous = completed[lotNumber - 1];
      if (previous) return { lotNumber, replayed: true };
      if (completed.length + 1 !== lotNumber)
        transitionError(
          "TRANSITION_LOT_OUT_OF_ORDER",
          "Incorporá los lotes pendientes en orden.",
        );
      const fundAlreadyConfirmed = await checkFund(tx, plan);
      if (lot.garments.length)
        await sql`LOCK TABLE inventory_items IN SHARE ROW EXCLUSIVE MODE`.execute(
          tx,
        );
      await checkLot(tx, lot, plan.cutoff);
      if (!fundAlreadyConfirmed)
        await persistOpeningFund(
          tx,
          authenticated.id,
          plan.manifest.openingFund,
          now,
        );

      const suppliers = lot.suppliers.map((supplier) => ({
        id: randomUUID(),
        name: supplier.name.trim().normalize("NFC"),
        archived_at: supplier.archived ? now : null,
        donation_consent: supplier.donation,
        reference: supplier.reference,
      }));
      const supplierIds = new Map(
        suppliers.map((supplier) => [supplier.reference, supplier.id]),
      );
      await tx
        .insertInto("suppliers")
        .values(
          suppliers.map((supplier) => ({
            id: supplier.id,
            name: supplier.name,
            name_normalized: supplier.name.toLowerCase(),
            archived_at: supplier.archived_at,
            donation_consent: supplier.donation_consent,
            created_at: now,
            updated_at: now,
          })),
        )
        .execute();
      await tx
        .insertInto("supplier_history")
        .values(
          suppliers.map((supplier) => ({
            id: randomUUID(),
            supplier_id: supplier.id,
            actor_staff_id: authenticated.id,
            action: "created" as const,
            before_state: null,
            after_state: {
              sourceReference: supplier.reference,
              transition: plan.manifest.sourceKey,
            },
            created_at: now,
          })),
        )
        .execute();

      const garments = lot.garments.map((item) => ({ id: randomUUID(), item }));
      for (let offset = 0; offset < garments.length; offset += 500) {
        const batch = garments.slice(offset, offset + 500);
        await tx
          .insertInto("inventory_items")
          .values(
            batch.map(({ id, item }) => ({
              id,
              code: item.code,
              supplier_id: supplierIds.get(item.supplierReference)!,
              tariff_label: item.tariffLabel,
              category_id: item.categoryId ?? null,
              subcategory_id: item.subcategoryId ?? null,
              segment_id: item.segmentId ?? null,
              received_on: item.receivedOn ?? null,
              product_name: item.productName ?? null,
              color: item.color ?? null,
              size: item.size ?? null,
              brand: item.brand ?? null,
              status: "available" as const,
              created_at: now,
              updated_at: now,
            })),
          )
          .execute();
        await tx
          .insertInto("inventory_item_history")
          .values(
            batch.map(({ id, item }) => ({
              id: randomUUID(),
              inventory_item_id: id,
              actor_staff_id: authenticated.id,
              action: "received" as const,
              reason: "Incorporación de inventario vigente",
              before_state: null,
              after_state: {
                sourceReference: item.reference,
                code: item.code,
                transition: plan.manifest.sourceKey,
              },
              created_at: now,
            })),
          )
          .execute();
      }
      if (garments.length)
        await sql`SELECT setval('inventory_item_code_seq', greatest(
        (SELECT max(code) FROM inventory_items), (SELECT last_value FROM inventory_item_code_seq)
      ), true)`.execute(tx);
      const opening = await persistOpeningBalanceBatch(
        tx,
        authenticated.id,
        {
          sourceKey: `f08:${plan.fingerprint}:${lotNumber}`,
          entries: lot.suppliers.map((supplier) => ({
            supplierId: supplierIds.get(supplier.reference)!,
            sourceReference: supplier.reference,
            amount: supplier.opening,
          })),
        },
        now,
      );
      const receipt: Receipt = {
        supplierCount: suppliers.length,
        garmentCount: garments.length,
        openingTotal: opening.total,
        openingPending: opening.pending,
        suppliers: suppliers.map(({ id, reference }) => ({ id, reference })),
        garments: garments.map(({ id, item }) => ({
          id,
          reference: item.reference,
          code: item.code,
        })),
      };
      await tx
        .insertInto("f08_transition_batches")
        .values({
          source_key: plan.manifest.sourceKey,
          lot_number: lotNumber,
          fingerprint: plan.fingerprint,
          cutoff: plan.cutoff,
          actor_staff_id: authenticated.id,
          applied_at: now,
          receipt,
        })
        .execute();
      return { lotNumber, replayed: false };
    },
    { lockTimeoutMs: 3000, statementTimeoutMs: 20_000 },
  );
}

export async function reconcileTransition(database: Db, plan: TransitionPlan) {
  return database
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (tx) => {
      const completed = await journal(tx, plan);
      const fundPresent = await checkFund(tx, plan);
      let suppliers = 0;
      let garments = 0;
      let pendingBalances = 0;
      const amounts: string[] = [];
      for (const row of completed) {
        const receipt = row.receipt as Receipt;
        const lot = plan.manifest.lots[row.lot_number - 1]!;
        const supplierByRef = new Map(
          receipt.suppliers.map((entry) => [entry.reference, entry.id]),
        );
        const garmentByRef = new Map(
          receipt.garments.map((entry) => [entry.reference, entry.id]),
        );
        const entries = await tx
          .selectFrom("opening_balance_entries as entry")
          .innerJoin(
            "opening_balance_batches as batch",
            "batch.id",
            "entry.batch_id",
          )
          .innerJoin(
            "suppliers as supplier",
            "supplier.id",
            "entry.supplier_id",
          )
          .leftJoin(
            "credit_origins as origin",
            "origin.opening_entry_id",
            "entry.id",
          )
          .select([
            "entry.supplier_id",
            "entry.source_reference",
            "entry.amount",
            "origin.initial_amount",
            "origin.factor_numerator",
            "origin.factor_denominator",
            "origin.withdrawal_at",
          ])
          .where(
            "batch.source_key",
            "=",
            `f08:${plan.fingerprint}:${row.lot_number}`,
          )
          .execute();
        const balanceByRef = new Map(
          entries.map((entry) => [entry.source_reference, entry]),
        );
        if (
          entries.length !== lot.suppliers.length ||
          supplierByRef.size !== lot.suppliers.length
        )
          transitionError(
            "TRANSITION_RECONCILIATION",
            `Cantidad de cuentas discrepante en lote ${row.lot_number}.`,
          );
        for (const supplier of lot.suppliers) {
          const current = balanceByRef.get(supplier.reference);
          const due = supplier.opening !== null && supplier.opening !== "0.00";
          if (
            !current ||
            current.amount !== supplier.opening ||
            current.supplier_id !== supplierByRef.get(supplier.reference) ||
            (due &&
              (current.initial_amount !== supplier.opening ||
                current.factor_numerator !== 1 ||
                current.factor_denominator !== 1 ||
                current.withdrawal_at !== null)) ||
            (!due && current.initial_amount !== null)
          )
            transitionError(
              "TRANSITION_RECONCILIATION",
              `Discrepancia en el arrastre de ${supplier.reference}.`,
            );
          if (current.amount === null) pendingBalances++;
          else amounts.push(current.amount);
        }
        if (garmentByRef.size !== lot.garments.length)
          transitionError(
            "TRANSITION_RECONCILIATION",
            `Cantidad de prendas discrepante en lote ${row.lot_number}.`,
          );
        const ids = [...garmentByRef.values()];
        const items = ids.length
          ? await tx
              .selectFrom("inventory_items")
              .select(["id", "supplier_id", "code"])
              .where("id", "in", ids)
              .execute()
          : [];
        const itemsById = new Map(items.map((item) => [item.id, item]));
        for (const expected of lot.garments) {
          const actual = itemsById.get(garmentByRef.get(expected.reference)!);
          if (
            !actual ||
            actual.code !== expected.code ||
            actual.supplier_id !== supplierByRef.get(expected.supplierReference)
          )
            transitionError(
              "TRANSITION_RECONCILIATION",
              `Discrepancia en la prenda ${expected.reference}.`,
            );
        }
        suppliers += entries.length;
        garments += items.length;
      }
      if (completed.length && !fundPresent)
        transitionError(
          "TRANSITION_RECONCILIATION",
          "Falta el fondo confirmado del ensayo.",
        );
      return {
        complete: completed.length === plan.manifest.lots.length,
        suppliers,
        garments,
        pendingBalances,
        knownObligations: sumMoney(amounts),
        pendingOperations: plan.manifest.pendingOperations,
      };
    });
}
