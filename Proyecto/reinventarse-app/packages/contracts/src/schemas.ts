import { type Static, Type } from "@sinclair/typebox";

export const STAFF_ROLES = ["socia", "empleada"] as const;
export const OPENING_FUND_CAPABILITY = "cash.opening.manage";
export const OPENING_BALANCES_CAPABILITY = "balances.opening.manage";

export const STAFF_CAPABILITIES = [
  "security.staff.manage",
  "suppliers.read",
  "inventory.manage",
  "sales.manage",
  "orders.manage",
  "supplierPayout.manage",
  "supplierBalance.adjust",
  "supplierAccount.read",
  "supplierAccount.statement",
  "campaigns.manage",
  "priceList.manage",
  "catalog.manage",
  "providerLinks.manage",
  "cash.read",
  OPENING_FUND_CAPABILITY,
  OPENING_BALANCES_CAPABILITY,
  "cash.expense.manage",
  "cash.contribution.manage",
  "cash.transfer.manage",
  "cash.partnerPayout.manage",
  "businessPercentages.manage",
  "reports.export",
] as const;

export const EMPLOYEE_ASSIGNABLE_CAPABILITIES = [
  "suppliers.read",
  "inventory.manage",
  "sales.manage",
  "orders.manage",
  "supplierPayout.manage",
  "supplierBalance.adjust",
  "supplierAccount.read",
  "supplierAccount.statement",
  "campaigns.manage",
  "priceList.manage",
  "catalog.manage",
  "providerLinks.manage",
  "cash.read",
  OPENING_FUND_CAPABILITY,
  OPENING_BALANCES_CAPABILITY,
  "cash.expense.manage",
  "cash.contribution.manage",
  "cash.transfer.manage",
] as const satisfies readonly (typeof STAFF_CAPABILITIES)[number][];

const StaffRoleSchema = Type.Union(
  STAFF_ROLES.map((role) => Type.Literal(role)),
);
const StaffCapabilitySchema = Type.Union(
  STAFF_CAPABILITIES.map((capability) => Type.Literal(capability)),
);

export const ErrorResponseSchema = Type.Object(
  {
    error: Type.Object(
      {
        code: Type.String({ minLength: 1, maxLength: 64 }),
        message: Type.String({ minLength: 1, maxLength: 160 }),
      },
      { additionalProperties: false },
    ),
    requestId: Type.String({
      pattern:
        "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
    }),
  },
  { additionalProperties: false },
);

export const HealthLiveSchema = Type.Object(
  {
    status: Type.Literal("ok"),
    requestId: Type.String({
      pattern:
        "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
    }),
  },
  { additionalProperties: false },
);

export const HealthReadySchema = Type.Object(
  {
    status: Type.Union([Type.Literal("ok"), Type.Literal("unavailable")]),
    requestId: Type.String({
      pattern:
        "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
    }),
  },
  { additionalProperties: false },
);

export const StaffAccountSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    email: Type.String({ format: "email", maxLength: 320 }),
    displayName: Type.Union([Type.String({ maxLength: 120 }), Type.Null()]),
    role: StaffRoleSchema,
    isEnabled: Type.Boolean(),
    capabilities: Type.Array(StaffCapabilitySchema, { uniqueItems: true }),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);

export const StaffListSchema = Type.Object(
  {
    data: Type.Array(StaffAccountSchema, { maxItems: 100 }),
    page: Type.Integer({ minimum: 1 }),
    pageSize: Type.Integer({ minimum: 1, maximum: 100 }),
    total: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const AdminSessionActorSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    email: Type.String({ format: "email", maxLength: 320 }),
    displayName: Type.Union([Type.String({ maxLength: 120 }), Type.Null()]),
    role: StaffRoleSchema,
    capabilities: Type.Array(StaffCapabilitySchema, { uniqueItems: true }),
    expiresAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);

export const AdminSessionSchema = Type.Object(
  {
    actor: AdminSessionActorSchema,
    csrfToken: Type.String({ minLength: 43, maxLength: 43 }),
  },
  { additionalProperties: false },
);

export const CurrentSessionSchema = Type.Object(
  { session: Type.Union([AdminSessionSchema, Type.Null()]) },
  { additionalProperties: false },
);

export const LoginChallengeSchema = Type.Object(
  {
    csrfToken: Type.String({ minLength: 43, maxLength: 43 }),
    expiresAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);

export const F09_EXTERNAL_ORIGIN = "http://localhost:43229";
export const F09_RECOVERY_ORIGIN = "http://localhost:43231";
export const F09_GOOGLE_REVIEW_ORIGIN = "http://localhost:43263";
export const F09_FULL_REVIEW_ORIGIN = "http://localhost:43265";
export const F09_PRESENTATION_ORIGIN = "http://localhost:43257";
export const F09_EXTERNAL_ORIGINS: readonly string[] = [
  F09_EXTERNAL_ORIGIN,
  F09_RECOVERY_ORIGIN,
  F09_GOOGLE_REVIEW_ORIGIN,
  F09_FULL_REVIEW_ORIGIN,
];
export const F09_TEST_PROJECT_ID = /^reinventarse-f09-[a-z0-9][a-z0-9-]{0,11}[a-z0-9]$/;

export const PublicFirebaseConfigSchema = Type.Object(
  {
    apiKey: Type.String({ minLength: 1, maxLength: 256 }),
    authDomain: Type.String({ minLength: 1, maxLength: 255 }),
    projectId: Type.Union([
      Type.Literal("reinventarse---demo"),
      Type.String({ pattern: F09_TEST_PROJECT_ID.source }),
    ]),
    appId: Type.String({ pattern: "^1:[0-9]+:web:[a-f0-9]+$" }),
  },
  { additionalProperties: false },
);

export const LoginRequestSchema = Type.Object(
  { idToken: Type.String({ minLength: 1, maxLength: 8192 }) },
  { additionalProperties: false },
);

export const CreateStaffRequestSchema = Type.Object(
  {
    email: Type.String({ format: "email", minLength: 3, maxLength: 320 }),
    role: StaffRoleSchema,
    capabilities: Type.Array(StaffCapabilitySchema, {
      maxItems: STAFF_CAPABILITIES.length,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);

export const UpdateStaffRequestSchema = Type.Object(
  {
    role: Type.Optional(StaffRoleSchema),
    capabilities: Type.Optional(
      Type.Array(StaffCapabilitySchema, {
        maxItems: STAFF_CAPABILITIES.length,
        uniqueItems: true,
      }),
    ),
    isEnabled: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false, minProperties: 1 },
);

export const ActionSucceededSchema = Type.Object(
  { ok: Type.Literal(true) },
  { additionalProperties: false },
);

export const BulkSupplierIdsRequestSchema = Type.Object(
  {
    supplierIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 50,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);

export const BulkSupplierDeleteResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    deletedCount: Type.Integer({ minimum: 1, maximum: 50 }),
  },
  { additionalProperties: false },
);

export const BulkSupplierDeletePreflightSchema = Type.Object(
  {
    results: Type.Array(
      Type.Object(
        {
          supplierId: Type.String({ format: "uuid" }),
          eligible: Type.Boolean(),
          reason: Type.Union([
            Type.Literal("not_found"),
            Type.Literal("archived"),
            Type.Literal("related_records"),
            Type.Literal("history_not_isolated"),
            Type.Literal("missing_creation_history"),
            Type.Null(),
          ]),
        },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: 50 },
    ),
  },
  { additionalProperties: false },
);

export const DonationConsentSchema = Type.Union([
  Type.Literal("yes"),
  Type.Literal("no"),
  Type.Literal("unknown"),
]);

export const SUPPLIER_PHONE_PATTERN =
  "^(?=(?:\\D*\\d){6,}\\D*$)\\+?[0-9\\s()./-]+$";
export const SUPPLIER_EMAIL_PATTERN =
  "^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$";

const SupplierPhoneInputSchema = Type.Union([
  Type.String({ maxLength: 40, pattern: SUPPLIER_PHONE_PATTERN }),
  Type.Null(),
]);

export const SupplierSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    name: Type.String({ minLength: 1, maxLength: 160 }),
    email: Type.Union([
      Type.String({ pattern: SUPPLIER_EMAIL_PATTERN, maxLength: 320 }),
      Type.Null(),
    ]),
    phone: Type.Union([Type.String({ maxLength: 40 }), Type.Null()]),
    donationConsent: DonationConsentSchema,
    archivedAt: Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
    version: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false },
);

// Keep the supplier response contract separate from generic object schemas so
// Fastify validates every field returned by batch state changes.
export const SupplierMutationListSchema = Type.Object(
  { data: Type.Array(SupplierSchema, { maxItems: 50 }) },
  { additionalProperties: false },
);

export const SupplierListSchema = Type.Object(
  {
    data: Type.Array(SupplierSchema, { maxItems: 100 }),
    page: Type.Integer({ minimum: 1 }),
    pageSize: Type.Integer({ minimum: 1, maximum: 100 }),
    total: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const SupplierSummarySchema = Type.Object(
  {
    total: Type.Integer({ minimum: 0 }),
    active: Type.Integer({ minimum: 0 }),
    archived: Type.Integer({ minimum: 0 }),
    acceptsDonation: Type.Integer({ minimum: 0 }),
    declinesDonation: Type.Integer({ minimum: 0 }),
    unknownDonationConsent: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const SupplierHistoryEventSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    action: Type.String({ minLength: 1, maxLength: 32 }),
    beforeState: Type.Union([
      Type.Record(Type.String(), Type.Unknown()),
      Type.Null(),
    ]),
    afterState: Type.Record(Type.String(), Type.Unknown()),
    actorStaffId: Type.String({ format: "uuid" }),
    createdAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);

export const SupplierDetailSchema = Type.Object(
  {
    supplier: SupplierSchema,
    history: Type.Array(SupplierHistoryEventSchema, { maxItems: 500 }),
  },
  { additionalProperties: false },
);

export const CreateSupplierRequestSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 160 }),
    email: Type.Optional(
      Type.Union([
        Type.String({ pattern: SUPPLIER_EMAIL_PATTERN, maxLength: 320 }),
        Type.Null(),
      ]),
    ),
    phone: Type.Optional(SupplierPhoneInputSchema),
    donationConsent: Type.Optional(DonationConsentSchema),
  },
  { additionalProperties: false },
);

export const UpdateSupplierRequestSchema = Type.Object(
  {
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })),
    email: Type.Optional(
      Type.Union([
        Type.String({ pattern: SUPPLIER_EMAIL_PATTERN, maxLength: 320 }),
        Type.Null(),
      ]),
    ),
    phone: Type.Optional(SupplierPhoneInputSchema),
    donationConsent: Type.Optional(DonationConsentSchema),
    expectedVersion: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false, minProperties: 2 },
);

export const InventoryStatusSchema = Type.Union([
  Type.Literal("available"),
  Type.Literal("returned"),
  Type.Literal("donated"),
  Type.Literal("sold"),
]);

export const ClassificationSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    name: Type.String({ minLength: 1, maxLength: 120 }),
    parentId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    isActive: Type.Boolean(),
  },
  { additionalProperties: false },
);

export const ClassificationListSchema = Type.Array(ClassificationSchema, {
  maxItems: 500,
});
export const DeleteClassificationsRequestSchema = Type.Object(
  {
    ids: Type.Array(ClassificationSchema.properties.id, {
      minItems: 1,
      maxItems: 500,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);
export const DeleteClassificationsResultSchema = Type.Object(
  { deletedCount: Type.Integer({ minimum: 1, maximum: 500 }) },
  { additionalProperties: false },
);
export const CreateClassificationRequestSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 120 }),
    parentId: Type.Optional(Type.String({ format: "uuid" })),
  },
  { additionalProperties: false },
);
export const UpdateClassificationRequestSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 120 }),
    expectedName: Type.String({ minLength: 1, maxLength: 120 }),
  },
  { additionalProperties: false },
);

export const InventoryItemSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    code: Type.String({ pattern: "^[1-9][0-9]{0,18}$" }),
    supplierId: Type.String({ format: "uuid" }),
    supplierName: Type.String({ minLength: 1, maxLength: 160 }),
    donationConsent: DonationConsentSchema,
    categoryId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    categoryName: Type.Union([Type.String({ maxLength: 120 }), Type.Null()]),
    subcategoryId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    subcategoryName: Type.Union([Type.String({ maxLength: 120 }), Type.Null()]),
    segmentId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    segmentName: Type.Union([Type.String({ maxLength: 120 }), Type.Null()]),
    productName: Type.Union([
      Type.String({ minLength: 1, maxLength: 160 }),
      Type.Null(),
    ]),
    tariffLabel: Type.String({ minLength: 1, maxLength: 80 }),
    color: Type.Union([Type.String({ maxLength: 80 }), Type.Null()]),
    size: Type.Union([Type.String({ maxLength: 80 }), Type.Null()]),
    brand: Type.Union([Type.String({ maxLength: 120 }), Type.Null()]),
    receivedOn: Type.Union([Type.String({ format: "date" }), Type.Null()]),
    status: InventoryStatusSchema,
    version: Type.Integer({ minimum: 1 }),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);

export const InventorySummarySchema = Type.Object(
  {
    total: Type.Integer({ minimum: 0 }),
    available: Type.Integer({ minimum: 0 }),
    sold: Type.Integer({ minimum: 0 }),
    returned: Type.Integer({ minimum: 0 }),
    donated: Type.Integer({ minimum: 0 }),
    withoutTariff: Type.Integer({ minimum: 0 }),
    eligibleForDonation: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export const InventoryListSchema = Type.Object(
  {
    data: Type.Array(InventoryItemSchema, { maxItems: 100 }),
    page: Type.Integer({ minimum: 1 }),
    pageSize: Type.Integer({ minimum: 1, maximum: 100 }),
    total: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const CreateInventoryItemRequestSchema = Type.Object(
  {
    supplierId: Type.String({ format: "uuid" }),
    categoryId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    subcategoryId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    segmentId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    productName: Type.Optional(
      Type.Union([Type.String({ maxLength: 160 }), Type.Null()]),
    ),
    tariffLabel: Type.String({ minLength: 1, maxLength: 80 }),
    color: Type.Optional(
      Type.Union([Type.String({ maxLength: 80 }), Type.Null()]),
    ),
    size: Type.Optional(
      Type.Union([Type.String({ maxLength: 80 }), Type.Null()]),
    ),
    brand: Type.Optional(
      Type.Union([Type.String({ maxLength: 120 }), Type.Null()]),
    ),
    receivedOn: Type.Optional(
      Type.Union([Type.String({ format: "date" }), Type.Null()]),
    ),
  },
  { additionalProperties: false },
);

export const CreateInventoryBatchItemRequestSchema = Type.Omit(
  CreateInventoryItemRequestSchema,
  ["supplierId"],
  { additionalProperties: false },
);

export const CreateInventoryBatchRequestSchema = Type.Object(
  {
    supplierId: Type.String({ format: "uuid" }),
    items: Type.Array(CreateInventoryBatchItemRequestSchema, {
      minItems: 1,
      maxItems: 50,
    }),
  },
  { additionalProperties: false },
);

export const InventoryRecentSchema = Type.Array(
  Type.Object(
    {
      ...InventoryItemSchema.properties,
      thumbnailUrl: Type.Optional(
        Type.String({ format: "uri", maxLength: 2048 }),
      ),
    },
    { additionalProperties: false },
  ),
  { maxItems: 10 },
);

export const InventoryPhotoChangesRequestSchema = Type.Object(
  {
    photoIds: Type.Array(Type.String({ format: "uuid" }), {
      uniqueItems: true,
      maxItems: 100,
    }),
    deletePhotoIds: Type.Array(Type.String({ format: "uuid" }), {
      uniqueItems: true,
      maxItems: 100,
    }),
  },
  { additionalProperties: false },
);

export const UpdateInventoryItemRequestSchema = Type.Object(
  {
    categoryId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    subcategoryId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    segmentId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    productName: Type.Optional(
      Type.Union([Type.String({ maxLength: 160 }), Type.Null()]),
    ),
    tariffLabel: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    color: Type.Optional(
      Type.Union([Type.String({ maxLength: 80 }), Type.Null()]),
    ),
    size: Type.Optional(
      Type.Union([Type.String({ maxLength: 80 }), Type.Null()]),
    ),
    brand: Type.Optional(
      Type.Union([Type.String({ maxLength: 120 }), Type.Null()]),
    ),
    expectedVersion: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false, minProperties: 2 },
);

export const InventoryHistoryEventSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    action: Type.String({ minLength: 1, maxLength: 32 }),
    reason: Type.Union([Type.String({ maxLength: 500 }), Type.Null()]),
    beforeState: Type.Union([
      Type.Record(Type.String(), Type.Unknown()),
      Type.Null(),
    ]),
    afterState: Type.Record(Type.String(), Type.Unknown()),
    actorStaffId: Type.String({ format: "uuid" }),
    createdAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);

export const InventoryPhotoSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    position: Type.Integer({ minimum: 1 }),
    url: Type.String({ format: "uri", maxLength: 2048 }),
    contentType: Type.Literal("image/jpeg"),
    byteSize: Type.Integer({ minimum: 1, maximum: 10_485_760 }),
    width: Type.Integer({ minimum: 1, maximum: 24_000 }),
    height: Type.Integer({ minimum: 1, maximum: 24_000 }),
    createdAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);

export const InventoryDetailSchema = Type.Object(
  {
    item: InventoryItemSchema,
    photos: Type.Array(InventoryPhotoSchema),
    history: Type.Array(InventoryHistoryEventSchema, { maxItems: 500 }),
  },
  { additionalProperties: false },
);

export const ItemTransitionRequestSchema = Type.Object(
  { reason: Type.String({ minLength: 1, maxLength: 500 }) },
  { additionalProperties: false },
);

export const IndividualPriceExceptionRequestSchema = Type.Object(
  {
    attemptedPriceCents: Type.Integer({
      minimum: 0,
      maximum: 2_147_483_647,
    }),
    reason: Type.String({ minLength: 1, maxLength: 500 }),
  },
  { additionalProperties: false },
);

export const TariffSchema = Type.Object(
  {
    label: Type.String({ minLength: 1, maxLength: 80 }),
    priceCents: Type.Integer({ minimum: 0, maximum: 2_147_483_647 }),
    version: Type.Integer({ minimum: 1 }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export const TariffListSchema = Type.Array(TariffSchema, { maxItems: 200 });
export const UpsertTariffRequestSchema = Type.Object(
  {
    label: Type.String({ minLength: 1, maxLength: 80 }),
    priceCents: Type.Integer({ minimum: 0, maximum: 2_147_483_647 }),
    expectedVersion: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  { additionalProperties: false },
);

const TariffRemovalStatusSchema = Type.Union([
  Type.Literal("pending"),
  Type.Literal("approved"),
  Type.Literal("rejected"),
]);
export const CreateTariffRemovalSchema = Type.Object(
  {
    tariffs: Type.Array(
      Type.Pick(TariffSchema, ["label", "version", "updatedAt"]),
      { minItems: 1, maxItems: 200 },
    ),
  },
  { additionalProperties: false },
);
export const ResolveTariffRemovalSchema = Type.Object(
  {
    decision: Type.Union([Type.Literal("approved"), Type.Literal("rejected")]),
  },
  { additionalProperties: false },
);
export const TariffRemovalSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    requesterName: Type.String(),
    tariffs: Type.Array(TariffSchema, { minItems: 1, maxItems: 200 }),
    status: TariffRemovalStatusSchema,
    createdAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export const TariffRemovalListSchema = Type.Array(TariffRemovalSchema, {
  maxItems: 100,
});

export const CampaignScopeSchema = Type.Union([
  Type.Literal("all"),
  Type.Literal("category"),
  Type.Literal("segment"),
]);
export const CampaignSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    name: Type.String({ minLength: 1, maxLength: 120 }),
    scope: CampaignScopeSchema,
    categoryId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    segmentId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    percentBasisPoints: Type.Integer({ minimum: 1, maximum: 10_000 }),
    startsOn: Type.String({ format: "date" }),
    endsOn: Type.String({ format: "date" }),
    isActive: Type.Boolean(),
    version: Type.Integer({ minimum: 1 }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export const CampaignListSchema = Type.Array(CampaignSchema, { maxItems: 500 });
export const CampaignSummarySchema = Type.Object(
  {
    total: Type.Integer({ minimum: 0 }),
    active: Type.Integer({ minimum: 0 }),
    future: Type.Integer({ minimum: 0 }),
    past: Type.Integer({ minimum: 0 }),
    inactive: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type CampaignSummary = Static<typeof CampaignSummarySchema>;
export const UpsertCampaignRequestSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 120 }),
    scope: CampaignScopeSchema,
    categoryId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    segmentId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    percentBasisPoints: Type.Integer({ minimum: 1, maximum: 10_000 }),
    startsOn: Type.String({ format: "date" }),
    endsOn: Type.String({ format: "date" }),
    isActive: Type.Optional(Type.Boolean()),
    expectedVersion: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  { additionalProperties: false },
);

export const PriceQuoteSchema = Type.Object(
  {
    itemId: Type.String({ format: "uuid" }),
    basePriceCents: Type.Integer({ minimum: 0 }),
    discountBasisPoints: Type.Integer({ minimum: 0, maximum: 10_000 }),
    discountCents: Type.Integer({ minimum: 0 }),
    finalPriceCents: Type.Integer({ minimum: 0 }),
    appliedCampaignId: Type.Union([
      Type.String({ format: "uuid" }),
      Type.Null(),
    ]),
    appliedCampaignName: Type.Union([
      Type.String({ minLength: 1, maxLength: 120 }),
      Type.Null(),
    ]),
    pricingRevision: Type.String({ pattern: "^[0-9]+$" }),
    revisionChanged: Type.Boolean(),
    validAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);

export type ErrorResponse = Static<typeof ErrorResponseSchema>;
export type HealthLive = Static<typeof HealthLiveSchema>;
export type HealthReady = Static<typeof HealthReadySchema>;
export type StaffRole = (typeof STAFF_ROLES)[number];
export type StaffCapability = (typeof STAFF_CAPABILITIES)[number];
export type StaffAccount = Static<typeof StaffAccountSchema>;
export type StaffList = Static<typeof StaffListSchema>;
export type AdminSessionActor = Static<typeof AdminSessionActorSchema>;
export type AdminSessionResponse = Static<typeof AdminSessionSchema>;
export type CurrentSession = Static<typeof CurrentSessionSchema>;
export type LoginChallenge = Static<typeof LoginChallengeSchema>;
export type PublicFirebaseConfig = Static<typeof PublicFirebaseConfigSchema>;
export type ActionSucceeded = Static<typeof ActionSucceededSchema>;
export type BulkSupplierIdsRequest = Static<
  typeof BulkSupplierIdsRequestSchema
>;
export type BulkSupplierDeleteResult = Static<
  typeof BulkSupplierDeleteResultSchema
>;
export type BulkSupplierDeletePreflight = Static<
  typeof BulkSupplierDeletePreflightSchema
>;
export type DonationConsent = Static<typeof DonationConsentSchema>;
export type Supplier = Static<typeof SupplierSchema>;
export type SupplierList = Static<typeof SupplierListSchema>;
export type SupplierSummary = Static<typeof SupplierSummarySchema>;
export type SupplierMutationList = Static<typeof SupplierMutationListSchema>;
export type SupplierDetail = Static<typeof SupplierDetailSchema>;
export type CreateSupplierRequest = Static<typeof CreateSupplierRequestSchema>;
export type UpdateSupplierRequest = Static<typeof UpdateSupplierRequestSchema>;
export type InventoryItem = Static<typeof InventoryItemSchema>;
export type RecentInventoryItem = Static<typeof InventoryRecentSchema>[number];
export type Classification = Static<typeof ClassificationSchema>;
export type InventoryList = Static<typeof InventoryListSchema>;
export type InventorySummary = Static<typeof InventorySummarySchema>;
export type InventoryDetail = Static<typeof InventoryDetailSchema>;
export type CreateInventoryItemRequest = Static<
  typeof CreateInventoryItemRequestSchema
>;
export type CreateInventoryBatchRequest = Static<
  typeof CreateInventoryBatchRequestSchema
>;
export type InventoryPhotoChangesRequest = Static<
  typeof InventoryPhotoChangesRequestSchema
>;
export type UpdateInventoryItemRequest = Static<
  typeof UpdateInventoryItemRequestSchema
>;
export type Tariff = Static<typeof TariffSchema>;
export type TariffRemoval = Static<typeof TariffRemovalSchema>;
export type CreateTariffRemoval = Static<typeof CreateTariffRemovalSchema>;
export type ResolveTariffRemoval = Static<typeof ResolveTariffRemovalSchema>;
export type Campaign = Static<typeof CampaignSchema>;
export type PriceQuote = Static<typeof PriceQuoteSchema>;
export type UpsertTariffRequest = Static<typeof UpsertTariffRequestSchema>;
export type UpsertCampaignRequest = Static<typeof UpsertCampaignRequestSchema>;
