import { type Static, Type } from "@sinclair/typebox";
import { ArsAmountSchema } from "./economics.js";
import {
  AccountBalanceSchema,
  AccountMovementsSchema,
  AccountStatementSchema,
  OriginApplicationsSchema,
  SaleDetailSchema,
} from "./sales.js";

const token = Type.String({ pattern: "^[A-Za-z0-9_-]{43}$" });
const email = Type.String({ format: "email", maxLength: 254 });
export const PortalEmailRequestSchema = Type.Union([
  Type.Object({ email }, { additionalProperties: false }),
  Type.Object(
    { invitation: token, email: Type.Optional(email) },
    { additionalProperties: false },
  ),
]);
export const PortalEmailStatusSchema = Type.Object({
  state: Type.Union([Type.Literal("waiting"), Type.Literal("expired")]),
  remaining: Type.Union([
    Type.Integer({ minimum: 0, maximum: 2 }),
    Type.Null(),
  ]),
  retryAfterSeconds: Type.Integer({ minimum: 0, maximum: 3600 }),
});
export type PortalEmailStatus = Static<typeof PortalEmailStatusSchema>;

export const PortalInvitationLinkSchema = Type.Object(
  { invitation: token, verification: Type.Optional(token) },
  { additionalProperties: false },
);
export const PortalInvitationLinkStatusSchema = Type.Union([
  Type.Object({
    state: Type.Literal("valid"),
    purpose: Type.Union([Type.Literal("invite"), Type.Literal("recover")]),
  }),
  ...(
    ["expired", "cancelled", "used", "unavailable", "superseded"] as const
  ).map((state) => Type.Object({ state: Type.Literal(state) })),
]);
export type PortalInvitationLinkStatus = Static<
  typeof PortalInvitationLinkStatusSchema
>;

const dateTime = Type.String({ format: "date-time" });
export const PortalPendingCommandSchema = Type.Object(
  { revision: Type.String({ pattern: "^[a-f0-9]{64}$" }) },
  { additionalProperties: false },
);
export const PortalInvitationInputSchema = Type.Union([
  Type.Object(
    {
      email,
      purpose: Type.Literal("invite"),
      useContactEmail: Type.Optional(Type.Literal(true)),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      email,
      purpose: Type.Literal("recover"),
      identityChecked: Type.Literal(true),
    },
    { additionalProperties: false },
  ),
]);
export type PortalInvitationInput = Static<typeof PortalInvitationInputSchema>;
export const PortalExchangeSchema = Type.Object(
  {
    idToken: Type.String({ minLength: 1, maxLength: 8192 }),
    invitation: Type.Optional(token),
    verification: Type.Optional(token),
  },
  { additionalProperties: false },
);
export const PortalSessionSchema = Type.Object({
  session: Type.Union([
    Type.Null(),
    Type.Object({ name: Type.String(), csrfToken: token }),
  ]),
  authMode: Type.Union([Type.Literal("firebase"), Type.Literal("local-test")]),
});
export type PortalSession = Static<typeof PortalSessionSchema>;
export const PortalStatusSchema = Type.Object({
  access: Type.Union([
    Type.Literal("unlinked"),
    Type.Literal("linked"),
    Type.Literal("disabled"),
  ]),
  pending: Type.Union([
    Type.Null(),
    Type.Literal("invite"),
    Type.Literal("recover"),
  ]),
  mail: Type.Union([
    Type.Literal("test"),
    Type.Literal("real"),
    Type.Literal("unavailable"),
  ]),
  contactEmail: Type.Union([Type.String(), Type.Null()]),
  linkedEmail: Type.Optional(email),
  pendingEmail: Type.Optional(email),
  pendingIssuedAt: Type.Optional(dateTime),
  pendingRevision: Type.Optional(
    PortalPendingCommandSchema.properties.revision,
  ),
  pendingExpiresAt: Type.Optional(dateTime),
  pendingResendAt: Type.Optional(dateTime),
  pendingExpired: Type.Boolean(),
});
export type PortalStatus = Static<typeof PortalStatusSchema>;

const publicOrigin = Type.Omit(AccountBalanceSchema.properties.origins.items, [
  "saleId",
  "itemId",
  "corrections",
]);
export const PortalBalanceSchema = Type.Object({
  ...Type.Pick(AccountBalanceSchema, [
    "balance",
    "eligible",
    "waiting",
    "power",
    "next",
  ]).properties,
  origins: Type.Array(publicOrigin),
});
export const PortalMovementsSchema = Type.Object({
  next: AccountMovementsSchema.properties.next,
  items: Type.Array(
    Type.Pick(AccountMovementsSchema.properties.items.items, [
      "id",
      "at",
      "originId",
      "originKind",
      "code",
      "kind",
      "product",
      "amount",
      "benefit",
      "resultingBalance",
      "corrected",
    ]),
  ),
});
export const PortalCreditSchema = Type.Object({
  ...Type.Omit(AccountStatementSchema.properties.origins.items, [
    "saleId",
    "itemId",
    "corrections",
  ]).properties,
  corrected: Type.Boolean(),
  reversed: Type.Boolean(),
});
export const PortalStatementSchema = Type.Object({
  ...Type.Pick(AccountStatementSchema, ["next", "reconciled"]).properties,
  page: Type.Integer({ minimum: 1 }),
  total: Type.Integer({ minimum: 0 }),
  origins: Type.Array(PortalCreditSchema),
});
export const PortalStatementQuerySchema = Type.Object(
  {
    after: Type.Optional(Type.String({ format: "uuid" })),
    view: Type.Optional(
      Type.Union([
        Type.Literal("pending"),
        Type.Literal("spent"),
        Type.Literal("all"),
      ]),
    ),
    page: Type.Optional(Type.String({ pattern: "^[1-9][0-9]{0,7}$" })),
    pageSize: Type.Optional(
      Type.Union([Type.Literal("10"), Type.Literal("25"), Type.Literal("50")]),
    ),
  },
  { additionalProperties: false },
);
export type PortalStatementQuery = Static<typeof PortalStatementQuerySchema>;
export const PortalApplicationsSchema = Type.Object({
  ...Type.Pick(OriginApplicationsSchema, ["next", "reconciled"]).properties,
  items: Type.Array(
    Type.Object({
      ...Type.Pick(OriginApplicationsSchema.properties.items.items, [
        "id",
        "at",
        "debit",
        "benefit",
      ]).properties,
      kind: Type.Union([Type.Literal("purchase"), Type.Literal("withdrawal")]),
    }),
  ),
});

export type PortalBalance = Static<typeof PortalBalanceSchema>;
export type PortalCredit = Static<typeof PortalCreditSchema>;
export type PortalMovements = Static<typeof PortalMovementsSchema>;
export const portalMovementLabels = {
  opening: "Saldo anterior",
  credit: "Dinero de una venta",
  purchase: "Saldo utilizado en una compra",
  withdrawal: "Retiro de dinero",
} satisfies Record<PortalMovements["items"][number]["kind"], string>;
export type PortalStatement = Static<typeof PortalStatementSchema>;
export type PortalApplications = Static<typeof PortalApplicationsSchema>;

export const PortalOperationSchema = Type.Object({
  reference: Type.String(),
  kind: Type.Union([Type.Literal("purchase"), Type.Literal("withdrawal")]),
  purchasedProducts: Type.Array(Type.String()),
  at: OriginApplicationsSchema.properties.items.items.properties.at,
  debit: AccountMovementsSchema.properties.items.items.properties.amount,
  benefit: AccountBalanceSchema.properties.balance,
  next: OriginApplicationsSchema.properties.next,
  items: Type.Array(
    Type.Object({
      ...Type.Pick(publicOrigin, ["id", "code", "product"]).properties,
      debit: ArsAmountSchema,
      benefit: ArsAmountSchema,
    }),
  ),
});
export type PortalOperation = Static<typeof PortalOperationSchema>;

export const PortalPurchaseReceiptSchema = Type.Object({
  ...Type.Pick(SaleDetailSchema, [
    "registeredAt",
    "method",
    "total",
    "debit",
    "benefit",
    "external",
  ]).properties,
  reference: Type.String(),
  items: Type.Array(
    Type.Object({
      code: Type.String(),
      product: Type.Union([Type.String(), Type.Null()]),
      price: ArsAmountSchema,
    }),
  ),
});
export type PortalPurchaseReceipt = Static<typeof PortalPurchaseReceiptSchema>;

export const PortalRevisionsSchema = Type.Object({
  next: OriginApplicationsSchema.properties.next,
  items: Type.Array(
    Type.Object({
      ...Type.Pick(OriginApplicationsSchema.properties.items.items, [
        "id",
        "at",
      ]).properties,
      before: Type.Union([ArsAmountSchema, Type.Null()]),
      after: Type.Union([ArsAmountSchema, Type.Null()]),
    }),
  ),
});
export type PortalRevisions = Static<typeof PortalRevisionsSchema>;
