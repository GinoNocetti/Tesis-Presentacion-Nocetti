import { randomUUID } from "node:crypto";
import { sql, type Kysely, type Transaction } from "kysely";
import type {
  BulkSupplierDeletePreflight,
  BulkSupplierDeleteResult,
  BulkSupplierIdsRequest,
  CreateSupplierRequest,
  DonationConsent,
  Supplier,
  SupplierDetail,
  SupplierList,
  SupplierMutationList,
  SupplierSummary,
  UpdateSupplierRequest,
} from "@reinventarse/contracts";
import { withCoordinatedTransaction } from "../../../database/connection.js";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";
import { escapeLike, hashRequest, normalizeText } from "../domain/rules.js";

interface PageInput {
  readonly page: number;
  readonly pageSize: number;
  readonly q?: string;
  readonly status?: "active" | "archived" | "all";
  readonly donationConsent?: DonationConsent;
  readonly withoutItems?: boolean;
}

const MAX_BULK_SUPPLIERS = 50;

type BulkDeleteReason =
  BulkSupplierDeletePreflight["results"][number]["reason"];

type SupplierEligibility = BulkSupplierDeletePreflight["results"][number];

function toSupplier(row: {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  donation_consent: "yes" | "no" | "unknown";
  archived_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  version: number;
}): Supplier {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    donationConsent: row.donation_consent,
    archivedAt: row.archived_at
      ? new Date(row.archived_at).toISOString()
      : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    version: row.version,
  };
}

async function replayOrRecord<Result extends object>(
  transaction: Transaction<DatabaseSchema>,
  actorStaffId: string,
  scope: string,
  idempotencyKey: string,
  request: unknown,
  operation: () => Promise<Result>,
  now: Date,
): Promise<Result> {
  const requestHash = hashRequest(request);
  const previous = await transaction
    .selectFrom("f03_request_deduplication")
    .select(["request_hash", "response_body", "expires_at"])
    .where("actor_staff_id", "=", actorStaffId)
    .where("scope", "=", scope)
    .where("idempotency_key", "=", idempotencyKey)
    .forUpdate()
    .executeTakeFirst();
  if (previous && new Date(previous.expires_at).getTime() > now.getTime()) {
    if (previous.request_hash !== requestHash) {
      throw new HttpError(
        409,
        "IDEMPOTENCY_KEY_REUSED",
        "La clave de repetición ya se usó con otros datos.",
      );
    }
    return previous.response_body as Result;
  }
  if (previous) {
    await transaction
      .deleteFrom("f03_request_deduplication")
      .where("actor_staff_id", "=", actorStaffId)
      .where("scope", "=", scope)
      .where("idempotency_key", "=", idempotencyKey)
      .execute();
  }

  const result = await operation();
  await transaction
    .insertInto("f03_request_deduplication")
    .values({
      id: randomUUID(),
      actor_staff_id: actorStaffId,
      scope,
      idempotency_key: idempotencyKey,
      request_hash: requestHash,
      response_body: result as Record<string, unknown>,
      created_at: now,
      expires_at: new Date(now.getTime() + 24 * 60 * 60 * 1_000),
    })
    .execute();
  return result;
}

export class SupplierService {
  constructor(private readonly database: Kysely<DatabaseSchema>) {}

  async summary(): Promise<SupplierSummary> {
    const counts = await this.database
      .selectFrom("suppliers")
      .select(({ fn }) => [
        fn.countAll<string>().as("total"),
        fn
          .countAll<string>()
          .filterWhere("archived_at", "is", null)
          .as("active"),
        fn
          .countAll<string>()
          .filterWhere("archived_at", "is not", null)
          .as("archived"),
        fn
          .countAll<string>()
          .filterWhere("donation_consent", "=", "yes")
          .as("acceptsDonation"),
        fn
          .countAll<string>()
          .filterWhere("donation_consent", "=", "no")
          .as("declinesDonation"),
        fn
          .countAll<string>()
          .filterWhere("donation_consent", "=", "unknown")
          .as("unknownDonationConsent"),
      ])
      .executeTakeFirstOrThrow();

    return {
      total: Number(counts.total),
      active: Number(counts.active),
      archived: Number(counts.archived),
      acceptsDonation: Number(counts.acceptsDonation),
      declinesDonation: Number(counts.declinesDonation),
      unknownDonationConsent: Number(counts.unknownDonationConsent),
    };
  }

  async list(input: PageInput): Promise<SupplierList> {
    const normalizedQuery = input.q ? normalizeText(input.q) : undefined;
    const supplierIdQuery =
      normalizedQuery && /^[0-9a-f-]{8,36}$/i.test(normalizedQuery);
    const q = normalizedQuery ? `%${escapeLike(normalizedQuery)}%` : undefined;
    let query = this.database.selectFrom("suppliers");
    if (input.status === "active") {
      query = query.where("archived_at", "is", null);
    } else if (input.status === "archived") {
      query = query.where("archived_at", "is not", null);
    }
    if (input.donationConsent) {
      query = query.where("donation_consent", "=", input.donationConsent);
    }
    if (input.withoutItems) {
      query = query.where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom("inventory_items")
              .select("id")
              .whereRef("supplier_id", "=", "suppliers.id"),
          ),
        ),
      );
    }
    if (q && normalizedQuery) {
      const idPrefix = supplierIdQuery
        ? escapeLike(normalizedQuery) + "%"
        : null;
      const phoneDigits = /^\+?[\d\s()./-]+$/.test(normalizedQuery)
        ? normalizedQuery.replace(/\D/g, "")
        : "";
      query = query.where((expression) =>
        expression.or([
          expression("name", "ilike", q),
          expression("email", "ilike", q),
          expression("phone", "ilike", q),
          ...(idPrefix
            ? [sql<boolean>`suppliers.id::text ILIKE ${idPrefix}`]
            : []),
          ...(phoneDigits
            ? [
                sql<boolean>`regexp_replace(suppliers.phone, '[^0-9]', '', 'g') LIKE ${`%${phoneDigits}%`}`,
              ]
            : []),
        ]),
      );
    }
    const [rows, count] = await Promise.all([
      query
        .select([
          "id",
          "name",
          "email",
          "phone",
          "donation_consent",
          "archived_at",
          "created_at",
          "updated_at",
          "version",
        ])
        .orderBy("name_normalized", "asc")
        .orderBy("id", "asc")
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize)
        .execute(),
      query
        .select((expression) => expression.fn.countAll<number>().as("count"))
        .executeTakeFirstOrThrow(),
    ]);
    return {
      data: rows.map(toSupplier),
      page: input.page,
      pageSize: input.pageSize,
      total: Number(count.count),
    };
  }

  async get(id: string): Promise<SupplierDetail> {
    const row = await this.database
      .selectFrom("suppliers")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
    if (!row)
      throw new HttpError(
        404,
        "SUPPLIER_NOT_FOUND",
        "No encontramos esa proveedora.",
      );
    const history = await this.database
      .selectFrom("supplier_history")
      .selectAll()
      .where("supplier_id", "=", id)
      .orderBy("created_at", "desc")
      .limit(500)
      .execute();
    return {
      supplier: toSupplier(row),
      history: history.map((event) => ({
        id: event.id,
        action: event.action,
        beforeState: event.before_state,
        afterState: event.after_state,
        actorStaffId: event.actor_staff_id,
        createdAt: new Date(event.created_at).toISOString(),
      })),
    };
  }

  async create(
    input: CreateSupplierRequest,
    actorStaffId: string,
    idempotencyKey: string,
    now = new Date(),
  ): Promise<Supplier> {
    return withCoordinatedTransaction(this.database, async (transaction) =>
      replayOrRecord(
        transaction,
        actorStaffId,
        "supplier.create",
        idempotencyKey,
        input,
        async () => {
          const name = normalizeText(input.name);
          const id = randomUUID();
          const row = await transaction
            .insertInto("suppliers")
            .values({
              id,
              name,
              name_normalized: name.toLowerCase(),
              email: input.email?.trim().toLowerCase() || null,
              phone: input.phone?.trim() || null,
              donation_consent: input.donationConsent ?? "unknown",
              archived_at: null,
              created_at: now,
              updated_at: now,
            })
            .returningAll()
            .executeTakeFirstOrThrow();
          await this.#history(
            transaction,
            id,
            actorStaffId,
            "created",
            null,
            row,
            now,
          );
          return toSupplier(row);
        },
        now,
      ),
    );
  }

  async update(
    id: string,
    input: UpdateSupplierRequest,
    actorStaffId: string,
    now = new Date(),
  ): Promise<Supplier> {
    return withCoordinatedTransaction(this.database, (transaction) =>
      this.updateInTransaction(transaction, id, input, actorStaffId, now),
    );
  }

  async updateInTransaction(
    transaction: Transaction<DatabaseSchema>,
    id: string,
    input: UpdateSupplierRequest,
    actorStaffId: string,
    now: Date,
  ): Promise<Supplier> {
    const before = await transaction
      .selectFrom("suppliers")
      .selectAll()
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();
    if (!before)
      throw new HttpError(
        404,
        "SUPPLIER_NOT_FOUND",
        "No encontramos esa proveedora.",
      );
    if (before.version !== input.expectedVersion) {
      throw new HttpError(
        409,
        "SUPPLIER_VERSION_CONFLICT",
        "La ficha cambió. Actualizá los datos antes de guardar.",
      );
    }
    const name =
      input.name === undefined ? before.name : normalizeText(input.name);
    const row = await transaction
      .updateTable("suppliers")
      .set({
        name,
        name_normalized: name.toLowerCase(),
        ...(input.email !== undefined
          ? { email: input.email?.trim().toLowerCase() || null }
          : {}),
        ...(input.phone !== undefined
          ? { phone: input.phone?.trim() || null }
          : {}),
        ...(input.donationConsent !== undefined
          ? { donation_consent: input.donationConsent }
          : {}),
        version: before.version + 1,
        updated_at: now,
      })
      .where("id", "=", id)
      .returningAll()
      .executeTakeFirstOrThrow();
    await this.#history(
      transaction,
      id,
      actorStaffId,
      "updated",
      before,
      row,
      now,
    );
    return toSupplier(row);
  }

  async setArchived(
    id: string,
    archived: boolean,
    actorStaffId: string,
    now = new Date(),
  ): Promise<Supplier> {
    return withCoordinatedTransaction(this.database, async (transaction) => {
      const before = await transaction
        .selectFrom("suppliers")
        .selectAll()
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (!before)
        throw new HttpError(
          404,
          "SUPPLIER_NOT_FOUND",
          "No encontramos esa proveedora.",
        );
      if (Boolean(before.archived_at) === archived) return toSupplier(before);
      const row = await transaction
        .updateTable("suppliers")
        .set({
          archived_at: archived ? now : null,
          version: before.version + 1,
          updated_at: now,
        })
        .where("id", "=", id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.#history(
        transaction,
        id,
        actorStaffId,
        archived ? "archived" : "restored",
        before,
        row,
        now,
      );
      return toSupplier(row);
    });
  }

  async setArchivedMany(
    input: BulkSupplierIdsRequest,
    archived: boolean,
    actorStaffId: string,
    idempotencyKey: string,
    now = new Date(),
  ): Promise<SupplierMutationList> {
    const supplierIds = this.#validatedBulkIds(input.supplierIds);
    return withCoordinatedTransaction(this.database, async (transaction) =>
      replayOrRecord(
        transaction,
        actorStaffId,
        archived ? "supplier.bulk_archive" : "supplier.bulk_restore",
        idempotencyKey,
        { supplierIds, archived },
        async () => {
          const rows = await transaction
            .selectFrom("suppliers")
            .selectAll()
            .where("id", "in", [...supplierIds].sort())
            .orderBy("id", "asc")
            .forUpdate()
            .execute();
          if (rows.length !== supplierIds.length) {
            throw new HttpError(
              404,
              "SUPPLIER_NOT_FOUND",
              "Una o más fichas ya no están disponibles. Actualizá el listado.",
            );
          }
          const expectedArchived = !archived;
          const invalidState = rows.some(
            (row) => Boolean(row.archived_at) !== expectedArchived,
          );
          if (invalidState) {
            throw new HttpError(
              409,
              "SUPPLIER_BULK_STATUS_CONFLICT",
              "El estado de una o más fichas cambió. Actualizá el listado y revisá la selección.",
            );
          }

          const updated: Supplier[] = [];
          for (const before of rows) {
            const row = await transaction
              .updateTable("suppliers")
              .set({
                archived_at: archived ? now : null,
                version: before.version + 1,
                updated_at: now,
              })
              .where("id", "=", before.id)
              .returningAll()
              .executeTakeFirstOrThrow();
            await this.#history(
              transaction,
              before.id,
              actorStaffId,
              archived ? "archived" : "restored",
              before,
              row,
              now,
            );
            updated.push(toSupplier(row));
          }
          return { data: updated };
        },
        now,
      ),
    );
  }

  async checkBulkDeleteEligibility(
    input: BulkSupplierIdsRequest,
  ): Promise<BulkSupplierDeletePreflight> {
    const supplierIds = this.#validatedBulkIds(input.supplierIds);
    const rows = await this.database
      .selectFrom("suppliers")
      .select(["id", "archived_at"])
      .where("id", "in", [...supplierIds])
      .execute();
    return {
      results: await this.#deleteEligibility(this.database, supplierIds, rows),
    };
  }

  async deleteMistakenIsolatedMany(
    input: BulkSupplierIdsRequest,
    actorStaffId: string,
    idempotencyKey: string,
    now = new Date(),
  ): Promise<BulkSupplierDeleteResult> {
    const supplierIds = this.#validatedBulkIds(input.supplierIds);
    try {
      return await withCoordinatedTransaction(
        this.database,
        async (transaction) =>
          replayOrRecord(
            transaction,
            actorStaffId,
            "supplier.bulk_delete_mistaken_isolated",
            idempotencyKey,
            { supplierIds },
            async () => {
              const rows = await transaction
                .selectFrom("suppliers")
                .select(["id", "archived_at"])
                .where("id", "in", [...supplierIds].sort())
                .orderBy("id", "asc")
                .forUpdate()
                .execute();
              const eligibility = await this.#deleteEligibility(
                transaction,
                supplierIds,
                rows,
              );
              if (eligibility.some((result) => !result.eligible)) {
                throw new HttpError(
                  409,
                  "SUPPLIER_BULK_DELETE_BLOCKED",
                  "No se eliminó ninguna ficha. Una o más ya no cumplen las condiciones; actualizá la lista y revisá la selección.",
                );
              }
              await transaction
                .deleteFrom("suppliers")
                .where("id", "in", [...supplierIds])
                .execute();
              return { ok: true, deletedCount: supplierIds.length };
            },
            now,
          ),
      );
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23503"
      ) {
        throw new HttpError(
          409,
          "SUPPLIER_BULK_DELETE_BLOCKED",
          "No se eliminó ninguna ficha porque una relación requiere conservarse.",
        );
      }
      throw error;
    }
  }

  #validatedBulkIds(supplierIds: readonly string[]): readonly string[] {
    if (
      supplierIds.length < 1 ||
      supplierIds.length > MAX_BULK_SUPPLIERS ||
      new Set(supplierIds).size !== supplierIds.length
    ) {
      throw new HttpError(
        400,
        "SUPPLIER_BULK_SIZE_INVALID",
        `Seleccioná entre 1 y ${MAX_BULK_SUPPLIERS} proveedoras distintas.`,
      );
    }
    return [...supplierIds];
  }

  async #deleteEligibility(
    database: Kysely<DatabaseSchema> | Transaction<DatabaseSchema>,
    supplierIds: readonly string[],
    supplierRows: readonly { id: string; archived_at: Date | string | null }[],
  ): Promise<SupplierEligibility[]> {
    const rowsById = new Map(supplierRows.map((row) => [row.id, row]));
    const history = await database
      .selectFrom("supplier_history")
      .select(["supplier_id", "action"])
      .where("supplier_id", "in", [...supplierIds])
      .execute();
    const actionsBySupplier = new Map<string, string[]>();
    for (const event of history) {
      const actions = actionsBySupplier.get(event.supplier_id) ?? [];
      actions.push(event.action);
      actionsBySupplier.set(event.supplier_id, actions);
    }
    const relatedSupplierIds = await this.#relatedSuppliers(
      database,
      supplierIds,
    );

    return supplierIds.map((supplierId) => {
      const supplier = rowsById.get(supplierId);
      let reason: BulkDeleteReason = null;
      if (!supplier) reason = "not_found";
      else if (supplier.archived_at) reason = "archived";
      else if (relatedSupplierIds.has(supplierId)) reason = "related_records";
      else {
        const actions = actionsBySupplier.get(supplierId) ?? [];
        if (!actions.includes("created")) reason = "missing_creation_history";
        else if (
          actions.some(
            (action) => !["created", "archived", "restored"].includes(action),
          )
        ) {
          reason = "history_not_isolated";
        }
      }
      return { supplierId, eligible: reason === null, reason };
    });
  }

  async deleteMistakenIsolated(
    id: string,
    actorStaffId: string,
    idempotencyKey: string,
    now = new Date(),
  ): Promise<void> {
    try {
      await withCoordinatedTransaction(this.database, async (transaction) => {
        await replayOrRecord(
          transaction,
          actorStaffId,
          "supplier.delete_mistaken_isolated",
          idempotencyKey,
          { id },
          async () => {
            const supplier = await transaction
              .selectFrom("suppliers")
              .select(["id", "archived_at"])
              .where("id", "=", id)
              .forUpdate()
              .executeTakeFirst();
            if (!supplier)
              throw new HttpError(
                404,
                "SUPPLIER_NOT_FOUND",
                "No encontramos esa proveedora.",
              );
            const related = await this.#relatedSuppliers(transaction, [id]);
            const creation = await transaction
              .selectFrom("supplier_history")
              .select("id")
              .where("supplier_id", "=", id)
              .where("action", "=", "created")
              .limit(1)
              .executeTakeFirst();
            const otherHistory = await transaction
              .selectFrom("supplier_history")
              .select("id")
              .where("supplier_id", "=", id)
              .where("action", "not in", ["created", "archived", "restored"])
              .limit(1)
              .executeTakeFirst();
            if (
              supplier.archived_at ||
              related.has(id) ||
              !creation ||
              otherHistory
            ) {
              throw new HttpError(
                409,
                "SUPPLIER_HAS_HISTORY",
                "Solo se puede eliminar una ficha activa sin prendas ni movimientos que deban conservarse.",
              );
            }
            // supplier_history contains administrative events for this record.
            // It is intentionally removed by the FK cascade with an isolated
            // mistaken supplier; restrictive foreign keys for business records
            // remain authoritative and are translated below into a safe 409.
            await transaction
              .deleteFrom("suppliers")
              .where("id", "=", id)
              .execute();
            return { ok: true };
          },
          now,
        );
      });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23503"
      ) {
        throw new HttpError(
          409,
          "SUPPLIER_HAS_RELATIONS",
          "La ficha tiene relaciones que requieren conservarse en el historial.",
        );
      }
      throw error;
    }
  }

  async #relatedSuppliers(
    database: Kysely<DatabaseSchema>,
    ids: readonly string[],
  ) {
    const rows = await database
      .selectFrom("inventory_items")
      .select("supplier_id")
      .where("supplier_id", "in", ids)
      .union(
        database
          .selectFrom("opening_balance_entries")
          .select("supplier_id")
          .where("supplier_id", "in", ids),
      )
      .union(
        database
          .selectFrom("economic_sales")
          .select((eb) =>
            eb.ref("buyer_supplier_id").$notNull().as("supplier_id"),
          )
          .where("buyer_supplier_id", "in", ids),
      )
      .union(
        database
          .selectFrom("supplier_portal_links")
          .select("supplier_id")
          .where("supplier_id", "in", ids),
      )
      .execute();
    return new Set(rows.map(({ supplier_id }) => supplier_id));
  }

  async #history(
    transaction: Transaction<DatabaseSchema>,
    supplierId: string,
    actorStaffId: string,
    action: "created" | "updated" | "archived" | "restored",
    beforeState: unknown,
    afterState: unknown,
    now: Date,
  ): Promise<void> {
    await transaction
      .insertInto("supplier_history")
      .values({
        id: randomUUID(),
        supplier_id: supplierId,
        actor_staff_id: actorStaffId,
        action,
        before_state: beforeState as Record<string, unknown> | null,
        after_state: afterState as Record<string, unknown>,
        created_at: now,
      })
      .execute();
  }
}
