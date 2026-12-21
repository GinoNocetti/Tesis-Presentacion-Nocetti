import { randomUUID } from "node:crypto";
import { sql, type Kysely, type Transaction } from "kysely";
import type {
  Campaign,
  CampaignSummary,
  CreateTariffRemoval,
  PriceQuote,
  ResolveTariffRemoval,
  Tariff,
  TariffRemoval,
  UpsertCampaignRequest,
  UpsertTariffRequest,
} from "@reinventarse/contracts";
import { withCoordinatedTransaction } from "../../../database/connection.js";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";
import { currentCampaign } from "./current-campaign.js";
import {
  businessDate,
  calculateDiscountCents,
  hashRequest,
  normalizeText,
} from "../domain/rules.js";

function toTariff(row: {
  label: string;
  price_cents: number;
  version: number;
  updated_at: Date | string;
}): Tariff {
  return {
    label: row.label,
    priceCents: row.price_cents,
    version: row.version,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function toTariffRemoval(row: {
  id: string;
  requester_name: string | null;
  snapshot: Record<string, unknown>;
  status: TariffRemoval["status"];
  created_at: Date;
}): TariffRemoval {
  return {
    id: row.id,
    requesterName: row.requester_name ?? "Empleada",
    tariffs: row.snapshot.tariffs as Tariff[],
    status: row.status,
    createdAt: row.created_at.toISOString(),
  };
}

function toCampaign(row: {
  id: string;
  name: string;
  scope: "all" | "category" | "segment";
  category_id: string | null;
  segment_id: string | null;
  percent_basis_points: number;
  starts_on: string;
  ends_on: string;
  is_active: boolean;
  version: number;
  updated_at: Date | string;
}): Campaign {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    categoryId: row.category_id,
    segmentId: row.segment_id,
    percentBasisPoints: row.percent_basis_points,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    isActive: row.is_active,
    version: row.version,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export class PricingService {
  constructor(private readonly database: Kysely<DatabaseSchema>) {}

  async listTariffs(): Promise<Tariff[]> {
    const rows = await this.database
      .selectFrom("price_tariffs")
      .selectAll()
      .orderBy("label_normalized", "asc")
      .limit(200)
      .execute();
    return rows.map(toTariff);
  }

  async upsertTariff(
    input: UpsertTariffRequest,
    now = new Date(),
  ): Promise<Tariff> {
    const label = normalizeText(input.label);
    return withCoordinatedTransaction(this.database, async (transaction) => {
      const before = await transaction
        .selectFrom("price_tariffs")
        .selectAll()
        .where("label_normalized", "=", label.toLowerCase())
        .forUpdate()
        .executeTakeFirst();
      let row;
      if (!before) {
        if (input.expectedVersion !== undefined)
          throw new HttpError(
            409,
            "TARIFF_VERSION_CONFLICT",
            "La tarifa cambió. Actualizá la lista antes de guardar.",
          );
        row = await transaction
          .insertInto("price_tariffs")
          .values({
            label,
            label_normalized: label.toLowerCase(),
            price_cents: input.priceCents,
            updated_at: now,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
      } else {
        if (
          input.expectedVersion === undefined ||
          before.version !== input.expectedVersion
        ) {
          throw new HttpError(
            409,
            "TARIFF_VERSION_CONFLICT",
            "La tarifa cambió. Actualizá la lista antes de guardar.",
          );
        }
        row = await transaction
          .updateTable("price_tariffs")
          .set({
            label,
            label_normalized: label.toLowerCase(),
            price_cents: input.priceCents,
            version: before.version + 1,
            updated_at: now,
          })
          .where("label", "=", before.label)
          .returningAll()
          .executeTakeFirstOrThrow();
      }
      await this.#bumpPricingRevision(transaction, now);
      return toTariff(row);
    });
  }

  #tariffRemovals(db = this.database) {
    return db
      .selectFrom("tariff_removal_requests as removal")
      .innerJoin(
        "staff_accounts as requester",
        "requester.id",
        "removal.requester_staff_id",
      )
      .selectAll("removal")
      .select("requester.display_name as requester_name");
  }

  async listPendingTariffRemovals(actorId: string, isSocia: boolean) {
    let query = this.#tariffRemovals().where("removal.status", "=", "pending");
    if (!isSocia)
      query = query.where("removal.requester_staff_id", "=", actorId);
    const rows = await query
      .orderBy("removal.created_at")
      .orderBy("removal.id")
      .limit(100)
      .execute();
    return rows.map(toTariffRemoval);
  }

  async createTariffRemoval(
    input: CreateTariffRemoval,
    actorId: string,
    isSocia: boolean,
    idempotencyKey: string,
    now = new Date(),
  ): Promise<TariffRemoval> {
    return withCoordinatedTransaction(this.database, async (transaction) => {
      const requestHash = hashRequest(input);
      const previous = await this.#tariffRemovals(transaction)
        .where("removal.requester_staff_id", "=", actorId)
        .where("removal.idempotency_key", "=", idempotencyKey)
        .executeTakeFirst();
      if (previous) {
        if (previous.request_hash !== requestHash)
          throw new HttpError(
            409,
            "TARIFF_REMOVAL_KEY_REUSED",
            "Esta solicitud ya se usó con otra selección.",
          );
        return toTariffRemoval(previous);
      }

      const tariffKeys = input.tariffs.map(({ label }) =>
        normalizeText(label).toLowerCase(),
      );
      const tariffs = await this.#checkTariffRemoval(
        transaction,
        input.tariffs,
        tariffKeys,
      );
      const pending = await transaction
        .selectFrom("tariff_removal_requests")
        .select("id")
        .where("status", "=", "pending")
        .where(sql<boolean>`tariff_keys && ${tariffKeys}::text[]`)
        .executeTakeFirst();
      if (pending)
        throw new HttpError(
          409,
          "TARIFF_REMOVAL_PENDING",
          "Ya hay una solicitud pendiente para alguna tarifa de la selección.",
        );

      const id = randomUUID();
      await transaction
        .insertInto("tariff_removal_requests")
        .values({
          id,
          requester_staff_id: actorId,
          idempotency_key: idempotencyKey,
          request_hash: requestHash,
          tariff_keys: tariffKeys,
          snapshot: { tariffs },
          status: isSocia ? "approved" : "pending",
          created_at: now,
          resolved_by_staff_id: isSocia ? actorId : null,
          resolved_at: isSocia ? now : null,
        })
        .execute();
      if (isSocia) await this.#removeTariffs(transaction, tariffKeys, now);
      return toTariffRemoval(
        await this.#tariffRemovals(transaction)
          .where("removal.id", "=", id)
          .executeTakeFirstOrThrow(),
      );
    });
  }

  async resolveTariffRemoval(
    id: string,
    decision: ResolveTariffRemoval["decision"],
    actorId: string,
    now = new Date(),
  ): Promise<TariffRemoval> {
    return withCoordinatedTransaction(this.database, async (transaction) => {
      const row = await this.#tariffRemovals(transaction)
        .where("removal.id", "=", id)
        .executeTakeFirst();
      if (!row)
        throw new HttpError(
          404,
          "TARIFF_REMOVAL_NOT_FOUND",
          "La solicitud ya no está disponible.",
        );
      const request = toTariffRemoval(row);
      if (request.status === decision) return request;
      if (request.status !== "pending")
        throw new HttpError(
          409,
          "TARIFF_REMOVAL_ALREADY_RESOLVED",
          "La solicitud ya fue resuelta. Actualizá la lista.",
        );
      if (decision === "approved") {
        await this.#checkTariffRemoval(
          transaction,
          request.tariffs,
          row.tariff_keys,
        );
        await this.#removeTariffs(transaction, row.tariff_keys, now);
      }
      await transaction
        .updateTable("tariff_removal_requests")
        .set({
          status: decision,
          resolved_by_staff_id: actorId,
          resolved_at: now,
        })
        .where("id", "=", id)
        .execute();
      return { ...request, status: decision };
    });
  }

  async #checkTariffRemoval(
    transaction: Transaction<DatabaseSchema>,
    targets: CreateTariffRemoval["tariffs"],
    keys: string[],
  ): Promise<Tariff[]> {
    if (new Set(keys).size !== keys.length)
      throw new HttpError(
        400,
        "TARIFF_REMOVAL_DUPLICATE",
        "Elegí cada tarifa una sola vez.",
      );
    const rows = await transaction
      .selectFrom("price_tariffs")
      .selectAll()
      .where("label_normalized", "in", keys)
      .execute();
    const tariffs = new Map(
      rows.map((row) => [row.label_normalized, toTariff(row)]),
    );
    const matched = targets.map((target, index) => {
      const tariff = tariffs.get(keys[index]!);
      if (
        !tariff ||
        tariff.version !== target.version ||
        tariff.updatedAt !== target.updatedAt
      )
        throw new HttpError(
          409,
          "TARIFF_VERSION_CONFLICT",
          "Alguna tarifa cambió o ya fue eliminada. Actualizá la lista antes de continuar.",
        );
      return tariff;
    });
    const linked = await transaction
      .selectFrom("inventory_items")
      .select("tariff_label")
      .where(
        sql`lower(tariff_label)`,
        "in",
        transaction
          .selectFrom("price_tariffs")
          .select(sql<string>`lower(label)`.as("lookup_label"))
          .where("label_normalized", "in", keys),
      )
      .orderBy("tariff_label")
      .executeTakeFirst();
    if (linked)
      throw new HttpError(
        409,
        "TARIFF_IN_USE",
        `La tarifa «${linked.tariff_label}» tiene prendas vinculadas. La selección completa se conserva.`,
      );
    return matched;
  }

  async #removeTariffs(
    transaction: Transaction<DatabaseSchema>,
    keys: string[],
    now: Date,
  ) {
    await transaction
      .deleteFrom("price_tariffs")
      .where("label_normalized", "in", keys)
      .execute();
    await this.#bumpPricingRevision(transaction, now);
  }

  async summarizeCampaigns(now = new Date()): Promise<CampaignSummary> {
    const today = businessDate(now);
    const { rows: [summary] } = await sql<CampaignSummary>`
      SELECT count(*)::int AS total,
        (count(*) FILTER (WHERE is_active AND starts_on <= ${today}::date AND ends_on > ${today}::date))::int AS active,
        (count(*) FILTER (WHERE is_active AND starts_on > ${today}::date))::int AS future,
        (count(*) FILTER (WHERE is_active AND ends_on <= ${today}::date))::int AS past,
        (count(*) FILTER (WHERE NOT is_active))::int AS inactive
      FROM price_campaigns
    `.execute(this.database);
    if (!summary) throw new Error("Campaign summary did not return totals");
    return summary;
  }

  async listCampaigns(): Promise<Campaign[]> {
    const rows = await this.database
      .selectFrom("price_campaigns")
      .selectAll()
      .orderBy("starts_on", "desc")
      .orderBy("id", "asc")
      .limit(500)
      .execute();
    return rows.map(toCampaign);
  }

  async createCampaign(
    input: UpsertCampaignRequest,
    now = new Date(),
  ): Promise<Campaign> {
    this.#validateCampaign(input);
    if (input.expectedVersion !== undefined)
      throw new HttpError(
        409,
        "CAMPAIGN_VERSION_CONFLICT",
        "La campaña no existe o cambió. Actualizá la lista.",
      );
    const id = randomUUID();
    return withCoordinatedTransaction(this.database, async (transaction) => {
      await this.#validateScopeTarget(transaction, input);
      const row = await transaction
        .insertInto("price_campaigns")
        .values({
          id,
          name: normalizeText(input.name),
          scope: input.scope,
          category_id:
            input.scope === "category" ? (input.categoryId ?? null) : null,
          segment_id:
            input.scope === "segment" ? (input.segmentId ?? null) : null,
          percent_basis_points: input.percentBasisPoints,
          starts_on: input.startsOn,
          ends_on: input.endsOn,
          is_active: input.isActive ?? true,
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.#bumpPricingRevision(transaction, now);
      return toCampaign(row);
    });
  }

  async updateCampaign(
    id: string,
    input: UpsertCampaignRequest,
    now = new Date(),
  ): Promise<Campaign> {
    this.#validateCampaign(input);
    if (input.expectedVersion === undefined)
      throw new HttpError(
        400,
        "CAMPAIGN_VERSION_REQUIRED",
        "La revisión de la campaña es obligatoria.",
      );
    return withCoordinatedTransaction(this.database, async (transaction) => {
      await this.#validateScopeTarget(transaction, input);
      const before = await transaction
        .selectFrom("price_campaigns")
        .selectAll()
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (!before)
        throw new HttpError(
          404,
          "CAMPAIGN_NOT_FOUND",
          "No encontramos esa campaña.",
        );
      if (before.version !== input.expectedVersion)
        throw new HttpError(
          409,
          "CAMPAIGN_VERSION_CONFLICT",
          "La campaña cambió. Actualizá la lista antes de guardar.",
        );
      const row = await transaction
        .updateTable("price_campaigns")
        .set({
          name: normalizeText(input.name),
          scope: input.scope,
          category_id:
            input.scope === "category" ? (input.categoryId ?? null) : null,
          segment_id:
            input.scope === "segment" ? (input.segmentId ?? null) : null,
          percent_basis_points: input.percentBasisPoints,
          starts_on: input.startsOn,
          ends_on: input.endsOn,
          is_active: input.isActive ?? before.is_active,
          version: before.version + 1,
          updated_at: now,
        })
        .where("id", "=", id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.#bumpPricingRevision(transaction, now);
      return toCampaign(row);
    });
  }

  async quote(
    itemId: string,
    expectedRevision?: string,
    now = new Date(),
  ): Promise<PriceQuote> {
    const item = await this.database
      .selectFrom("inventory_items")
      .select(["id", "category_id", "segment_id", "tariff_label"])
      .where("id", "=", itemId)
      .executeTakeFirst();
    if (!item)
      throw new HttpError(
        404,
        "INVENTORY_ITEM_NOT_FOUND",
        "No encontramos esa prenda.",
      );
    const tariff = await this.database
      .selectFrom("price_tariffs")
      .select(["price_cents"])
      .where("label_normalized", "=", item.tariff_label.toLowerCase())
      .executeTakeFirst();
    if (!tariff)
      throw new HttpError(
        409,
        "TARIFF_NOT_CONFIGURED",
        "La etiqueta de la prenda todavía no tiene un precio configurado.",
      );
    const { rows: [campaign] } = await sql<{ id: string; name: string; percent_basis_points: number }>`
      select promo.* from (select ${item.category_id}::uuid as category, ${item.segment_id}::uuid as segment) ref
      join lateral ${currentCampaign("ref.category", "ref.segment", now)} promo on true
    `.execute(this.database);
    const discountBasisPoints = campaign?.percent_basis_points ?? 0;
    const discountCents = calculateDiscountCents(
      tariff.price_cents,
      discountBasisPoints,
    );
    const revisionRow = await this.database
      .selectFrom("system_write_coordinator")
      .select("revision")
      .where("singleton_id", "=", 1)
      .executeTakeFirstOrThrow();
    const pricingRevision = String(revisionRow.revision);
    return {
      itemId,
      basePriceCents: tariff.price_cents,
      discountBasisPoints,
      discountCents,
      finalPriceCents: tariff.price_cents - discountCents,
      appliedCampaignId: campaign?.id ?? null,
      appliedCampaignName: campaign?.name ?? null,
      pricingRevision,
      revisionChanged:
        expectedRevision !== undefined && expectedRevision !== pricingRevision,
      validAt: now.toISOString(),
    };
  }

  async #validateScopeTarget(
    transaction: Transaction<DatabaseSchema>,
    input: UpsertCampaignRequest,
  ): Promise<void> {
    if (input.scope === "all") {
      if (input.categoryId || input.segmentId)
        throw new HttpError(
          400,
          "CAMPAIGN_SCOPE_INVALID",
          "Una promoción general no lleva categoría ni segmento.",
        );
      return;
    }
    if (input.scope === "category") {
      if (!input.categoryId || input.segmentId)
        throw new HttpError(
          400,
          "CAMPAIGN_SCOPE_INVALID",
          "Seleccioná una categoría para esta promoción.",
        );
      const found = await transaction
        .selectFrom("inventory_categories")
        .select("id")
        .where("id", "=", input.categoryId)
        .where("is_active", "=", true)
        .executeTakeFirst();
      if (!found)
        throw new HttpError(
          400,
          "CAMPAIGN_TARGET_NOT_FOUND",
          "La categoría seleccionada no está disponible.",
        );
      return;
    }
    if (!input.segmentId || input.categoryId)
      throw new HttpError(
        400,
        "CAMPAIGN_SCOPE_INVALID",
        "Seleccioná un segmento para esta promoción.",
      );
    const found = await transaction
      .selectFrom("inventory_segments")
      .select("id")
      .where("id", "=", input.segmentId)
      .where("is_active", "=", true)
      .executeTakeFirst();
    if (!found)
      throw new HttpError(
        400,
        "CAMPAIGN_TARGET_NOT_FOUND",
        "El segmento seleccionado no está disponible.",
      );
  }

  #validateCampaign(input: UpsertCampaignRequest): void {
    if (normalizeText(input.name).length === 0)
      throw new HttpError(
        400,
        "CAMPAIGN_NAME_REQUIRED",
        "Indicá un nombre para la campaña.",
      );
    if (input.endsOn <= input.startsOn)
      throw new HttpError(
        400,
        "CAMPAIGN_DATES_INVALID",
        "La fecha final debe ser posterior a la fecha inicial.",
      );
    if (input.percentBasisPoints < 1 || input.percentBasisPoints > 10_000)
      throw new HttpError(
        400,
        "CAMPAIGN_PERCENT_INVALID",
        "El descuento debe estar entre 0,01 % y 100 %.",
      );
  }

  async #bumpPricingRevision(
    transaction: Transaction<DatabaseSchema>,
    now: Date,
  ): Promise<void> {
    await transaction
      .updateTable("system_write_coordinator")
      .set({ revision: sql`revision + 1`, updated_at: now })
      .where("singleton_id", "=", 1)
      .execute();
  }
}
