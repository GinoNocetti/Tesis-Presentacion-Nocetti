import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import { sql } from "kysely";
import type {
  InventoryItem,
  RecentInventoryItem,
  Tariff,
} from "@reinventarse/contracts";
import { parseConfig } from "../../config.js";
import { buildApp } from "../../app/build-app.js";
import { createDatabase } from "../../database/connection.js";
import {
  runMigrations,
  verifyDatabaseConnection,
} from "../../database/migrate.js";
import { requireLocalIntegrationDatabaseUrl } from "../../database/integration-url.js";
import { InventoryService } from "./application/inventory-service.js";
import { PricingService } from "./application/pricing-service.js";
import { SupplierService } from "./application/supplier-service.js";
import { AdminSessionService } from "../../modules/security/application/admin-session-service.js";
import type { FirebaseIdentityProvider } from "../../modules/security/application/identity-provider.js";
import { processF03MediaOutbox } from "./application/media-cleanup.js";
import type { PrivateMediaStore } from "./infrastructure/media-store.js";

const databaseUrl = requireLocalIntegrationDatabaseUrl(
  process.env.TEST_DATABASE_URL,
);
const config = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: databaseUrl,
  DATABASE_POOL_MAX: "5",
  DATABASE_SSL_MODE: "disable",
  LOG_LEVEL: "silent",
});
const runtime = createDatabase(config);
const actorId = randomUUID();
const supplierIds: string[] = [];
const itemIds: string[] = [];
const categoryIds: string[] = [];
const subcategoryIds: string[] = [];
const segmentIds: string[] = [];
const campaignIds: string[] = [];
const tariffLabels: string[] = [];
const integrationTariffLabel = `F03-integration-${randomUUID()}`;
const supplierService = new SupplierService(runtime.database);
const inventoryService = new InventoryService(runtime.database, null);
const pricingService = new PricingService(runtime.database);
const testNow = new Date("2026-11-12T15:00:00.000Z");

beforeAll(async () => {
  await verifyDatabaseConnection(runtime.pool);
  await runMigrations(runtime);
  await sql`DROP TABLE IF EXISTS f03_test_supplier_commercial_relations`.execute(
    runtime.database,
  );
  await sql`CREATE TABLE f03_test_supplier_commercial_relations (
    id uuid PRIMARY KEY,
    supplier_id uuid NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT
  )`.execute(runtime.database);
  await runtime.database
    .insertInto("staff_accounts")
    .values({
      id: actorId,
      firebase_uid: `f03-synthetic-${actorId}`,
      email: `f03-${actorId}@synthetic.invalid`,
      email_normalized: `f03-${actorId}@synthetic.invalid`,
      role: "socia",
      is_enabled: true,
      capabilities: [],
    })
    .execute();
  tariffLabels.push(integrationTariffLabel);
  await pricingService.upsertTariff(
    { label: integrationTariffLabel, priceCents: 25_000 },
    testNow,
  );
});

afterAll(async () => {
  await sql`DROP TABLE IF EXISTS f03_test_supplier_commercial_relations`.execute(
    runtime.database,
  );
  await runtime.database
    .deleteFrom("inventory_receipt_commands")
    .where("actor_staff_id", "=", actorId)
    .execute();
  if (campaignIds.length)
    await runtime.database
      .deleteFrom("price_campaigns")
      .where("id", "in", campaignIds)
      .execute();
  if (itemIds.length) {
    const mediaMessages = await runtime.database
      .selectFrom("outbox_messages")
      .select(["id", "payload"])
      .where("message_type", "=", "f03.media.delete_object")
      .execute();
    const itemPrefixes = itemIds.map((id) => `inventory/${id}/`);
    const ownedMediaMessageIds = mediaMessages
      .filter((message) =>
        itemPrefixes.some(
          (prefix) =>
            typeof message.payload.objectKey === "string" &&
            message.payload.objectKey.startsWith(prefix),
        ),
      )
      .map((message) => message.id);
    if (ownedMediaMessageIds.length) {
      await runtime.database
        .deleteFrom("outbox_messages")
        .where("id", "in", ownedMediaMessageIds)
        .execute();
    }
    await runtime.database
      .deleteFrom("inventory_media_upload_intents")
      .where("inventory_item_id", "in", itemIds)
      .execute();
    await runtime.database
      .deleteFrom("inventory_photos")
      .where("inventory_item_id", "in", itemIds)
      .execute();
    await runtime.database
      .deleteFrom("inventory_item_history")
      .where("inventory_item_id", "in", itemIds)
      .execute();
    await runtime.database
      .deleteFrom("inventory_items")
      .where("id", "in", itemIds)
      .execute();
  }
  if (subcategoryIds.length)
    await runtime.database
      .deleteFrom("inventory_subcategories")
      .where("id", "in", subcategoryIds)
      .execute();
  if (categoryIds.length)
    await runtime.database
      .deleteFrom("inventory_categories")
      .where("id", "in", categoryIds)
      .execute();
  if (segmentIds.length)
    await runtime.database
      .deleteFrom("inventory_segments")
      .where("id", "in", segmentIds)
      .execute();
  if (tariffLabels.length)
    await runtime.database
      .deleteFrom("price_tariffs")
      .where("label", "in", tariffLabels)
      .execute();
  if (supplierIds.length) {
    await runtime.database
      .deleteFrom("f03_request_deduplication")
      .where("actor_staff_id", "=", actorId)
      .execute();
    await runtime.database
      .deleteFrom("supplier_history")
      .where("supplier_id", "in", supplierIds)
      .execute();
    await runtime.database
      .deleteFrom("suppliers")
      .where("id", "in", supplierIds)
      .execute();
  }
  await runtime.database
    .deleteFrom("f03_request_deduplication")
    .where("actor_staff_id", "=", actorId)
    .execute();
  await runtime.database
    .deleteFrom("staff_accounts")
    .where("id", "=", actorId)
    .execute();
  await runtime.close();
});

class SyntheticMediaStore implements PrivateMediaStore {
  readonly objects = new Map<string, Buffer>();
  readonly deleted: string[] = [];
  failAfterUpload = false;

  async upload(objectKey: string, bytes: Buffer) {
    if (this.objects.has(objectKey)) throw new Error("object_already_exists");
    this.objects.set(objectKey, Buffer.from(bytes));
    if (this.failAfterUpload) {
      this.failAfterUpload = false;
      throw new Error("synthetic_upload_response_lost");
    }
    return { generation: "1" };
  }

  async delete(objectKey: string): Promise<void> {
    this.objects.delete(objectKey);
    this.deleted.push(objectKey);
  }

  async createReadUrl(objectKey: string): Promise<string> {
    return `https://storage.googleapis.com/synthetic/${encodeURIComponent(objectKey)}?signature=synthetic`;
  }
}

const mediaStore = new SyntheticMediaStore();

describe("F03 PostgreSQL supplier, inventory and price invariants", () => {
  it("counts all supplier states and consent values in the directory summary", async () => {
    const before = await supplierService.summary();
    const supplier = await supplierService.create(
      { name: "F03 resumen sintético", donationConsent: "unknown" },
      actorId,
      randomUUID(),
      testNow,
    );
    supplierIds.push(supplier.id);
    expect(await supplierService.summary()).toEqual({
      ...before,
      total: before.total + 1,
      active: before.active + 1,
      unknownDonationConsent: before.unknownDonationConsent + 1,
    });

    const updated = await supplierService.update(
      supplier.id,
      { expectedVersion: supplier.version, donationConsent: "no" },
      actorId,
      testNow,
    );
    expect(await supplierService.summary()).toEqual({
      ...before,
      total: before.total + 1,
      active: before.active + 1,
      declinesDonation: before.declinesDonation + 1,
    });

    await supplierService.update(
      supplier.id,
      { expectedVersion: updated.version, donationConsent: "yes" },
      actorId,
      testNow,
    );
    await supplierService.setArchived(supplier.id, true, actorId, testNow);
    expect(await supplierService.summary()).toEqual({
      ...before,
      total: before.total + 1,
      archived: before.archived + 1,
      acceptsDonation: before.acceptsDonation + 1,
    });
  });

  it("filters donation consent before counting and paging suppliers, and finds unformatted phone digits", async () => {
    const name = `Filtro sintético ${randomUUID()}`;
    const rows = [];
    for (const donationConsent of ["yes", "no", "unknown", "yes"] as const) {
      const supplier = await supplierService.create(
        { name, donationConsent, phone: "3532 49-9968" },
        actorId,
        randomUUID(),
        testNow,
      );
      rows.push(supplier);
      supplierIds.push(supplier.id);
    }
    const yes = await supplierService.list({
      q: name,
      status: "active",
      donationConsent: "yes",
      page: 2,
      pageSize: 1,
    });
    expect(yes.total).toBe(2);
    expect(yes.data).toHaveLength(1);
    expect(yes.data[0]?.donationConsent).toBe("yes");
    const phone = await supplierService.list({
      q: "3532499968",
      donationConsent: "unknown",
      page: 1,
      pageSize: 50,
    });
    expect(phone.data.map(({ id }) => id)).toContain(rows[2]?.id);
    expect(
      phone.data.every(({ donationConsent }) => donationConsent === "unknown"),
    ).toBe(true);
  });

  it("counts and pages only suppliers without inventory, including historical garments", async () => {
    const name = `Filtro sin prendas ${randomUUID()}`;
    const addSupplier = async () => {
      const supplier = await supplierService.create(
        { name },
        actorId,
        randomUUID(),
        testNow,
      );
      supplierIds.push(supplier.id);
      return supplier;
    };
    const withHistory = await addSupplier();
    const withoutItems = await addSupplier();
    const item = await inventoryService.create(
      { supplierId: withHistory.id, tariffLabel: integrationTariffLabel },
      actorId,
      randomUUID(),
      testNow,
    );
    itemIds.push(item.id);
    await inventoryService.transition(
      item.id,
      "returned",
      "Devolución de prueba",
      actorId,
      randomUUID(),
      testNow,
    );

    const page = await supplierService.list({
      q: name,
      withoutItems: true,
      page: 1,
      pageSize: 1,
    });
    expect(page.total).toBe(1);
    expect(page.data.map(({ id }) => id)).toEqual([withoutItems.id]);
  });

  it("keeps homonyms independent and replays a lost supplier response without duplicating", async () => {
    const body = {
      name: "Proveedoría sintética",
      donationConsent: "unknown" as const,
    };
    const firstKey = `supplier-create-${randomUUID()}`;
    const first = await supplierService.create(
      body,
      actorId,
      firstKey,
      testNow,
    );
    supplierIds.push(first.id);
    const retry = await supplierService.create(
      body,
      actorId,
      firstKey,
      testNow,
    );
    expect(retry.id).toBe(first.id);
    const homonym = await supplierService.create(
      body,
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(homonym.id);
    expect(homonym.id).not.toBe(first.id);

    await expect(
      supplierService.create(
        { ...body, name: "Nombre distinto" },
        actorId,
        firstKey,
        testNow,
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    const list = await supplierService.list({
      page: 1,
      pageSize: 20,
      q: "Proveedoría",
    });
    expect(list.total).toBe(2);
    const bySupplierId = await supplierService.list({
      page: 1,
      pageSize: 20,
      q: first.id,
    });
    expect(bySupplierId.total).toBe(1);
    expect(bySupplierId.data[0]?.id).toBe(first.id);
    const bySupplierIdPrefix = await supplierService.list({
      page: 1,
      pageSize: 20,
      q: first.id.slice(0, 12),
    });
    expect(bySupplierIdPrefix.total).toBe(1);
    expect(bySupplierIdPrefix.data[0]?.id).toBe(first.id);
    expect(
      (
        await supplierService.list({
          page: 2,
          pageSize: 1,
          q: "Proveedoría",
        })
      ).data,
    ).toHaveLength(1);

    const updateRace = await Promise.allSettled([
      supplierService.update(
        first.id,
        {
          name: "Proveedoría sintética variante A",
          expectedVersion: first.version,
        },
        actorId,
        testNow,
      ),
      supplierService.update(
        first.id,
        {
          name: "Proveedoría sintética variante B",
          expectedVersion: first.version,
        },
        actorId,
        testNow,
      ),
    ]);
    expect(
      updateRace.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      updateRace.find((result) => result.status === "rejected"),
    ).toMatchObject({
      status: "rejected",
      reason: { code: "SUPPLIER_VERSION_CONFLICT" },
    });

    await supplierService.setArchived(homonym.id, true, actorId, testNow);
    expect(
      (
        await supplierService.list({
          page: 1,
          pageSize: 20,
          q: "Proveedoría",
          status: "active",
        })
      ).total,
    ).toBe(1);
    await supplierService.setArchived(homonym.id, false, actorId, testNow);

    const isolated = await supplierService.create(
      { name: "Registro aislado erróneo" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(isolated.id);
    const deletionKey = `supplier-delete-${randomUUID()}`;
    await supplierService.deleteMistakenIsolated(
      isolated.id,
      actorId,
      deletionKey,
      testNow,
    );
    await supplierService.deleteMistakenIsolated(
      isolated.id,
      actorId,
      deletionKey,
      testNow,
    );
    supplierIds.splice(supplierIds.indexOf(isolated.id), 1);
    await expect(supplierService.get(isolated.id)).rejects.toMatchObject({
      code: "SUPPLIER_NOT_FOUND",
    });
  });

  it("allows archive and restore events for an isolated mistaken supplier but preserves edited and related records", async () => {
    const unaffected = await supplierService.create(
      { name: "Proveedoría vecina que debe conservarse sintética" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(unaffected.id);
    const restored = await supplierService.create(
      { name: "Alta errónea archivada y restaurada sintética" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(restored.id);
    await supplierService.setArchived(restored.id, true, actorId, testNow);
    await supplierService.setArchived(restored.id, false, actorId, testNow);
    const deletionKey = `supplier-delete-${randomUUID()}`;
    await supplierService.deleteMistakenIsolated(
      restored.id,
      actorId,
      deletionKey,
      testNow,
    );
    await supplierService.deleteMistakenIsolated(
      restored.id,
      actorId,
      deletionKey,
      testNow,
    );
    supplierIds.splice(supplierIds.indexOf(restored.id), 1);
    await expect(supplierService.get(restored.id)).rejects.toMatchObject({
      code: "SUPPLIER_NOT_FOUND",
    });
    expect(await supplierService.get(unaffected.id)).toMatchObject({
      supplier: { id: unaffected.id },
    });
    expect(
      await runtime.database
        .selectFrom("supplier_history")
        .select("id")
        .where("supplier_id", "=", restored.id)
        .execute(),
    ).toHaveLength(0);

    const related = await supplierService.create(
      { name: "Proveedoría relacionada sintética" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(related.id);
    const item = await inventoryService.create(
      { supplierId: related.id, tariffLabel: integrationTariffLabel },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    itemIds.push(item.id);
    const beforeHistory = await runtime.database
      .selectFrom("supplier_history")
      .select((expression) => expression.fn.countAll<number>().as("count"))
      .where("supplier_id", "=", related.id)
      .executeTakeFirstOrThrow();
    const key = `supplier-delete-${randomUUID()}`;

    await expect(
      supplierService.deleteMistakenIsolated(related.id, actorId, key, testNow),
    ).rejects.toMatchObject({ code: "SUPPLIER_HAS_HISTORY", statusCode: 409 });
    await expect(
      supplierService.deleteMistakenIsolated(related.id, actorId, key, testNow),
    ).rejects.toMatchObject({ code: "SUPPLIER_HAS_HISTORY", statusCode: 409 });

    expect(await supplierService.get(related.id)).toMatchObject({
      supplier: { id: related.id },
    });
    expect(
      await runtime.database
        .selectFrom("inventory_items")
        .select("id")
        .where("id", "=", item.id)
        .executeTakeFirst(),
    ).toMatchObject({ id: item.id });
    const afterHistory = await runtime.database
      .selectFrom("supplier_history")
      .select((expression) => expression.fn.countAll<number>().as("count"))
      .where("supplier_id", "=", related.id)
      .executeTakeFirstOrThrow();
    expect(afterHistory.count).toBe(beforeHistory.count);

    const commercial = await supplierService.create(
      { name: "Proveedoría con movimiento sintético" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(commercial.id);
    await sql`INSERT INTO f03_test_supplier_commercial_relations (id, supplier_id)
      VALUES (${randomUUID()}, ${commercial.id})`.execute(runtime.database);
    await expect(
      supplierService.deleteMistakenIsolated(
        commercial.id,
        actorId,
        `supplier-delete-${randomUUID()}`,
        testNow,
      ),
    ).rejects.toMatchObject({
      code: "SUPPLIER_HAS_RELATIONS",
      statusCode: 409,
    });
    await sql`DELETE FROM f03_test_supplier_commercial_relations
      WHERE supplier_id = ${commercial.id}`.execute(runtime.database);

    const changed = await supplierService.create(
      { name: "Alta que ya tiene historial sintético" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(changed.id);
    await supplierService.update(
      changed.id,
      { name: "Ficha modificada sintética", expectedVersion: 1 },
      actorId,
      testNow,
    );
    await expect(
      supplierService.deleteMistakenIsolated(
        changed.id,
        actorId,
        `supplier-delete-${randomUUID()}`,
        testNow,
      ),
    ).rejects.toMatchObject({ code: "SUPPLIER_HAS_HISTORY", statusCode: 409 });
    expect(await supplierService.get(changed.id)).toMatchObject({
      supplier: { id: changed.id, name: "Ficha modificada sintética" },
    });
  });

  it("blocks supplier deletion with inventory in every disposition status", async () => {
    const supplier = await supplierService.create(
      {
        name: "Proveedoría con prendas cerradas sintética",
        donationConsent: "yes",
      },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(supplier.id);
    const returnedItem = await inventoryService.create(
      { supplierId: supplier.id, tariffLabel: integrationTariffLabel },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    itemIds.push(returnedItem.id);
    await inventoryService.transition(
      returnedItem.id,
      "returned",
      "Prueba sintética de devolución",
      actorId,
      `inventory-return-${randomUUID()}`,
      testNow,
    );
    const donatedItem = await inventoryService.create(
      {
        supplierId: supplier.id,
        tariffLabel: integrationTariffLabel,
        receivedOn: "2023-11-01",
      },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    itemIds.push(donatedItem.id);
    await inventoryService.transition(
      donatedItem.id,
      "donated",
      "Prueba sintética de donación",
      actorId,
      `inventory-donate-${randomUUID()}`,
      testNow,
    );
    await expect(
      supplierService.deleteMistakenIsolated(
        supplier.id,
        actorId,
        `supplier-delete-${randomUUID()}`,
        testNow,
      ),
    ).rejects.toMatchObject({ code: "SUPPLIER_HAS_HISTORY", statusCode: 409 });
  });

  it("archives and restores supplier batches atomically with idempotent history", async () => {
    const first = await supplierService.create(
      { name: "Proveedora lote uno sintética" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    const second = await supplierService.create(
      { name: "Proveedora lote dos sintética" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    const alreadyArchived = await supplierService.create(
      { name: "Proveedora ya archivada sintética" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(first.id, second.id, alreadyArchived.id);
    await supplierService.setArchived(
      alreadyArchived.id,
      true,
      actorId,
      testNow,
    );

    await expect(
      supplierService.setArchivedMany(
        { supplierIds: [first.id, alreadyArchived.id] },
        true,
        actorId,
        `supplier-bulk-archive-mixed-${randomUUID()}`,
        testNow,
      ),
    ).rejects.toMatchObject({
      code: "SUPPLIER_BULK_STATUS_CONFLICT",
      statusCode: 409,
    });
    expect(
      (await supplierService.get(first.id)).supplier.archivedAt,
    ).toBeNull();

    const archiveKey = `supplier-bulk-archive-${randomUUID()}`;
    const archived = await supplierService.setArchivedMany(
      { supplierIds: [second.id, first.id] },
      true,
      actorId,
      archiveKey,
      testNow,
    );
    expect(archived.data.map((supplier) => supplier.id)).toEqual(
      [first.id, second.id].sort(),
    );
    const replay = await supplierService.setArchivedMany(
      { supplierIds: [second.id, first.id] },
      true,
      actorId,
      archiveKey,
      testNow,
    );
    expect(replay).toEqual(archived);
    const archivedHistory = await runtime.database
      .selectFrom("supplier_history")
      .select("supplier_id")
      .where("supplier_id", "in", [first.id, second.id])
      .where("action", "=", "archived")
      .execute();
    expect(archivedHistory).toHaveLength(2);

    const restored = await supplierService.setArchivedMany(
      { supplierIds: [first.id, second.id] },
      false,
      actorId,
      `supplier-bulk-restore-${randomUUID()}`,
      testNow,
    );
    expect(restored.data).toHaveLength(2);
    expect(
      restored.data.every((supplier) => supplier.archivedAt === null),
    ).toBe(true);
  });

  it("preflights bulk deletion and rejects the whole set if a supplier is protected", async () => {
    const isolated = await supplierService.create(
      { name: "Proveedora aislada de lote sintética" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    const restored = await supplierService.create(
      { name: "Proveedora restaurada de lote sintética" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    const protectedSupplier = await supplierService.create(
      { name: "Proveedora relacionada de lote sintética" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(isolated.id, restored.id, protectedSupplier.id);
    await supplierService.setArchived(restored.id, true, actorId, testNow);
    await supplierService.setArchived(restored.id, false, actorId, testNow);
    const item = await inventoryService.create(
      { supplierId: protectedSupplier.id, tariffLabel: integrationTariffLabel },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    itemIds.push(item.id);

    const input = {
      supplierIds: [isolated.id, restored.id, protectedSupplier.id],
    };
    const preflight = await supplierService.checkBulkDeleteEligibility(input);
    expect(preflight.results).toEqual([
      { supplierId: isolated.id, eligible: true, reason: null },
      { supplierId: restored.id, eligible: true, reason: null },
      {
        supplierId: protectedSupplier.id,
        eligible: false,
        reason: "related_records",
      },
    ]);

    const beforeHistory = await runtime.database
      .selectFrom("supplier_history")
      .select("supplier_id")
      .where("supplier_id", "in", input.supplierIds)
      .execute();
    await expect(
      supplierService.deleteMistakenIsolatedMany(
        input,
        actorId,
        `supplier-bulk-delete-blocked-${randomUUID()}`,
        testNow,
      ),
    ).rejects.toMatchObject({
      code: "SUPPLIER_BULK_DELETE_BLOCKED",
      statusCode: 409,
    });
    for (const supplierId of input.supplierIds) {
      expect(await supplierService.get(supplierId)).toMatchObject({
        supplier: { id: supplierId },
      });
    }
    const afterHistory = await runtime.database
      .selectFrom("supplier_history")
      .select("supplier_id")
      .where("supplier_id", "in", input.supplierIds)
      .execute();
    expect(afterHistory).toHaveLength(beforeHistory.length);
    expect(
      await runtime.database
        .selectFrom("inventory_items")
        .select("id")
        .where("id", "=", item.id)
        .executeTakeFirst(),
    ).toMatchObject({ id: item.id });

    const eligibleInput = { supplierIds: [isolated.id, restored.id] };
    const deleteKey = `supplier-bulk-delete-${randomUUID()}`;
    const deleted = await supplierService.deleteMistakenIsolatedMany(
      eligibleInput,
      actorId,
      deleteKey,
      testNow,
    );
    expect(deleted).toEqual({ ok: true, deletedCount: 2 });
    expect(
      await supplierService.deleteMistakenIsolatedMany(
        eligibleInput,
        actorId,
        deleteKey,
        testNow,
      ),
    ).toEqual(deleted);
    for (const supplierId of eligibleInput.supplierIds) {
      await expect(supplierService.get(supplierId)).rejects.toMatchObject({
        code: "SUPPLIER_NOT_FOUND",
      });
    }
    expect(await supplierService.get(protectedSupplier.id)).toMatchObject({
      supplier: { id: protectedSupplier.id },
    });
    expect(
      await runtime.database
        .selectFrom("supplier_history")
        .select("id")
        .where("supplier_id", "in", eligibleInput.supplierIds)
        .execute(),
    ).toHaveLength(0);
  });

  it("serializes concurrent bulk archive commands and records one transition", async () => {
    const supplier = await supplierService.create(
      { name: "Proveedora concurrida sintética" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(supplier.id);
    const attempts = await Promise.allSettled([
      supplierService.setArchivedMany(
        { supplierIds: [supplier.id] },
        true,
        actorId,
        `supplier-bulk-archive-race-a-${randomUUID()}`,
        testNow,
      ),
      supplierService.setArchivedMany(
        { supplierIds: [supplier.id] },
        true,
        actorId,
        `supplier-bulk-archive-race-b-${randomUUID()}`,
        testNow,
      ),
    ]);
    expect(
      attempts.filter((attempt) => attempt.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      attempts.filter((attempt) => attempt.status === "rejected"),
    ).toHaveLength(1);
    const history = await runtime.database
      .selectFrom("supplier_history")
      .select("id")
      .where("supplier_id", "=", supplier.id)
      .where("action", "=", "archived")
      .execute();
    expect(history).toHaveLength(1);
  });

  it("routes tariff removals through Socia and protects a whole selection when a tariff is linked or changed", async () => {
    const appOrigin = "http://localhost:5173";
    const csrfSecret = "synthetic-f03-session-secret-with-sufficient-entropy";
    const identity: FirebaseIdentityProvider = {
      verifyGoogleIdToken: async () => {
        throw new Error("Not used by this test.");
      },
      getUserByUid: async () => null,
      findGoogleUserByVerifiedEmail: async () => null,
    };
    const app = await buildApp({
      config: { logLevel: "silent" },
      checkDatabase: async () => {},
      loggerEnabled: false,
      security: {
        database: runtime.database,
        identity,
        appOrigin,
        csrfSecret,
        production: false,
        firebaseWebApiKey: "synthetic-web-key",
        firebaseWebAppId: "1:123456789:web:abcdef0123456789abcdef",
      },
      f03: { database: runtime.database, appOrigin, mediaStore: null },
    });
    const sessions = new AdminSessionService(
      runtime.database,
      identity,
      csrfSecret,
    );
    const employeeId = randomUUID();
    const path = "/api/v1/pricing/tariff-removals";
    const now = new Date();
    const signIn = (id: string, displayName: string) =>
      sessions.create(
        {
          uid: `f03-synthetic-${id}`,
          email: `f03-${id}@synthetic.invalid`,
          displayName,
          authTime: now,
        },
        now,
      );
    const addTariff = async (suffix: string) => {
      const label = `${suffix} ${randomUUID()}`;
      tariffLabels.push(label);
      return pricingService.upsertTariff({ label, priceCents: 150_000 });
    };

    try {
      await runtime.database
        .insertInto("staff_accounts")
        .values({
          id: employeeId,
          firebase_uid: `f03-synthetic-${employeeId}`,
          email: `f03-${employeeId}@synthetic.invalid`,
          email_normalized: `f03-${employeeId}@synthetic.invalid`,
          display_name: "Empleada sintética",
          role: "empleada",
          is_enabled: true,
          capabilities: ["priceList.manage"],
        })
        .execute();
      const socia = await signIn(actorId, "Socia sintética");
      const employee = await signIn(employeeId, "Empleada sintética");
      const headers = (actor: typeof socia, key: string = randomUUID()) => ({
        cookie: `rv_session=${actor.token}`,
        origin: appOrigin,
        "x-csrf-token": actor.session.csrfToken,
        "idempotency-key": key,
      });
      const send = (actor: typeof socia, tariffs: Tariff[], key?: string) =>
        app.inject({
          method: "POST",
          url: path,
          headers: headers(actor, key),
          payload: {
            tariffs: tariffs.map(({ label, version, updatedAt }) => ({
              label,
              version,
              updatedAt,
            })),
          },
        });
      const decide = (
        actor: typeof socia,
        id: string,
        decision: "approved" | "rejected",
      ) =>
        app.inject({
          method: "PATCH",
          url: `${path}/${id}`,
          headers: headers(actor),
          payload: { decision },
        });
      const first = await addTariff("Tarifa libre");
      const second = await addTariff("Tarifa sin uso");
      const key = randomUUID();
      const posted = await send(employee, [first, second], key);
      expect(posted.statusCode).toBe(201);
      const { id } = posted.json<{ id: string }>();
      expect(posted.json()).toMatchObject({
        status: "pending",
        requesterName: "Empleada sintética",
        tariffs: [first, second],
      });
      expect((await send(employee, [first, second], key)).json()).toMatchObject(
        { id },
      );
      expect((await send(employee, [second])).json()).toMatchObject({
        error: { code: "TARIFF_REMOVAL_PENDING" },
      });
      expect((await decide(employee, id, "approved")).statusCode).toBe(403);
      expect(
        (
          await app.inject({
            method: "GET",
            url: path,
            headers: headers(socia),
          })
        ).json(),
      ).toEqual([expect.objectContaining({ id })]);
      expect(await pricingService.listTariffs()).toEqual(
        expect.arrayContaining([first, second]),
      );
      expect((await decide(socia, id, "approved")).json()).toMatchObject({
        status: "approved",
      });
      expect((await decide(socia, id, "approved")).statusCode).toBe(200);
      expect(
        (await pricingService.listTariffs()).filter(({ label }) =>
          [first.label, second.label].includes(label),
        ),
      ).toEqual([]);

      const free = await addTariff("Tarifa libre para revalidación");
      const linked = await addTariff("Tarifa que recibe una prenda");
      const pending = (await send(employee, [free, linked])).json<{
        id: string;
      }>();
      const supplier = await supplierService.create(
        { name: "Proveedora sintética tarifario" },
        actorId,
        randomUUID(),
        now,
      );
      supplierIds.push(supplier.id);
      const item = await inventoryService.create(
        { supplierId: supplier.id, tariffLabel: linked.label.toUpperCase() },
        actorId,
        randomUUID(),
        now,
      );
      itemIds.push(item.id);
      const blocked = await decide(socia, pending.id, "approved");
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json()).toMatchObject({
        error: { code: "TARIFF_IN_USE" },
      });
      expect(await pricingService.listTariffs()).toEqual(
        expect.arrayContaining([free, linked]),
      );
      expect(
        (await decide(socia, pending.id, "rejected")).json(),
      ).toMatchObject({ status: "rejected" });
      expect((await send(socia, [free, linked])).statusCode).toBe(409);

      const old = (await send(employee, [free])).json<{ id: string }>();
      const changed = await pricingService.upsertTariff({
        label: free.label,
        priceCents: 170_000,
        expectedVersion: free.version,
      });
      expect((await decide(socia, old.id, "approved")).json()).toMatchObject({
        error: { code: "TARIFF_VERSION_CONFLICT" },
      });
      expect((await decide(socia, old.id, "rejected")).statusCode).toBe(200);
      expect((await send(socia, [changed])).json()).toMatchObject({
        status: "approved",
      });
      expect(await pricingService.listTariffs()).toContainEqual(linked);
      await expect(
        inventoryService.update(
          item.id,
          { tariffLabel: changed.label, expectedVersion: item.version },
          actorId,
        ),
      ).rejects.toMatchObject({ code: "TARIFF_NOT_FOUND" });
    } finally {
      await app.close();
      await runtime.database
        .deleteFrom("tariff_removal_requests")
        .where("requester_staff_id", "in", [actorId, employeeId])
        .execute();
      await runtime.database
        .deleteFrom("admin_sessions")
        .where("staff_id", "in", [actorId, employeeId])
        .execute();
      await runtime.database
        .deleteFrom("staff_accounts")
        .where("id", "=", employeeId)
        .execute();
    }
  });

  it("deletes an isolated mistaken supplier through HTTP and returns a controlled conflict for a related supplier", async () => {
    const routeMediaStore = new SyntheticMediaStore();
    const identity: FirebaseIdentityProvider = {
      verifyGoogleIdToken: async () => {
        throw new Error("Not used by this integration test.");
      },
      getUserByUid: async () => null,
      findGoogleUserByVerifiedEmail: async () => null,
    };
    const appOrigin = "http://localhost:5173";
    const csrfSecret = "synthetic-f03-session-secret-with-sufficient-entropy";
    const app = await buildApp({
      config: { logLevel: "silent" },
      checkDatabase: async () => {},
      loggerEnabled: false,
      security: {
        database: runtime.database,
        identity,
        appOrigin,
        csrfSecret,
        production: false,
        firebaseWebApiKey: "synthetic-web-key",
        firebaseWebAppId: "1:123456789:web:abcdef0123456789abcdef",
      },
      f03: {
        database: runtime.database,
        appOrigin,
        mediaStore: routeMediaStore,
      },
    });
    const sessionService = new AdminSessionService(
      runtime.database,
      identity,
      csrfSecret,
    );
    const now = new Date();
    const { token, session } = await sessionService.create(
      {
        uid: `f03-synthetic-${actorId}`,
        email: `f03-${actorId}@synthetic.invalid`,
        displayName: "Socia de integración sintética",
        authTime: now,
      },
      now,
    );
    const employeeId = randomUUID();
    await runtime.database
      .insertInto("staff_accounts")
      .values({
        id: employeeId,
        firebase_uid: `f03-synthetic-readonly-${employeeId}`,
        email: `f03-readonly-${employeeId}@synthetic.invalid`,
        email_normalized: `f03-readonly-${employeeId}@synthetic.invalid`,
        role: "empleada",
        is_enabled: true,
        capabilities: ["suppliers.read"],
      })
      .execute();
    const readOnly = await sessionService.create(
      {
        uid: `f03-synthetic-readonly-${employeeId}`,
        email: `f03-readonly-${employeeId}@synthetic.invalid`,
        displayName: "Empleada de integración sintética",
        authTime: now,
      },
      now,
    );
    const requestHeaders = (
      sessionToken: string,
      csrfToken: string,
      key: string,
    ) => ({
      cookie: `rv_session=${sessionToken}`,
      origin: appOrigin,
      "x-csrf-token": csrfToken,
      "Idempotency-Key": key,
    });

    try {
      const isolated = await supplierService.create(
        { name: "Proveedoría HTTP aislada sintética" },
        actorId,
        `supplier-create-${randomUUID()}`,
        now,
      );
      supplierIds.push(isolated.id);
      const malformedEmptyJson = await app.inject({
        method: "DELETE",
        url: `/api/v1/suppliers/${isolated.id}`,
        headers: {
          ...requestHeaders(
            token,
            session.csrfToken,
            `supplier-http-delete-empty-body-${randomUUID()}`,
          ),
          "content-type": "application/json",
        },
      });
      expect(malformedEmptyJson.statusCode).toBe(400);
      expect(malformedEmptyJson.json()).toMatchObject({
        error: { code: "INVALID_REQUEST" },
      });
      expect(await supplierService.get(isolated.id)).toMatchObject({
        supplier: { id: isolated.id },
      });
      const deniedDelete = await app.inject({
        method: "DELETE",
        url: `/api/v1/suppliers/${isolated.id}`,
        headers: requestHeaders(
          readOnly.token,
          readOnly.session.csrfToken,
          `supplier-http-denied-delete-${randomUUID()}`,
        ),
      });
      expect(deniedDelete.statusCode).toBe(403);
      expect(deniedDelete.json()).toMatchObject({
        error: { code: "CAPABILITY_REQUIRED" },
      });
      expect(await supplierService.get(isolated.id)).toMatchObject({
        supplier: { id: isolated.id },
      });
      const bulkArchiveSupplier = await supplierService.create(
        { name: "Proveedora de ruta masiva sintética" },
        actorId,
        `supplier-create-${randomUUID()}`,
        now,
      );
      supplierIds.push(bulkArchiveSupplier.id);
      const bulkArchiveUrl = "/api/v1/suppliers/bulk-archive";
      const deniedBulkArchive = await app.inject({
        method: "POST",
        url: bulkArchiveUrl,
        headers: requestHeaders(
          readOnly.token,
          readOnly.session.csrfToken,
          `supplier-bulk-denied-${randomUUID()}`,
        ),
        payload: { supplierIds: [bulkArchiveSupplier.id] },
      });
      expect(deniedBulkArchive.statusCode).toBe(403);
      expect(deniedBulkArchive.json()).toMatchObject({
        error: { code: "CAPABILITY_REQUIRED" },
      });
      const rejectedOrigin = await app.inject({
        method: "POST",
        url: bulkArchiveUrl,
        headers: {
          ...requestHeaders(
            token,
            session.csrfToken,
            `supplier-bulk-origin-${randomUUID()}`,
          ),
          origin: "http://untrusted.invalid",
        },
        payload: { supplierIds: [bulkArchiveSupplier.id] },
      });
      expect(rejectedOrigin.statusCode).toBe(403);
      expect(rejectedOrigin.json()).toMatchObject({
        error: { code: "CSRF_VALIDATION_FAILED" },
      });
      const bulkArchiveKey = `supplier-bulk-http-${randomUUID()}`;
      const bulkArchivePayload = { supplierIds: [bulkArchiveSupplier.id] };
      const bulkArchived = await app.inject({
        method: "POST",
        url: bulkArchiveUrl,
        headers: requestHeaders(token, session.csrfToken, bulkArchiveKey),
        payload: bulkArchivePayload,
      });
      expect(bulkArchived.statusCode).toBe(200);
      expect(bulkArchived.json()).toMatchObject({
        data: [{ id: bulkArchiveSupplier.id, archivedAt: expect.any(String) }],
      });
      const bulkArchiveReplay = await app.inject({
        method: "POST",
        url: bulkArchiveUrl,
        headers: requestHeaders(token, session.csrfToken, bulkArchiveKey),
        payload: bulkArchivePayload,
      });
      expect(bulkArchiveReplay.statusCode).toBe(200);
      expect(bulkArchiveReplay.json()).toEqual(bulkArchived.json());
      const bulkHistory = await runtime.database
        .selectFrom("supplier_history")
        .select("id")
        .where("supplier_id", "=", bulkArchiveSupplier.id)
        .where("action", "=", "archived")
        .execute();
      expect(bulkHistory).toHaveLength(1);
      const bulkRestored = await app.inject({
        method: "POST",
        url: "/api/v1/suppliers/bulk-restore",
        headers: requestHeaders(
          token,
          session.csrfToken,
          `supplier-bulk-restore-http-${randomUUID()}`,
        ),
        payload: bulkArchivePayload,
      });
      expect(bulkRestored.statusCode).toBe(200);
      expect(bulkRestored.json()).toMatchObject({
        data: [{ id: bulkArchiveSupplier.id, archivedAt: null }],
      });
      const key = `supplier-http-delete-${randomUUID()}`;
      const removed = await app.inject({
        method: "DELETE",
        url: `/api/v1/suppliers/${isolated.id}`,
        headers: requestHeaders(token, session.csrfToken, key),
      });
      expect(removed.statusCode).toBe(200);
      expect(removed.json()).toEqual({ ok: true });
      const repeated = await app.inject({
        method: "DELETE",
        url: `/api/v1/suppliers/${isolated.id}`,
        headers: requestHeaders(token, session.csrfToken, key),
      });
      expect(repeated.statusCode).toBe(200);
      expect(repeated.json()).toEqual({ ok: true });
      await expect(supplierService.get(isolated.id)).rejects.toMatchObject({
        code: "SUPPLIER_NOT_FOUND",
      });

      const restoredHttp = await supplierService.create(
        { name: "Proveedoría HTTP archivada y restaurada sintética" },
        actorId,
        `supplier-create-${randomUUID()}`,
        now,
      );
      supplierIds.push(restoredHttp.id);
      await supplierService.setArchived(restoredHttp.id, true, actorId, now);
      await supplierService.setArchived(restoredHttp.id, false, actorId, now);
      const restoredHttpKey = `supplier-http-delete-${randomUUID()}`;
      const restoredHttpDelete = await app.inject({
        method: "DELETE",
        url: `/api/v1/suppliers/${restoredHttp.id}`,
        headers: requestHeaders(token, session.csrfToken, restoredHttpKey),
      });
      expect(restoredHttpDelete.statusCode).toBe(200);
      expect(restoredHttpDelete.json()).toEqual({ ok: true });
      const restoredHttpReplay = await app.inject({
        method: "DELETE",
        url: `/api/v1/suppliers/${restoredHttp.id}`,
        headers: requestHeaders(token, session.csrfToken, restoredHttpKey),
      });
      expect(restoredHttpReplay.statusCode).toBe(200);
      expect(restoredHttpReplay.json()).toEqual({ ok: true });
      supplierIds.splice(supplierIds.indexOf(restoredHttp.id), 1);
      await expect(supplierService.get(restoredHttp.id)).rejects.toMatchObject({
        code: "SUPPLIER_NOT_FOUND",
      });

      const batchSupplier = await supplierService.create(
        { name: "Proveedora única de lote HTTP sintética" },
        actorId,
        `supplier-create-${randomUUID()}`,
        now,
      );
      supplierIds.push(batchSupplier.id);
      const category = await inventoryService.createClassification("category", "Categoría de recepción HTTP", undefined, now);
      const subcategory = await inventoryService.createClassification("subcategory", "Subcategoría de recepción HTTP", category.id, now);
      const segment = await inventoryService.createClassification("segment", "Segmento de recepción HTTP", undefined, now);
      categoryIds.push(category.id);
      subcategoryIds.push(subcategory.id);
      segmentIds.push(segment.id);
      const classified = {
        categoryId: category.id, subcategoryId: subcategory.id, segmentId: segment.id,
        tariffLabel: integrationTariffLabel,
      };
      const missingClass = await app.inject({
        method: "POST",
        url: "/api/v1/inventory",
        headers: requestHeaders(token, session.csrfToken, randomUUID()),
        payload: { supplierId: batchSupplier.id, tariffLabel: integrationTariffLabel },
      });
      expect(missingClass.json()).toMatchObject({ error: { code: "INTAKE_CLASSIFICATION_REQUIRED" } });
      const incompleteBatch = await app.inject({
        method: "POST",
        url: "/api/v1/inventory/batches",
        headers: requestHeaders(token, session.csrfToken, randomUUID()),
        payload: { supplierId: batchSupplier.id, items: [classified, { ...classified, segmentId: null }] },
      });
      expect(incompleteBatch.json()).toMatchObject({ error: { code: "INTAKE_CLASSIFICATION_REQUIRED" } });
      expect((await inventoryService.list({ page: 1, pageSize: 25, supplierId: batchSupplier.id })).total).toBe(0);
      const oneKey = `inventory-batch-http-${randomUUID()}`;
      const oneResponse = await app.inject({
        method: "POST",
        url: "/api/v1/inventory/batches",
        headers: requestHeaders(token, session.csrfToken, oneKey),
        payload: {
          supplierId: batchSupplier.id,
          items: [
            {
              ...classified,
              color: "Azul noche",
              productName: "Campera HTTP sintética",
            },
          ],
        },
      });
      expect(oneResponse.statusCode).toBe(201);
      const oneItem = oneResponse.json<InventoryItem[]>()[0]!;
      itemIds.push(oneItem.id);
      expect(oneItem.supplierId).toBe(batchSupplier.id);
      expect(oneItem.productName).toBe("Campera HTTP sintética");

      const manyKey = `inventory-batch-http-${randomUUID()}`;
      const manyPayload = {
        supplierId: batchSupplier.id,
        items: [
          {
            ...classified,
            color: "Verde oliva",
            productName: "Vestido sintético",
          },
          { ...classified, size: "XL", brand: "H&M" },
        ],
      };
      const manyResponse = await app.inject({
        method: "POST",
        url: "/api/v1/inventory/batches",
        headers: requestHeaders(token, session.csrfToken, manyKey),
        payload: manyPayload,
      });
      expect(manyResponse.statusCode).toBe(201);
      const manyItems = manyResponse.json<InventoryItem[]>();
      itemIds.push(...manyItems.map((item) => item.id));
      expect(manyItems).toHaveLength(2);
      expect(
        manyItems.every((item) => item.supplierId === batchSupplier.id),
      ).toBe(true);
      expect(new Set(manyItems.map((item) => item.code)).size).toBe(2);

      const editable = manyItems[0]!;
      const edit = (fields: Record<string, unknown>) => app.inject({
        method: "PATCH",
        url: `/api/v1/inventory/${editable.id}`,
        headers: { cookie: `rv_session=${token}`, origin: appOrigin, "x-csrf-token": session.csrfToken },
        payload: { expectedVersion: editable.version, ...fields },
      });
      for (const field of ["categoryId", "subcategoryId", "segmentId"]) {
        const rejected = await edit({ [field]: null });
        expect(rejected.statusCode).toBe(400);
        expect(rejected.json()).toMatchObject({ error: { code: "ITEM_CLASSIFICATION_REQUIRED" } });
      }
      const missingTariff = await edit({ tariffLabel: `No registrada ${randomUUID()}` });
      expect(missingTariff.statusCode).toBe(409);
      expect(missingTariff.json()).toMatchObject({ error: { code: "TARIFF_NOT_FOUND" } });
      const validEdit = await edit({ productName: "Prenda editada de prueba" });
      expect(validEdit.statusCode, validEdit.body).toBe(200);
      expect(validEdit.json()).toMatchObject({ subcategoryId: editable.subcategoryId, productName: "Prenda editada de prueba" });

      const bulkDeletePayload = { supplierIds: [batchSupplier.id] };
      const deniedDeletePreflight = await app.inject({
        method: "POST",
        url: "/api/v1/suppliers/bulk-delete/preflight",
        headers: requestHeaders(
          readOnly.token,
          readOnly.session.csrfToken,
          `supplier-bulk-preflight-denied-${randomUUID()}`,
        ),
        payload: bulkDeletePayload,
      });
      expect(deniedDeletePreflight.statusCode).toBe(403);
      expect(deniedDeletePreflight.json()).toMatchObject({
        error: { code: "CAPABILITY_REQUIRED" },
      });
      const preflight = await app.inject({
        method: "POST",
        url: "/api/v1/suppliers/bulk-delete/preflight",
        headers: requestHeaders(
          token,
          session.csrfToken,
          `supplier-bulk-preflight-${randomUUID()}`,
        ),
        payload: bulkDeletePayload,
      });
      expect(preflight.statusCode).toBe(200);
      expect(preflight.json()).toEqual({
        results: [
          {
            supplierId: batchSupplier.id,
            eligible: false,
            reason: "related_records",
          },
        ],
      });
      const blockedBulkDelete = await app.inject({
        method: "POST",
        url: "/api/v1/suppliers/bulk-delete",
        headers: requestHeaders(
          token,
          session.csrfToken,
          `supplier-bulk-delete-http-${randomUUID()}`,
        ),
        payload: bulkDeletePayload,
      });
      expect(blockedBulkDelete.statusCode).toBe(409);
      expect(blockedBulkDelete.json()).toMatchObject({
        error: { code: "SUPPLIER_BULK_DELETE_BLOCKED" },
      });
      expect(await supplierService.get(batchSupplier.id)).toMatchObject({
        supplier: { id: batchSupplier.id },
      });

      const replay = await app.inject({
        method: "POST",
        url: "/api/v1/inventory/batches",
        headers: requestHeaders(token, session.csrfToken, manyKey),
        payload: manyPayload,
      });
      expect(replay.statusCode).toBe(201);
      expect(replay.json<InventoryItem[]>().map((item) => item.id)).toEqual(
        manyItems.map((item) => item.id),
      );

      const beforeInvalidBatch = await inventoryService.list({
        page: 1,
        pageSize: 25,
        supplierId: batchSupplier.id,
        status: "all",
      });
      const anotherSupplier = await supplierService.create(
        { name: "Otra proveedora para validación HTTP sintética" },
        actorId,
        `supplier-create-${randomUUID()}`,
        now,
      );
      supplierIds.push(anotherSupplier.id);
      const invalidBatch = await app.inject({
        method: "POST",
        url: "/api/v1/inventory/batches",
        headers: requestHeaders(
          token,
          session.csrfToken,
          `inventory-batch-http-${randomUUID()}`,
        ),
        payload: {
          supplierId: batchSupplier.id,
          items: [
            { tariffLabel: integrationTariffLabel },
            {
              supplierId: anotherSupplier.id,
              tariffLabel: integrationTariffLabel,
            },
          ],
        },
      });
      expect(invalidBatch.statusCode).toBe(400);
      expect(invalidBatch.json()).toMatchObject({
        error: { code: "INVALID_REQUEST" },
      });
      expect(
        (
          await inventoryService.list({
            page: 1,
            pageSize: 25,
            supplierId: batchSupplier.id,
            status: "all",
          })
        ).total,
      ).toBe(beforeInvalidBatch.total);

      const photoItem = await inventoryService.create(
        { supplierId: batchSupplier.id, tariffLabel: integrationTariffLabel },
        actorId,
        `inventory-photo-http-${randomUUID()}`,
        now,
      );
      itemIds.push(photoItem.id);
      const photoService = new InventoryService(
        runtime.database,
        routeMediaStore,
      );
      const syntheticPhoto = await sharp({
        create: { width: 8, height: 6, channels: 3, background: "#ccddee" },
      })
        .jpeg()
        .toBuffer();
      const firstPhotoDetail = await photoService.addPhoto(
        photoItem.id,
        syntheticPhoto,
        "image/jpeg",
        actorId,
        now,
      );
      const firstPhotoId = firstPhotoDetail.photos[0]!.id;
      const secondPhotoDetail = await photoService.addPhoto(
        photoItem.id,
        syntheticPhoto,
        "image/jpeg",
        actorId,
        now,
      );
      const secondPhotoId = secondPhotoDetail.photos[1]!.id;
      const removedPhoto = await app.inject({
        method: "PATCH",
        url: `/api/v1/inventory/${photoItem.id}/photos/changes`,
        headers: {
          cookie: `rv_session=${token}`,
          origin: appOrigin,
          "x-csrf-token": session.csrfToken,
        },
        payload: {
          photoIds: [firstPhotoId],
          deletePhotoIds: [secondPhotoId],
        },
      });
      expect(removedPhoto.statusCode).toBe(200);
      expect(
        removedPhoto
          .json<{ photos: { id: string }[] }>()
          .photos.map((photo) => photo.id),
      ).toEqual([firstPhotoId]);
      const remainingPhotos = await runtime.database
        .selectFrom("inventory_photos")
        .select((expression) => expression.fn.countAll<number>().as("count"))
        .where("inventory_item_id", "=", photoItem.id)
        .executeTakeFirstOrThrow();
      expect(Number(remainingPhotos.count)).toBe(1);

      const related = await supplierService.create(
        { name: "Proveedoría HTTP relacionada sintética" },
        actorId,
        `supplier-create-${randomUUID()}`,
        now,
      );
      supplierIds.push(related.id);
      const item = await inventoryService.create(
        { supplierId: related.id, tariffLabel: integrationTariffLabel },
        actorId,
        `inventory-receive-${randomUUID()}`,
        now,
      );
      itemIds.push(item.id);
      const blockedKey = `supplier-http-delete-${randomUUID()}`;
      const blocked = await app.inject({
        method: "DELETE",
        url: `/api/v1/suppliers/${related.id}`,
        headers: requestHeaders(token, session.csrfToken, blockedKey),
      });
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json()).toMatchObject({
        error: { code: "SUPPLIER_HAS_HISTORY" },
      });
      const repeatedBlocked = await app.inject({
        method: "DELETE",
        url: `/api/v1/suppliers/${related.id}`,
        headers: requestHeaders(token, session.csrfToken, blockedKey),
      });
      expect(repeatedBlocked.statusCode).toBe(409);
      expect(await supplierService.get(related.id)).toMatchObject({
        supplier: { id: related.id },
      });
      expect(
        await runtime.database
          .selectFrom("inventory_items")
          .select("id")
          .where("id", "=", item.id)
          .executeTakeFirst(),
      ).toMatchObject({ id: item.id });

      const recent = await app.inject({
        method: "GET",
        url: "/api/v1/inventory/recent",
        headers: { cookie: `rv_session=${token}`, origin: appOrigin },
      });
      expect(recent.statusCode).toBe(200);
      const recentRows = recent.json<RecentInventoryItem[]>();
      expect(
        recentRows.find((row) => row.id === photoItem.id)?.thumbnailUrl,
      ).toBe(removedPhoto.json<{ photos: { url: string }[] }>().photos[0]?.url);
      expect(
        recentRows.find((row) => row.id === item.id)?.thumbnailUrl,
      ).toBeUndefined();

      const denied = await app.inject({
        method: "GET",
        url: "/api/v1/inventory/recent",
        headers: {
          cookie: `rv_session=${readOnly.token}`,
          origin: appOrigin,
          "x-csrf-token": readOnly.session.csrfToken,
        },
      });
      expect(denied.statusCode).toBe(403);
      expect(denied.json()).toMatchObject({
        error: { code: "CAPABILITY_REQUIRED" },
      });
    } finally {
      await app.close();
      await runtime.database
        .deleteFrom("admin_sessions")
        .where("staff_id", "in", [actorId, employeeId])
        .execute();
      await runtime.database
        .deleteFrom("staff_accounts")
        .where("id", "=", employeeId)
        .execute();
    }
  });

  it("normalizes optional product names on individual and batch intake, updates and clears them, and searches by name", async () => {
    const supplier = await supplierService.create(
      { name: "Nombres de prendas sintética" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(supplier.id);
    const individual = await inventoryService.create(
      {
        supplierId: supplier.id,
        tariffLabel: integrationTariffLabel,
        productName: "  Campera   azul  ",
      },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    itemIds.push(individual.id);
    expect(individual.productName).toBe("Campera azul");
    expect(
      (
        await inventoryService.list({
          page: 1,
          pageSize: 20,
          q: "Campera azul",
          status: "all",
        })
      ).data.map((item) => item.id),
    ).toContain(individual.id);
    const createdHistory = await runtime.database
      .selectFrom("inventory_item_history")
      .select("after_state")
      .where("inventory_item_id", "=", individual.id)
      .where("action", "=", "received")
      .executeTakeFirstOrThrow();
    expect(createdHistory.after_state).toMatchObject({
      productName: "Campera azul",
    });

    const renamed = await inventoryService.update(
      individual.id,
      { expectedVersion: individual.version, productName: "Campera verde" },
      actorId,
      testNow,
    );
    expect(renamed.productName).toBe("Campera verde");
    const cleared = await inventoryService.update(
      individual.id,
      { expectedVersion: renamed.version, productName: null },
      actorId,
      testNow,
    );
    expect(cleared.productName).toBeNull();
    expect(
      (
        await inventoryService.list({
          page: 1,
          pageSize: 20,
          q: "Campera verde",
          status: "all",
        })
      ).data.map((item) => item.id),
    ).not.toContain(individual.id);

    const batch = await inventoryService.createBatch(
      {
        supplierId: supplier.id,
        items: [
          {
            tariffLabel: integrationTariffLabel,
            productName: "Vestido floral",
          },
          { tariffLabel: integrationTariffLabel, productName: "   " },
        ],
      },
      actorId,
      `inventory-batch-${randomUUID()}`,
      testNow,
    );
    itemIds.push(...batch.map((item) => item.id));
    expect(batch.map((item) => item.productName)).toEqual([
      "Vestido floral",
      null,
    ]);
    expect(
      (await inventoryService.get(batch[0]!.id, testNow)).item.productName,
    ).toBe("Vestido floral");
  });

  it("includes every disposition for a supplier when inventory status is all", async () => {
    const supplier = await supplierService.create(
      { name: "Filtro integral de prendas sintéticas", donationConsent: "yes" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(supplier.id);
    const available = await inventoryService.create(
      { supplierId: supplier.id, tariffLabel: integrationTariffLabel },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    const returned = await inventoryService.create(
      { supplierId: supplier.id, tariffLabel: integrationTariffLabel },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    const donated = await inventoryService.create(
      {
        supplierId: supplier.id,
        tariffLabel: integrationTariffLabel,
        receivedOn: "2023-11-01",
      },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    itemIds.push(available.id, returned.id, donated.id);
    await inventoryService.transition(
      returned.id,
      "returned",
      "Devolución sintética para filtro",
      actorId,
      `inventory-return-${randomUUID()}`,
      testNow,
    );
    await inventoryService.transition(
      donated.id,
      "donated",
      "Donación sintética para filtro",
      actorId,
      `inventory-donate-${randomUUID()}`,
      testNow,
    );

    const all = await inventoryService.list({
      page: 1,
      pageSize: 20,
      supplierId: supplier.id,
      status: "all",
    });
    expect(all.total).toBe(3);
    expect(all.data.map((item) => item.status).sort()).toEqual([
      "available",
      "donated",
      "returned",
    ]);

    const activeOnly = await inventoryService.list({
      page: 1,
      pageSize: 20,
      supplierId: supplier.id,
      status: "available",
    });
    expect(activeOnly.total).toBe(1);
    expect(activeOnly.data.map((item) => item.id)).toEqual([available.id]);
  });

  it("receives a batch atomically, replays it once, and serves recent filtered pages", async () => {
    const supplier = await supplierService.create(
      { name: "Recepción por lote sintética" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(supplier.id);
    const category = await inventoryService.createClassification(
      "category",
      `Lote sintético ${randomUUID()}`,
      undefined,
      testNow,
    );
    categoryIds.push(category.id);
    const subcategory = await inventoryService.createClassification(
      "subcategory",
      `Subcategoría sintética ${randomUUID()}`,
      category.id,
      testNow,
    );
    subcategoryIds.push(subcategory.id);
    const batchNow = new Date(testNow.getTime() + 60 * 60 * 1_000);
    const validItem = {
      categoryId: category.id,
      subcategoryId: subcategory.id,
      tariffLabel: integrationTariffLabel,
      color: "Azul sintético",
    };
    const single = await inventoryService.createBatch(
      { supplierId: supplier.id, items: [validItem] },
      actorId,
      `inventory-batch-single-${randomUUID()}`,
      batchNow,
    );
    itemIds.push(...single.map((item) => item.id));
    expect(single).toHaveLength(1);
    expect(single[0]?.supplierId).toBe(supplier.id);

    const invalidBatch = {
      supplierId: supplier.id,
      items: [
        validItem,
        { ...validItem, tariffLabel: "Tarifa sintética inexistente" },
      ],
    };
    await expect(
      inventoryService.createBatch(
        invalidBatch,
        actorId,
        `inventory-batch-${randomUUID()}`,
        batchNow,
      ),
    ).rejects.toMatchObject({ code: "TARIFF_NOT_FOUND", statusCode: 409 });
    expect(
      (
        await inventoryService.list({
          page: 1,
          pageSize: 25,
          supplierId: supplier.id,
          status: "all",
        })
      ).total,
    ).toBe(1);

    const batch = {
      supplierId: supplier.id,
      items: Array.from({ length: 12 }, (_, index) => ({
        ...validItem,
        size: `Talle sintético ${index + 1}`,
        color: index % 2 ? "Azul noche" : "Verde oliva",
        brand: index % 2 ? "H&M" : "eBay",
      })),
    };
    const key = `inventory-batch-${randomUUID()}`;
    const created = await inventoryService.createBatch(
      batch,
      actorId,
      key,
      batchNow,
    );
    itemIds.push(...created.map((item) => item.id));
    expect(created).toHaveLength(12);
    expect(new Set(created.map((item) => item.code)).size).toBe(12);

    const replayed = await inventoryService.createBatch(
      batch,
      actorId,
      key,
      new Date(batchNow.getTime() + 5_000),
    );
    expect(replayed.map((item) => item.id)).toEqual(
      created.map((item) => item.id),
    );
    await expect(
      inventoryService.createBatch(
        { supplierId: supplier.id, items: [validItem] },
        actorId,
        key,
        batchNow,
      ),
    ).rejects.toMatchObject({
      code: "IDEMPOTENCY_KEY_REUSED",
      statusCode: 409,
    });

    const exact = created[3]!;
    const filtered = await inventoryService.list({
      page: 1,
      pageSize: 10,
      q: exact.code,
      status: "all",
      supplierId: supplier.id,
      categoryId: category.id,
      subcategoryId: subcategory.id,
    });
    expect(filtered.total).toBe(1);
    expect(filtered.data[0]?.id).toBe(exact.id);
    const bySupplierId = await inventoryService.list({
      page: 1,
      pageSize: 25,
      q: supplier.id,
      status: "all",
    });
    expect(bySupplierId.total).toBe(13);
    expect(
      bySupplierId.data.every((item) => item.supplierId === supplier.id),
    ).toBe(true);

    const recent = await inventoryService.recent(10);
    expect(recent).toHaveLength(10);
    const expectedRecentRows = await runtime.database
      .selectFrom("inventory_items")
      .select("id")
      .orderBy("created_at", "desc")
      .orderBy("id", "desc")
      .limit(10)
      .execute();
    expect(recent.map((item) => item.id)).toEqual(
      expectedRecentRows.map((item) => item.id),
    );
    expect((await inventoryService.recent(10)).map((item) => item.id)).toEqual(
      recent.map((item) => item.id),
    );
  });

  it("deletes only complete selections of unlinked classifications", async () => {
    const linked = await inventoryService.createClassification(
      "category",
      "Categoría con subcategoría de prueba",
      undefined,
      testNow,
    );
    categoryIds.push(linked.id);
    const child = await inventoryService.createClassification(
      "subcategory",
      "Subcategoría de prueba",
      linked.id,
      testNow,
    );
    subcategoryIds.push(child.id);
    const isolated = await Promise.all(
      ["Categoría aislada A", "Categoría aislada B"].map((name) =>
        inventoryService.createClassification(
          "category",
          name,
          undefined,
          testNow,
        ),
      ),
    );
    const ids = isolated.map(({ id }) => id);
    categoryIds.push(...ids);
    await expect(
      inventoryService.deleteClassifications("category", [...ids, linked.id]),
    ).rejects.toMatchObject({ code: "CLASSIFICATION_IN_USE", statusCode: 409 });
    await expect(
      inventoryService.deleteClassifications("category", [
        ...ids,
        randomUUID(),
      ]),
    ).rejects.toMatchObject({
      code: "CLASSIFICATION_SELECTION_CHANGED",
      statusCode: 409,
    });
    await expect(
      inventoryService.deleteClassifications("category", ids),
    ).resolves.toEqual({ deletedCount: 2 });
    expect(await inventoryService.listClassifications("category")).toEqual(
      expect.arrayContaining([linked]),
    );
  });

  it("assigns distinct non-reused codes and preserves unknown attributes and stable classification IDs", async () => {
    const supplier = await supplierService.create(
      { name: "Recepción sintética", donationConsent: "yes" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(supplier.id);
    const category = await inventoryService.createClassification(
      "category",
      "Abrigos sintéticos",
      undefined,
      testNow,
    );
    const subcategory = await inventoryService.createClassification(
      "subcategory",
      "Camperas sintéticas",
      category.id,
      testNow,
    );
    const segment = await inventoryService.createClassification(
      "segment",
      "Adulto sintético",
      undefined,
      testNow,
    );
    categoryIds.push(category.id);
    subcategoryIds.push(subcategory.id);
    segmentIds.push(segment.id);
    const key = `inventory-receive-${randomUUID()}`;
    const input = {
      supplierId: supplier.id,
      categoryId: category.id,
      subcategoryId: subcategory.id,
      segmentId: segment.id,
      tariffLabel: integrationTariffLabel,
    };
    const items = await Promise.all([
      inventoryService.create(input, actorId, key, testNow),
      inventoryService.create(
        input,
        actorId,
        `inventory-receive-${randomUUID()}`,
        testNow,
      ),
      inventoryService.create(
        input,
        actorId,
        `inventory-receive-${randomUUID()}`,
        testNow,
      ),
    ]);
    itemIds.push(...items.map((item) => item.id));
    const replayedItem = await inventoryService.create(
      input,
      actorId,
      key,
      testNow,
    );
    expect(replayedItem.id).toBe(items[0]?.id);
    expect(new Set(items.map((item) => item.code)).size).toBe(3);
    const largestCode = items
      .map((item) => BigInt(item.code))
      .reduce((largest, code) => (code > largest ? code : largest));
    const next = await inventoryService.create(
      input,
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    itemIds.push(next.id);
    expect(BigInt(next.code)).toBeGreaterThan(largestCode);
    const supplierInventory = await inventoryService.list({
      page: 1,
      pageSize: 100,
      supplierId: supplier.id,
      status: "all",
    });
    expect(supplierInventory.total).toBe(4);
    expect(items[0]).toMatchObject({
      supplierId: supplier.id,
      receivedOn: "2026-11-12",
      color: null,
      size: null,
      brand: null,
      categoryId: category.id,
      subcategoryId: subcategory.id,
      segmentId: segment.id,
    });
    await expect(
      supplierService.deleteMistakenIsolated(
        supplier.id,
        actorId,
        `supplier-delete-${randomUUID()}`,
        testNow,
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "SUPPLIER_HAS_HISTORY",
    });
    const renamed = await inventoryService.renameClassification(
      "category",
      category.id,
      "Abrigos renombrados sintéticos",
      category.name,
      testNow,
    );
    expect(renamed.id).toBe(category.id);
    await expect(
      inventoryService.renameClassification(
        "category",
        category.id,
        "Nombre obsoleto sintético",
        category.name,
        testNow,
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "CLASSIFICATION_CHANGED",
    });
    expect(
      (await inventoryService.get(items[0]!.id, testNow)).item.categoryId,
    ).toBe(category.id);
    const filtered = await inventoryService.list({
      page: 1,
      pageSize: 1,
      q: items[2]!.code,
    });
    expect(filtered.total).toBe(1);
    expect(filtered.data[0]?.id).toBe(items[2]!.id);

    const bulk = await Promise.all(
      Array.from({ length: 26 }, () =>
        inventoryService.create(
          input,
          actorId,
          `inventory-receive-${randomUUID()}`,
          testNow,
        ),
      ),
    );
    itemIds.push(...bulk.map((item) => item.id));
    const secondPage = await inventoryService.list({
      page: 2,
      pageSize: 25,
      q: "Recepción sintética",
    });
    expect(secondPage.total).toBe(30);
    expect(secondPage.data).toHaveLength(5);
    const foundPastFirstPage = await inventoryService.list({
      page: 1,
      pageSize: 25,
      q: bulk[25]!.code,
    });
    expect(foundPastFirstPage.total).toBe(1);
    expect(foundPastFirstPage.data[0]?.id).toBe(bulk[25]?.id);
  });

  it("defaults a missing receipt date to the server business date and preserves explicit unknown", async () => {
    const supplier = await supplierService.create(
      { name: "Fecha de ingreso sintética" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(supplier.id);
    const beforeLocalMidnight = new Date("2026-11-12T02:00:00.000Z");
    const defaulted = await inventoryService.create(
      { supplierId: supplier.id, tariffLabel: integrationTariffLabel },
      actorId,
      `inventory-receive-${randomUUID()}`,
      beforeLocalMidnight,
    );
    const unknown = await inventoryService.create(
      {
        supplierId: supplier.id,
        tariffLabel: integrationTariffLabel,
        receivedOn: null,
      },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    itemIds.push(defaulted.id, unknown.id);
    expect(defaulted.receivedOn).toBe("2026-11-11");
    expect(unknown.receivedOn).toBeNull();
    await expect(
      inventoryService.create(
        { supplierId: supplier.id, tariffLabel: `No existe ${randomUUID()}` },
        actorId,
        `inventory-receive-${randomUUID()}`,
        testNow,
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: "TARIFF_NOT_FOUND" });
  });

  it("allows early return, blocks unknown/exact-date donation and serializes competing exits", async () => {
    const before = await inventoryService.summary(testNow);
    const yes = await supplierService.create(
      { name: "Consentimiento sí sintético", donationConsent: "yes" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    const unknown = await supplierService.create(
      { name: "Consentimiento desconocido sintético" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(yes.id, unknown.id);
    const oldItem = await inventoryService.create(
      {
        supplierId: yes.id,
        tariffLabel: integrationTariffLabel,
        receivedOn: "2024-11-11",
      },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    const exactItem = await inventoryService.create(
      {
        supplierId: yes.id,
        tariffLabel: integrationTariffLabel,
        receivedOn: "2024-11-12",
      },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    const unknownItem = await inventoryService.create(
      {
        supplierId: unknown.id,
        tariffLabel: integrationTariffLabel,
        receivedOn: "2020-01-01",
      },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    itemIds.push(oldItem.id, exactItem.id, unknownItem.id);
    await runtime.database
      .updateTable("inventory_items")
      .set({ tariff_label: "Tarifa sintética inexistente" })
      .where("id", "=", unknownItem.id)
      .execute();
    expect(await inventoryService.summary(testNow)).toEqual({
      ...before,
      total: before.total + 3,
      available: before.available + 3,
      withoutTariff: before.withoutTariff + 1,
      eligibleForDonation: before.eligibleForDonation + 1,
    });
    const eligible = await inventoryService.list(
      {
        page: 1,
        pageSize: 10,
        donationEligible: true,
        codes: [oldItem.code, exactItem.code, unknownItem.code],
      },
      testNow,
    );
    expect(eligible.total).toBe(1);
    expect(eligible.data.map(({ id }) => id)).toEqual([oldItem.id]);
    await expect(
      inventoryService.transition(
        exactItem.id,
        "donated",
        "motivo sintético",
        actorId,
        `inventory-donate-${randomUUID()}`,
        testNow,
      ),
    ).rejects.toMatchObject({ code: "DONATION_AGE_REQUIREMENT_NOT_MET" });
    await expect(
      inventoryService.transition(
        unknownItem.id,
        "donated",
        "motivo sintético",
        actorId,
        `inventory-donate-${randomUUID()}`,
        testNow,
      ),
    ).rejects.toMatchObject({ code: "DONATION_CONSENT_REQUIRED" });
    const earlyReturn = await inventoryService.transition(
      exactItem.id,
      "returned",
      "devolución temprana sintética",
      actorId,
      `inventory-return-${randomUUID()}`,
      testNow,
    );
    expect(earlyReturn.status).toBe("returned");
    const competing = await Promise.allSettled([
      inventoryService.transition(
        oldItem.id,
        "returned",
        "devolución sintética",
        actorId,
        `inventory-return-${randomUUID()}`,
        testNow,
      ),
      inventoryService.transition(
        oldItem.id,
        "donated",
        "donación sintética",
        actorId,
        `inventory-donate-${randomUUID()}`,
        testNow,
      ),
    ]);
    expect(
      competing.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    const oldItemStatus = (await inventoryService.get(oldItem.id)).item.status;
    expect(await inventoryService.summary(testNow)).toEqual({
      ...before,
      total: before.total + 3,
      available: before.available + 1,
      returned: before.returned + (oldItemStatus === "returned" ? 2 : 1),
      donated: before.donated + (oldItemStatus === "donated" ? 1 : 0),
      withoutTariff: before.withoutTariff + 1,
    });
    const history = await runtime.database
      .selectFrom("inventory_item_history")
      .select("action")
      .where("inventory_item_id", "=", oldItem.id)
      .execute();
    expect(
      history.filter(
        (event) => event.action === "returned" || event.action === "donated",
      ),
    ).toHaveLength(1);
  });

  it("quotes the greatest current promotion once and returns a fresh quote after a tariff revision", async () => {
    const campaignCounts = await pricingService.summarizeCampaigns(testNow);
    const supplier = await supplierService.create(
      { name: "Precios sintéticos", donationConsent: "no" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(supplier.id);
    const category = await inventoryService.createClassification(
      "category",
      "Precio categoría sintética",
      undefined,
      testNow,
    );
    categoryIds.push(category.id);
    const tariffLabel = `Tarifa-${randomUUID()}`;
    tariffLabels.push(tariffLabel);
    const tariff = await pricingService.upsertTariff(
      { label: tariffLabel, priceCents: 15_000 },
      testNow,
    );
    const item = await inventoryService.create(
      { supplierId: supplier.id, categoryId: category.id, tariffLabel },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    itemIds.push(item.id);
    const general = await pricingService.createCampaign(
      {
        name: "Promoción general sintética",
        scope: "all",
        percentBasisPoints: 1_000,
        startsOn: "2026-11-01",
        endsOn: "2026-12-01",
      },
      testNow,
    );
    const scoped = await pricingService.createCampaign(
      {
        name: "Promoción categoría sintética",
        scope: "category",
        categoryId: category.id,
        percentBasisPoints: 2_000,
        startsOn: "2026-11-01",
        endsOn: "2026-12-01",
      },
      testNow,
    );
    const expired = await pricingService.createCampaign(
      {
        name: "Promoción vencida sintética",
        scope: "all",
        percentBasisPoints: 9_000,
        startsOn: "2026-10-01",
        endsOn: "2026-11-12",
      },
      testNow,
    );
    const future = await pricingService.createCampaign(
      {
        name: "Promoción futura sintética",
        scope: "all",
        percentBasisPoints: 9_900,
        startsOn: "2026-11-13",
        endsOn: "2026-12-01",
      },
      testNow,
    );
    const inactive = await pricingService.createCampaign(
      {
        name: "Promoción desactivada sintética",
        scope: "all",
        percentBasisPoints: 9_500,
        startsOn: "2026-11-01",
        endsOn: "2026-12-01",
        isActive: false,
      },
      testNow,
    );
    campaignIds.push(general.id, scoped.id, expired.id, future.id, inactive.id);
    expect(await pricingService.summarizeCampaigns(testNow)).toEqual({
      total: campaignCounts.total + 5,
      active: campaignCounts.active + 2,
      future: campaignCounts.future + 1,
      past: campaignCounts.past + 1,
      inactive: campaignCounts.inactive + 1,
    });
    const quote = await pricingService.quote(item.id, undefined, testNow);
    expect(quote).toMatchObject({
      basePriceCents: 15_000,
      discountBasisPoints: 2_000,
      discountCents: 3_000,
      finalPriceCents: 12_000,
      appliedCampaignId: scoped.id,
      appliedCampaignName: "Promoción categoría sintética",
      revisionChanged: false,
    });
    const oldRevision = quote.pricingRevision;
    await pricingService.upsertTariff(
      {
        label: tariffLabel,
        priceCents: 20_000,
        expectedVersion: tariff.version,
      },
      testNow,
    );
    const refreshed = await pricingService.quote(item.id, oldRevision, testNow);
    expect(refreshed).toMatchObject({
      basePriceCents: 20_000,
      discountBasisPoints: 2_000,
      discountCents: 4_000,
      finalPriceCents: 16_000,
      appliedCampaignName: "Promoción categoría sintética",
      revisionChanged: true,
    });

    const otherCategory = await inventoryService.createClassification(
      "category",
      "Otra categoría sintética",
      undefined,
      testNow,
    );
    categoryIds.push(otherCategory.id);
    const otherItem = await inventoryService.create(
      {
        supplierId: supplier.id,
        categoryId: otherCategory.id,
        tariffLabel,
      },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    itemIds.push(otherItem.id);
    const moved = await pricingService.updateCampaign(
      scoped.id,
      {
        name: "Promoción categoría sintética",
        scope: "category",
        categoryId: otherCategory.id,
        percentBasisPoints: 2_000,
        startsOn: "2026-11-01",
        endsOn: "2026-12-01",
        expectedVersion: scoped.version,
      },
      testNow,
    );
    expect(
      await pricingService.quote(item.id, refreshed.pricingRevision, testNow),
    ).toMatchObject({
      finalPriceCents: 18_000,
      discountBasisPoints: 1_000,
      appliedCampaignName: "Promoción general sintética",
    });
    expect(
      await pricingService.quote(otherItem.id, undefined, testNow),
    ).toMatchObject({
      finalPriceCents: 16_000,
      discountBasisPoints: 2_000,
      appliedCampaignId: scoped.id,
      appliedCampaignName: "Promoción categoría sintética",
    });
    await expect(
      pricingService.updateCampaign(
        scoped.id,
        {
          name: "Promoción categoría sintética",
          scope: "category",
          categoryId: otherCategory.id,
          percentBasisPoints: 2_000,
          startsOn: "2026-11-01",
          endsOn: "2026-12-01",
          expectedVersion: scoped.version,
        },
        testNow,
      ),
    ).rejects.toMatchObject({ code: "CAMPAIGN_VERSION_CONFLICT" });
    await pricingService.updateCampaign(
      scoped.id,
      {
        name: "Promoción categoría sintética",
        scope: "category",
        categoryId: otherCategory.id,
        percentBasisPoints: 2_000,
        startsOn: "2026-11-01",
        endsOn: "2026-12-01",
        expectedVersion: moved.version,
        isActive: false,
      },
      testNow,
    );
    expect(
      await pricingService.quote(otherItem.id, undefined, testNow),
    ).toMatchObject({
      finalPriceCents: 18_000,
      discountBasisPoints: 1_000,
      appliedCampaignName: "Promoción general sintética",
    });

    const exceptionTariffLabel = `Tarifa-revisión-${randomUUID()}`;
    tariffLabels.push(exceptionTariffLabel);
    await pricingService.upsertTariff(
      { label: exceptionTariffLabel, priceCents: 1_000_000 },
      testNow,
    );
    const exceptionItem = await inventoryService.create(
      { supplierId: supplier.id, tariffLabel: exceptionTariffLabel },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    itemIds.push(exceptionItem.id);
    const ordinaryQuote = await pricingService.quote(
      exceptionItem.id,
      undefined,
      testNow,
    );
    expect(ordinaryQuote.finalPriceCents).toBe(900_000);
    const exceptionKey = `price-exception-${randomUUID()}`;
    const requestBlockedException = () =>
      inventoryService.recordIndividualPriceException(
        exceptionItem.id,
        850_000,
        "Motivo sintético sin política aprobada",
        actorId,
        exceptionKey,
        testNow,
      );
    await expect(requestBlockedException()).rejects.toMatchObject({
      code: "INDIVIDUAL_PRICE_EXCEPTION_BLOCKED",
      message: expect.stringContaining("Referencia para revisión:"),
    });
    const blockedEvents = await runtime.database
      .selectFrom("inventory_item_history")
      .selectAll()
      .where("inventory_item_id", "=", exceptionItem.id)
      .where("action", "=", "price_override_blocked")
      .execute();
    expect(blockedEvents).toHaveLength(1);
    expect(blockedEvents[0]).toMatchObject({
      reason: "Motivo sintético sin política aprobada",
      after_state: {
        reviewReferenceId: blockedEvents[0]?.id,
        attemptedPriceCents: 850_000,
        tariffLabel: exceptionTariffLabel,
      },
    });
    await expect(requestBlockedException()).rejects.toMatchObject({
      code: "INDIVIDUAL_PRICE_EXCEPTION_BLOCKED",
      message: expect.stringContaining(blockedEvents[0]!.id),
    });
    const blockedEventCount = await runtime.database
      .selectFrom("inventory_item_history")
      .select((expression) => expression.fn.countAll<number>().as("count"))
      .where("inventory_item_id", "=", exceptionItem.id)
      .where("action", "=", "price_override_blocked")
      .executeTakeFirstOrThrow();
    expect(Number(blockedEventCount.count)).toBe(1);
    expect(
      await pricingService.quote(
        exceptionItem.id,
        ordinaryQuote.pricingRevision,
        testNow,
      ),
    ).toMatchObject({
      basePriceCents: 1_000_000,
      discountBasisPoints: 1_000,
      finalPriceCents: 900_000,
      revisionChanged: false,
    });
  });

  it("recodes images without EXIF, retains the old photo until association, and cleans objects through the outbox", async () => {
    const supplier = await supplierService.create(
      { name: "Fotos sintéticas" },
      actorId,
      `supplier-create-${randomUUID()}`,
      testNow,
    );
    supplierIds.push(supplier.id);
    const item = await inventoryService.create(
      { supplierId: supplier.id, tariffLabel: integrationTariffLabel },
      actorId,
      `inventory-receive-${randomUUID()}`,
      testNow,
    );
    itemIds.push(item.id);
    const photoService = new InventoryService(runtime.database, mediaStore);
    const source = await sharp({
      create: { width: 8, height: 6, channels: 3, background: "#ccddee" },
    })
      .withExif({ IFD0: { Artist: "synthetic-only" } })
      .jpeg()
      .toBuffer();
    await expect(
      photoService.addPhoto(
        item.id,
        Buffer.from("not an image"),
        "image/jpeg",
        actorId,
        testNow,
      ),
    ).rejects.toMatchObject({ code: "PHOTO_INVALID" });
    await expect(
      photoService.addPhoto(
        item.id,
        Buffer.alloc(10 * 1_024 * 1_024 + 1),
        "image/jpeg",
        actorId,
        testNow,
      ),
    ).rejects.toMatchObject({ code: "PHOTO_SIZE_INVALID" });

    const first = await photoService.addPhoto(
      item.id,
      source,
      "image/jpeg",
      actorId,
      testNow,
    );
    expect(first.photos).toHaveLength(1);
    const firstPhoto = first.photos[0]!;
    expect(firstPhoto).toMatchObject({
      position: 1,
      contentType: "image/jpeg",
      width: 8,
      height: 6,
    });
    const firstObjectKey = [...mediaStore.objects.keys()][0]!;
    const sanitizedMetadata = await sharp(
      mediaStore.objects.get(firstObjectKey)!,
    ).metadata();
    expect(sanitizedMetadata.format).toBe("jpeg");
    expect(sanitizedMetadata.exif).toBeUndefined();

    mediaStore.failAfterUpload = true;
    await expect(
      photoService.replacePhoto(
        item.id,
        firstPhoto.id,
        source,
        "image/jpeg",
        actorId,
        testNow,
      ),
    ).rejects.toMatchObject({ code: "MEDIA_UPLOAD_FAILED" });
    const afterFailedReplacement = await photoService.get(item.id, testNow);
    expect(afterFailedReplacement.photos.map((photo) => photo.id)).toEqual([
      firstPhoto.id,
    ]);
    expect(mediaStore.objects.has(firstObjectKey)).toBe(true);
    expect(
      await photoService.processExpiredUploadIntents(
        new Date(testNow.getTime() + 16 * 60 * 1_000),
      ),
    ).toBe(1);
    expect(mediaStore.objects.size).toBe(1);

    const second = await photoService.addPhoto(
      item.id,
      source,
      "image/jpeg",
      actorId,
      testNow,
    );
    const secondPhoto = second.photos[1]!;
    const secondObjectKey = [...mediaStore.objects.keys()].find(
      (key) => key !== firstObjectKey,
    )!;
    const replaced = await photoService.replacePhoto(
      item.id,
      firstPhoto.id,
      source,
      "image/jpeg",
      actorId,
      testNow,
    );
    const replacementObjectKey = [...mediaStore.objects.keys()].find(
      (key) => key !== firstObjectKey && key !== secondObjectKey,
    )!;
    expect(replaced.photos.map((photo) => photo.id)).toEqual([
      firstPhoto.id,
      secondPhoto.id,
    ]);
    expect(mediaStore.objects.has(firstObjectKey)).toBe(true);

    const reordered = await photoService.reorderPhotos(
      item.id,
      [secondPhoto.id, firstPhoto.id],
      actorId,
      testNow,
    );
    expect(reordered.photos.map((photo) => photo.id)).toEqual([
      secondPhoto.id,
      firstPhoto.id,
    ]);
    await expect(
      photoService.applyPhotoChanges(
        item.id,
        [firstPhoto.id],
        [],
        actorId,
        testNow,
      ),
    ).rejects.toMatchObject({
      code: "PHOTO_CHANGES_CONFLICT",
      statusCode: 409,
    });
    expect(
      (await photoService.get(item.id, testNow)).photos.map(
        (photo) => photo.id,
      ),
    ).toEqual([secondPhoto.id, firstPhoto.id]);
    const removed = await photoService.applyPhotoChanges(
      item.id,
      [firstPhoto.id],
      [secondPhoto.id],
      actorId,
      testNow,
    );
    expect(removed.photos.map((photo) => photo.id)).toEqual([firstPhoto.id]);
    expect(mediaStore.objects.has(secondObjectKey)).toBe(true);

    const recovery = await processF03MediaOutbox(
      runtime.database,
      mediaStore,
      new Date(testNow.getTime() + 1_000),
    );
    expect(recovery).toMatchObject({ delivered: 2, failed: 0 });
    expect(mediaStore.objects.has(firstObjectKey)).toBe(false);
    expect(mediaStore.objects.has(secondObjectKey)).toBe(false);
    expect(mediaStore.objects.has(replacementObjectKey)).toBe(true);
    const history = await runtime.database
      .selectFrom("inventory_item_history")
      .select("action")
      .where("inventory_item_id", "=", item.id)
      .execute();
    expect(history.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        "photo_added",
        "photo_replaced",
        "photo_removed",
        "photos_reordered",
      ]),
    );

    let expanded = await photoService.get(item.id, testNow);
    for (let count = 0; count < 6; count += 1) {
      expanded = await photoService.addPhoto(
        item.id,
        source,
        "image/jpeg",
        actorId,
        testNow,
      );
    }
    expect(expanded.photos).toHaveLength(7);
  });
});
