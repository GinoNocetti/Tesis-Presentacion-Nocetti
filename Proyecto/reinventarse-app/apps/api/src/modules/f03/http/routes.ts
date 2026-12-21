import type { FastifyInstance, FastifyRequest } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import {
  ActionSucceededSchema,
  BulkSupplierDeletePreflightSchema,
  BulkSupplierDeleteResultSchema,
  BulkSupplierIdsRequestSchema,
  CampaignListSchema,
  CampaignSummarySchema,
  CampaignSchema,
  ClassificationListSchema,
  ClassificationSchema,
  CreateClassificationRequestSchema,
  DeleteClassificationsRequestSchema,
  DeleteClassificationsResultSchema,
  CreateInventoryBatchRequestSchema,
  CreateInventoryItemRequestSchema,
  CreateSupplierRequestSchema,
  CreateTariffRemovalSchema,
  DonationConsentSchema,
  IndividualPriceExceptionRequestSchema,
  InventoryDetailSchema,
  InventoryListSchema,
  InventorySummarySchema,
  InventoryPhotoChangesRequestSchema,
  InventoryRecentSchema,
  InventoryItemSchema,
  ItemTransitionRequestSchema,
  PriceQuoteSchema,
  ResolveTariffRemovalSchema,
  SupplierDetailSchema,
  SupplierListSchema,
  SupplierSummarySchema,
  SupplierMutationListSchema,
  SupplierSchema,
  TariffListSchema,
  TariffRemovalListSchema,
  TariffRemovalSchema,
  TariffSchema,
  UpdateClassificationRequestSchema,
  UpdateInventoryItemRequestSchema,
  UpdateSupplierRequestSchema,
  UpsertCampaignRequestSchema,
  UpsertTariffRequestSchema,
} from "@reinventarse/contracts";
import type { Kysely } from "kysely";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";
import { hasCapability } from "../../security/domain/capabilities.js";
import {
  requireCsrf,
  requireIdempotencyKey,
} from "../../../http/request-integrity.js";
import type { PrivateMediaStore } from "../infrastructure/media-store.js";
import {
  InventoryService,
  type ClassificationKind,
} from "../application/inventory-service.js";
import { PricingService } from "../application/pricing-service.js";
import { SupplierService } from "../application/supplier-service.js";
import { businessDate } from "../domain/rules.js";

const UUID = Type.String({ format: "uuid" });
const itemParamsSchema = Type.Object(
  { itemId: UUID },
  { additionalProperties: false },
);
const supplierParamsSchema = Type.Object(
  { supplierId: UUID },
  { additionalProperties: false },
);
const photoParamsSchema = Type.Object(
  { itemId: UUID, photoId: UUID },
  { additionalProperties: false },
);
const campaignParamsSchema = Type.Object(
  { campaignId: UUID },
  { additionalProperties: false },
);
const tariffRemovalParamsSchema = Type.Object(
  { removalId: UUID },
  { additionalProperties: false },
);
const pageQuerySchema = Type.Object(
  {
    q: Type.Optional(Type.String({ maxLength: 160 })),
    page: Type.Optional(Type.String({ pattern: "^[1-9][0-9]{0,5}$" })),
    pageSize: Type.Optional(Type.String({ pattern: "^[1-9][0-9]{0,2}$" })),
  },
  { additionalProperties: false },
);
const supplierQuerySchema = Type.Object(
  {
    ...pageQuerySchema.properties,
    donationConsent: Type.Optional(DonationConsentSchema),
    withoutItems: Type.Optional(Type.Literal("true")),
    status: Type.Optional(
      Type.Union([
        Type.Literal("active"),
        Type.Literal("archived"),
        Type.Literal("all"),
      ]),
    ),
  },
  { additionalProperties: false },
);
const inventoryQuerySchema = Type.Object(
  {
    ...pageQuerySchema.properties,
    status: Type.Optional(
      Type.Union([
        Type.Literal("available"),
        Type.Literal("returned"),
        Type.Literal("donated"),
        Type.Literal("sold"),
        Type.Literal("all"),
      ]),
    ),
    supplierId: Type.Optional(UUID),
    categoryId: Type.Optional(UUID),
    subcategoryId: Type.Optional(UUID),
    segmentId: Type.Optional(UUID),
    tariffLabel: Type.Optional(Type.String({ maxLength: 80 })),
    donationEligible: Type.Optional(Type.Literal("true")),
    withoutTariff: Type.Optional(Type.Literal("true")),
    publication: Type.Optional(
      Type.Union([Type.Literal("published"), Type.Literal("unpublished")]),
    ),
    inventoryPhotos: Type.Optional(
      Type.Union([Type.Literal("with"), Type.Literal("without")]),
    ),
  },
  { additionalProperties: false },
);
const classificationQuerySchema = Type.Object(
  { parentId: Type.Optional(UUID) },
  { additionalProperties: false },
);
const classificationParamsSchema = Type.Object(
  {
    kind: Type.Union([
      Type.Literal("category"),
      Type.Literal("subcategory"),
      Type.Literal("segment"),
    ]),
  },
  { additionalProperties: false },
);
const classificationItemParamsSchema = Type.Object(
  {
    kind: Type.Union([
      Type.Literal("category"),
      Type.Literal("subcategory"),
      Type.Literal("segment"),
    ]),
    id: UUID,
  },
  { additionalProperties: false },
);
const quoteQuerySchema = Type.Object(
  {
    expectedRevision: Type.Optional(Type.String({ pattern: "^[0-9]{1,20}$" })),
  },
  { additionalProperties: false },
);
const photoOrderSchema = Type.Object(
  { photoIds: Type.Array(UUID, { uniqueItems: true }) },
  { additionalProperties: false },
);
const businessDateResponseSchema = Type.Object(
  { businessDate: Type.String({ format: "date" }) },
  { additionalProperties: false },
);

export interface F03HttpDependencies {
  readonly database: Kysely<DatabaseSchema>;
  readonly appOrigin: string;
  readonly mediaStore: PrivateMediaStore | null;
  readonly clock?: () => Date;
}

function requireF03Capability(
  request: FastifyRequest,
  capability:
    | "suppliers.read"
    | "inventory.manage"
    | "priceList.manage"
    | "campaigns.manage",
): string {
  const actor = request.adminSession?.actor;
  if (!actor || !hasCapability(actor.role, actor.capabilities, capability)) {
    throw new HttpError(
      403,
      "CAPABILITY_REQUIRED",
      "Tu cuenta no tiene permiso para esta acción.",
    );
  }
  return actor.id;
}

function requireAnyF03Capability(
  request: FastifyRequest,
  capabilities: readonly (
    | "suppliers.read"
    | "inventory.manage"
    | "priceList.manage"
    | "campaigns.manage"
    | "sales.manage"
  )[],
): string {
  const actor = request.adminSession?.actor;
  if (
    !actor ||
    !capabilities.some((capability) =>
      hasCapability(actor.role, actor.capabilities, capability),
    )
  ) {
    throw new HttpError(
      403,
      "CAPABILITY_REQUIRED",
      "Tu cuenta no tiene permiso para esta acción.",
    );
  }
  return actor.id;
}

function pageParams(query: { page?: string; pageSize?: string }) {
  const page = Number(query.page ?? "1");
  const pageSize = Number(query.pageSize ?? "25");
  if (pageSize > 100)
    throw new HttpError(
      400,
      "PAGE_SIZE_INVALID",
      "El tamaño de página máximo es 100.",
    );
  return { page, pageSize };
}

function addRawImageParser(app: FastifyInstance): void {
  const types = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/octet-stream",
  ];
  app.addContentTypeParser(
    types,
    { parseAs: "buffer", bodyLimit: 10 * 1_024 * 1_024 },
    (_request, body, done) => {
      done(null, body);
    },
  );
}

export function registerF03Routes(
  app: FastifyInstance,
  dependencies: F03HttpDependencies,
): void {
  addRawImageParser(app);
  const suppliers = new SupplierService(dependencies.database);
  const inventory = new InventoryService(
    dependencies.database,
    dependencies.mediaStore,
    // Las altas y ediciones ordinarias exigen clasificación completa.
    true,
  );
  const pricing = new PricingService(dependencies.database);

  app.get(
    "/api/v1/business-date",
    { schema: { response: { 200: businessDateResponseSchema } } },
    async (request) => {
      requireAnyF03Capability(request, [
        "inventory.manage",
        "campaigns.manage",
      ]);
      return { businessDate: businessDate(new Date()) };
    },
  );

  app.get<{ Querystring: Static<typeof supplierQuerySchema> }>(
    "/api/v1/suppliers",
    {
      schema: {
        querystring: supplierQuerySchema,
        response: { 200: SupplierListSchema },
      },
    },
    async (request) => {
      requireF03Capability(request, "suppliers.read");
      return suppliers.list({
        ...pageParams(request.query),
        ...(request.query.q !== undefined ? { q: request.query.q } : {}),
        ...(request.query.donationConsent
          ? { donationConsent: request.query.donationConsent }
          : {}),
        withoutItems: request.query.withoutItems === "true",
        status: request.query.status ?? "active",
      });
    },
  );

  app.get(
    "/api/v1/suppliers/summary",
    { schema: { response: { 200: SupplierSummarySchema } } },
    async (request) => {
      requireF03Capability(request, "suppliers.read");
      return suppliers.summary();
    },
  );

  app.post<{ Body: Static<typeof CreateSupplierRequestSchema> }>(
    "/api/v1/suppliers",
    {
      schema: {
        body: CreateSupplierRequestSchema,
        response: { 201: SupplierSchema },
      },
    },
    async (request, reply) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      const supplier = await suppliers.create(
        request.body,
        actorId,
        requireIdempotencyKey(request),
      );
      return reply.code(201).send(supplier);
    },
  );

  app.get<{ Params: Static<typeof supplierParamsSchema> }>(
    "/api/v1/suppliers/:supplierId",
    {
      schema: {
        params: supplierParamsSchema,
        response: { 200: SupplierDetailSchema },
      },
    },
    async (request) => {
      requireF03Capability(request, "suppliers.read");
      return suppliers.get(request.params.supplierId);
    },
  );

  app.patch<{
    Params: Static<typeof supplierParamsSchema>;
    Body: Static<typeof UpdateSupplierRequestSchema>;
  }>(
    "/api/v1/suppliers/:supplierId",
    {
      schema: {
        params: supplierParamsSchema,
        body: UpdateSupplierRequestSchema,
        response: { 200: SupplierSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return suppliers.update(request.params.supplierId, request.body, actorId);
    },
  );

  app.post<{ Params: Static<typeof supplierParamsSchema> }>(
    "/api/v1/suppliers/:supplierId/archive",
    {
      schema: {
        params: supplierParamsSchema,
        response: { 200: SupplierSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return suppliers.setArchived(request.params.supplierId, true, actorId);
    },
  );

  app.post<{ Params: Static<typeof supplierParamsSchema> }>(
    "/api/v1/suppliers/:supplierId/restore",
    {
      schema: {
        params: supplierParamsSchema,
        response: { 200: SupplierSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return suppliers.setArchived(request.params.supplierId, false, actorId);
    },
  );

  app.delete<{ Params: Static<typeof supplierParamsSchema> }>(
    "/api/v1/suppliers/:supplierId",
    {
      schema: {
        params: supplierParamsSchema,
        response: { 200: ActionSucceededSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      await suppliers.deleteMistakenIsolated(
        request.params.supplierId,
        actorId,
        requireIdempotencyKey(request),
      );
      return { ok: true };
    },
  );

  app.post<{
    Body: Static<typeof BulkSupplierIdsRequestSchema>;
  }>(
    "/api/v1/suppliers/bulk-archive",
    {
      schema: {
        body: BulkSupplierIdsRequestSchema,
        response: { 200: SupplierMutationListSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return suppliers.setArchivedMany(
        request.body,
        true,
        actorId,
        requireIdempotencyKey(request),
      );
    },
  );

  app.post<{
    Body: Static<typeof BulkSupplierIdsRequestSchema>;
  }>(
    "/api/v1/suppliers/bulk-restore",
    {
      schema: {
        body: BulkSupplierIdsRequestSchema,
        response: { 200: SupplierMutationListSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return suppliers.setArchivedMany(
        request.body,
        false,
        actorId,
        requireIdempotencyKey(request),
      );
    },
  );

  app.post<{
    Body: Static<typeof BulkSupplierIdsRequestSchema>;
  }>(
    "/api/v1/suppliers/bulk-delete/preflight",
    {
      schema: {
        body: BulkSupplierIdsRequestSchema,
        response: { 200: BulkSupplierDeletePreflightSchema },
      },
    },
    async (request) => {
      requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return suppliers.checkBulkDeleteEligibility(request.body);
    },
  );

  app.post<{
    Body: Static<typeof BulkSupplierIdsRequestSchema>;
  }>(
    "/api/v1/suppliers/bulk-delete",
    {
      schema: {
        body: BulkSupplierIdsRequestSchema,
        response: { 200: BulkSupplierDeleteResultSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return suppliers.deleteMistakenIsolatedMany(
        request.body,
        actorId,
        requireIdempotencyKey(request),
      );
    },
  );

  app.get<{
    Params: Static<typeof classificationParamsSchema>;
    Querystring: Static<typeof classificationQuerySchema>;
  }>(
    "/api/v1/classifications/:kind",
    {
      schema: {
        params: classificationParamsSchema,
        querystring: classificationQuerySchema,
        response: { 200: ClassificationListSchema },
      },
    },
    async (request) => {
      requireAnyF03Capability(request, [
        "inventory.manage",
        "campaigns.manage",
      ]);
      return inventory.listClassifications(
        request.params.kind as ClassificationKind,
        request.query.parentId,
      );
    },
  );

  app.post<{
    Params: Static<typeof classificationParamsSchema>;
    Body: Static<typeof CreateClassificationRequestSchema>;
  }>(
    "/api/v1/classifications/:kind",
    {
      schema: {
        params: classificationParamsSchema,
        body: CreateClassificationRequestSchema,
        response: { 201: ClassificationSchema },
      },
    },
    async (request, reply) => {
      requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      const item = await inventory.createClassification(
        request.params.kind as ClassificationKind,
        request.body.name,
        request.body.parentId,
      );
      return reply.code(201).send(item);
    },
  );

  app.patch<{
    Params: Static<typeof classificationItemParamsSchema>;
    Body: Static<typeof UpdateClassificationRequestSchema>;
  }>(
    "/api/v1/classifications/:kind/:id",
    {
      schema: {
        params: classificationItemParamsSchema,
        body: UpdateClassificationRequestSchema,
        response: { 200: ClassificationSchema },
      },
    },
    async (request) => {
      requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return inventory.renameClassification(
        request.params.kind as ClassificationKind,
        request.params.id,
        request.body.name,
        request.body.expectedName,
      );
    },
  );

  app.delete<{
    Params: Static<typeof classificationParamsSchema>;
    Body: Static<typeof DeleteClassificationsRequestSchema>;
  }>(
    "/api/v1/classifications/:kind",
    {
      schema: {
        params: classificationParamsSchema,
        body: DeleteClassificationsRequestSchema,
        response: { 200: DeleteClassificationsResultSchema },
      },
    },
    async (request) => {
      requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return inventory.deleteClassifications(
        request.params.kind,
        request.body.ids,
      );
    },
  );

  app.get(
    "/api/v1/inventory/summary",
    { schema: { response: { 200: InventorySummarySchema } } },
    async (request) => {
      requireF03Capability(request, "inventory.manage");
      return inventory.summary();
    },
  );

  app.get<{ Querystring: Static<typeof inventoryQuerySchema> }>(
    "/api/v1/inventory",
    {
      schema: {
        querystring: inventoryQuerySchema,
        response: { 200: InventoryListSchema },
      },
    },
    async (request) => {
      requireF03Capability(request, "inventory.manage");
      return inventory.list({
        ...request.query,
        ...pageParams(request.query),
        status: request.query.status ?? "available",
        donationEligible: request.query.donationEligible === "true",
        withoutTariff: request.query.withoutTariff === "true",
      });
    },
  );

  app.post<{ Body: Static<typeof CreateInventoryItemRequestSchema> }>(
    "/api/v1/inventory",
    {
      schema: {
        body: CreateInventoryItemRequestSchema,
        response: { 201: InventoryItemSchema },
      },
    },
    async (request, reply) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      const item = await inventory.create(
        request.body,
        actorId,
        requireIdempotencyKey(request),
      );
      return reply.code(201).send(item);
    },
  );

  app.post<{ Body: Static<typeof CreateInventoryBatchRequestSchema> }>(
    "/api/v1/inventory/batches",
    {
      schema: {
        body: CreateInventoryBatchRequestSchema,
        response: { 201: Type.Array(InventoryItemSchema, { maxItems: 50 }) },
      },
    },
    async (request, reply) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      const items = await inventory.createBatch(
        request.body,
        actorId,
        requireIdempotencyKey(request),
      );
      return reply.code(201).send(items);
    },
  );

  app.get<{ Querystring: Static<typeof pageQuerySchema> }>(
    "/api/v1/inventory/donation-eligible",
    {
      schema: {
        querystring: pageQuerySchema,
        response: { 200: InventoryListSchema },
      },
    },
    async (request) => {
      requireF03Capability(request, "inventory.manage");
      const page = pageParams(request.query);
      return inventory.eligibleForDonation(page.page, page.pageSize);
    },
  );

  app.get(
    "/api/v1/inventory/recent",
    { schema: { response: { 200: InventoryRecentSchema } } },
    async (request) => {
      requireF03Capability(request, "inventory.manage");
      return inventory.recentWithThumbnails();
    },
  );

  app.get<{ Params: Static<typeof itemParamsSchema> }>(
    "/api/v1/inventory/:itemId",
    {
      schema: {
        params: itemParamsSchema,
        response: { 200: InventoryDetailSchema },
      },
    },
    async (request) => {
      requireF03Capability(request, "inventory.manage");
      return inventory.get(request.params.itemId);
    },
  );

  app.patch<{
    Params: Static<typeof itemParamsSchema>;
    Body: Static<typeof UpdateInventoryItemRequestSchema>;
  }>(
    "/api/v1/inventory/:itemId",
    {
      schema: {
        params: itemParamsSchema,
        body: UpdateInventoryItemRequestSchema,
        response: { 200: InventoryItemSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return inventory.update(request.params.itemId, request.body, actorId);
    },
  );

  app.post<{
    Params: Static<typeof itemParamsSchema>;
    Body: Static<typeof IndividualPriceExceptionRequestSchema>;
  }>(
    "/api/v1/inventory/:itemId/price-exception-attempts",
    {
      schema: {
        params: itemParamsSchema,
        body: IndividualPriceExceptionRequestSchema,
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "priceList.manage");
      requireCsrf(request, dependencies.appOrigin);
      return inventory.recordIndividualPriceException(
        request.params.itemId,
        request.body.attemptedPriceCents,
        request.body.reason,
        actorId,
        requireIdempotencyKey(request),
      );
    },
  );

  for (const transition of ["return", "donate"] as const) {
    app.post<{
      Params: Static<typeof itemParamsSchema>;
      Body: Static<typeof ItemTransitionRequestSchema>;
    }>(
      `/api/v1/inventory/:itemId/${transition === "return" ? "return" : "donate"}`,
      {
        schema: {
          params: itemParamsSchema,
          body: ItemTransitionRequestSchema,
          response: { 200: InventoryItemSchema },
        },
      },
      async (request) => {
        const actorId = requireF03Capability(request, "inventory.manage");
        requireCsrf(request, dependencies.appOrigin);
        return inventory.transition(
          request.params.itemId,
          transition === "return" ? "returned" : "donated",
          request.body.reason,
          actorId,
          requireIdempotencyKey(request),
        );
      },
    );
  }

  app.post<{ Params: Static<typeof itemParamsSchema>; Body: Buffer }>(
    "/api/v1/inventory/:itemId/photos",
    {
      bodyLimit: 10 * 1_024 * 1_024,
      config: { rateLimit: { max: 12, timeWindow: "1 minute" } },
      schema: {
        params: itemParamsSchema,
        response: { 200: InventoryDetailSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return inventory.addPhoto(
        request.params.itemId,
        request.body,
        request.headers["content-type"] ?? "",
        actorId,
      );
    },
  );

  app.put<{ Params: Static<typeof photoParamsSchema>; Body: Buffer }>(
    "/api/v1/inventory/:itemId/photos/:photoId",
    {
      bodyLimit: 10 * 1_024 * 1_024,
      config: { rateLimit: { max: 12, timeWindow: "1 minute" } },
      schema: {
        params: photoParamsSchema,
        response: { 200: InventoryDetailSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return inventory.replacePhoto(
        request.params.itemId,
        request.params.photoId,
        request.body,
        request.headers["content-type"] ?? "",
        actorId,
      );
    },
  );

  app.delete<{ Params: Static<typeof photoParamsSchema> }>(
    "/api/v1/inventory/:itemId/photos/:photoId",
    {
      schema: {
        params: photoParamsSchema,
        response: { 200: InventoryDetailSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return inventory.removePhoto(
        request.params.itemId,
        request.params.photoId,
        actorId,
      );
    },
  );

  app.patch<{
    Params: Static<typeof itemParamsSchema>;
    Body: Static<typeof photoOrderSchema>;
  }>(
    "/api/v1/inventory/:itemId/photos/order",
    {
      schema: {
        params: itemParamsSchema,
        body: photoOrderSchema,
        response: { 200: InventoryDetailSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return inventory.reorderPhotos(
        request.params.itemId,
        request.body.photoIds,
        actorId,
      );
    },
  );

  app.patch<{
    Params: Static<typeof itemParamsSchema>;
    Body: Static<typeof InventoryPhotoChangesRequestSchema>;
  }>(
    "/api/v1/inventory/:itemId/photos/changes",
    {
      schema: {
        params: itemParamsSchema,
        body: InventoryPhotoChangesRequestSchema,
        response: { 200: InventoryDetailSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "inventory.manage");
      requireCsrf(request, dependencies.appOrigin);
      return inventory.applyPhotoChanges(
        request.params.itemId,
        request.body.photoIds,
        request.body.deletePhotoIds,
        actorId,
      );
    },
  );

  app.get(
    "/api/v1/pricing/tariffs",
    { schema: { response: { 200: TariffListSchema } } },
    async (request) => {
      // Recepción y las rectificaciones de venta consultan el tarifario.
      // Solo priceList.manage habilita los cambios de tarifa.
      requireAnyF03Capability(request, [
        "priceList.manage",
        "inventory.manage",
        "sales.manage",
      ]);
      return pricing.listTariffs();
    },
  );

  app.put<{ Body: Static<typeof UpsertTariffRequestSchema> }>(
    "/api/v1/pricing/tariffs",
    {
      schema: {
        body: UpsertTariffRequestSchema,
        response: { 200: TariffSchema },
      },
    },
    async (request) => {
      requireF03Capability(request, "priceList.manage");
      requireCsrf(request, dependencies.appOrigin);
      return pricing.upsertTariff(request.body);
    },
  );

  app.get(
    "/api/v1/pricing/tariff-removals",
    { schema: { response: { 200: TariffRemovalListSchema } } },
    async (request) => {
      const actorId = requireF03Capability(request, "priceList.manage");
      return pricing.listPendingTariffRemovals(
        actorId,
        request.adminSession?.actor.role === "socia",
      );
    },
  );

  app.post<{ Body: Static<typeof CreateTariffRemovalSchema> }>(
    "/api/v1/pricing/tariff-removals",
    {
      schema: {
        body: CreateTariffRemovalSchema,
        response: { 201: TariffRemovalSchema },
      },
    },
    async (request, reply) => {
      const actorId = requireF03Capability(request, "priceList.manage");
      requireCsrf(request, dependencies.appOrigin);
      const result = await pricing.createTariffRemoval(
        request.body,
        actorId,
        request.adminSession?.actor.role === "socia",
        requireIdempotencyKey(request),
      );
      return reply.code(201).send(result);
    },
  );

  app.patch<{
    Params: Static<typeof tariffRemovalParamsSchema>;
    Body: Static<typeof ResolveTariffRemovalSchema>;
  }>(
    "/api/v1/pricing/tariff-removals/:removalId",
    {
      schema: {
        params: tariffRemovalParamsSchema,
        body: ResolveTariffRemovalSchema,
        response: { 200: TariffRemovalSchema },
      },
    },
    async (request) => {
      const actorId = requireF03Capability(request, "priceList.manage");
      if (request.adminSession?.actor.role !== "socia")
        throw new HttpError(
          403,
          "TARIFF_REMOVAL_SOCIA_REQUIRED",
          "Solo una Socia puede resolver esta solicitud.",
        );
      requireCsrf(request, dependencies.appOrigin);
      return pricing.resolveTariffRemoval(
        request.params.removalId,
        request.body.decision,
        actorId,
      );
    },
  );

  app.get(
    "/api/v1/pricing/campaigns",
    { schema: { response: { 200: CampaignListSchema } } },
    async (request) => {
      requireF03Capability(request, "campaigns.manage");
      return pricing.listCampaigns();
    },
  );

  app.get(
    "/api/v1/pricing/campaigns/summary",
    { schema: { response: { 200: CampaignSummarySchema } } },
    async (request) => {
      requireF03Capability(request, "campaigns.manage");
      return pricing.summarizeCampaigns();
    },
  );

  app.post<{ Body: Static<typeof UpsertCampaignRequestSchema> }>(
    "/api/v1/pricing/campaigns",
    {
      schema: {
        body: UpsertCampaignRequestSchema,
        response: { 201: CampaignSchema },
      },
    },
    async (request, reply) => {
      requireF03Capability(request, "campaigns.manage");
      requireCsrf(request, dependencies.appOrigin);
      return reply.code(201).send(await pricing.createCampaign(request.body));
    },
  );

  app.patch<{
    Params: Static<typeof campaignParamsSchema>;
    Body: Static<typeof UpsertCampaignRequestSchema>;
  }>(
    "/api/v1/pricing/campaigns/:campaignId",
    {
      schema: {
        params: campaignParamsSchema,
        body: UpsertCampaignRequestSchema,
        response: { 200: CampaignSchema },
      },
    },
    async (request) => {
      requireF03Capability(request, "campaigns.manage");
      requireCsrf(request, dependencies.appOrigin);
      return pricing.updateCampaign(request.params.campaignId, request.body);
    },
  );

  app.get<{
    Params: Static<typeof itemParamsSchema>;
    Querystring: Static<typeof quoteQuerySchema>;
  }>(
    "/api/v1/inventory/:itemId/quote",
    {
      schema: {
        params: itemParamsSchema,
        querystring: quoteQuerySchema,
        response: { 200: PriceQuoteSchema },
      },
    },
    async (request) => {
      requireF03Capability(request, "inventory.manage");
      return pricing.quote(
        request.params.itemId,
        request.query.expectedRevision,
      );
    },
  );
}
