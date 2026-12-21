import { Type, type Static } from "@sinclair/typebox";
import { catalogCard } from "./catalog.js";

export const OrderItemLimit = 50;
export const OrderValidityDays = 14;
export const RecentOrderLimit = 20;
const orderDateTime = new Intl.DateTimeFormat("es-AR", {
  day: "2-digit",
  month: "2-digit",
  year: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "America/Argentina/Buenos_Aires",
});

export const formatOrderDateTime = (value: Date) => orderDateTime.format(value);
export const OrderAttemptSchema = Type.String({
  pattern:
    "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
});
export const OrderCodeSchema = Type.String({ pattern: "^P-[A-F0-9]{12}$" });
const itemCode = Type.String({ pattern: "^[1-9][0-9]{0,18}$" });
const centavos = Type.Integer({ minimum: 0 });
const revision = Type.String({ pattern: "^[a-f0-9]{64}$" });
const uuid = Type.String({ format: "uuid" });
const timestamp = Type.String({ format: "date-time" });

export const OrderCartRequestSchema = Type.Object(
  {
    codes: Type.Array(itemCode, {
      minItems: 1,
      maxItems: OrderItemLimit,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);

export const OrderCartSchema = Type.Object({
  items: Type.Array(
    Type.Object({
      ...catalogCard.properties,
      promotionName: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    }),
  ),
  unavailable: Type.Array(itemCode),
  totalCents: centavos,
  revision,
});

export const CreateOrderSchema = Type.Object(
  {
    ...OrderCartRequestSchema.properties,
    name: Type.String({ minLength: 1, maxLength: 120 }),
    email: Type.String({ format: "email", maxLength: 254 }),
    revision,
  },
  { additionalProperties: false },
);

export const OrderDniPattern = "^[0-9]{7,8}$";
export const CreateOrderRequestSchema = Type.Object(
  {
    ...CreateOrderSchema.properties,
    surname: Type.String({ minLength: 1, maxLength: 120 }),
    dni: Type.String({ pattern: OrderDniPattern }),
  },
  { additionalProperties: false },
);
const confirmationToken = Type.String({
  pattern: "^[a-f0-9-]{36}\\.[1-4]\\.[A-Za-z0-9_-]{43}$",
});
export const OrderConfirmationPreviewRequestSchema = Type.Object(
  { token: confirmationToken },
  { additionalProperties: false },
);
export const ConfirmOrderRequestSchema = Type.Object(
  { token: confirmationToken, revision },
  { additionalProperties: false },
);
export const OrderLookupRequestSchema = Type.Object(
  { code: OrderCodeSchema },
  { additionalProperties: false },
);
export const OrderDiscardReasonLimit = 500;
export const OrderDiscardRequestSchema = Type.Object(
  {
    reason: Type.String({
      minLength: 1,
      maxLength: OrderDiscardReasonLimit,
      pattern: "\\S",
    }),
  },
  { additionalProperties: false },
);
export const OrderMailStateSchema = Type.Union([
  Type.Literal("pending"),
  Type.Literal("accepted"),
  Type.Literal("failed"),
  Type.Literal("uncertain"),
]);

export const OrderStatusSchema = Type.Union([
  Type.Literal("pending"),
  Type.Literal("completed"),
  Type.Literal("partially_completed"),
  Type.Literal("discarded"),
  Type.Literal("expired"),
]);
const orderCount = Type.Integer({ minimum: 0 });
export const OrderSummarySchema = Type.Object(
  {
    total: orderCount,
    pending: orderCount,
    completed: orderCount,
    partiallyCompleted: orderCount,
    discarded: orderCount,
    expired: orderCount,
    nextExpiry: Type.Union([timestamp, Type.Null()]),
  },
  { additionalProperties: false },
);
export type OrderSummary = Static<typeof OrderSummarySchema>;

const filterInteger = Type.String({ pattern: "^(0|[1-9][0-9]{0,17})$" });
const filterDate = Type.String({
  format: "date",
  pattern: "^(?!0000)[0-9]{4}-",
});
export const OrderManagementQuerySchema = Type.Object(
  {
    code: Type.Optional(Type.String({ maxLength: 32 })),
    status: Type.Optional(OrderStatusSchema),
    after: Type.Optional(uuid),
    pageSize: Type.Optional(
      Type.Union([Type.Literal("10"), Type.Literal("25"), Type.Literal("50")]),
    ),
    from: Type.Optional(filterDate),
    to: Type.Optional(filterDate),
    amountOperator: Type.Optional(
      Type.Union([
        Type.Literal("gt"),
        Type.Literal("lt"),
        Type.Literal("eq"),
        Type.Literal("between"),
      ]),
    ),
    amountCents: Type.Optional(filterInteger),
    amountMaxCents: Type.Optional(filterInteger),
    quantityOperator: Type.Optional(
      Type.Union([
        Type.Literal("gte"),
        Type.Literal("lte"),
        Type.Literal("eq"),
        Type.Literal("between"),
      ]),
    ),
    quantity: Type.Optional(filterInteger),
    quantityMax: Type.Optional(filterInteger),
  },
  { additionalProperties: false },
);

export const OrderReceiptSchema = Type.Object({
  code: OrderCodeSchema,
  mail: OrderMailStateSchema,
  status: OrderStatusSchema,
  createdAt: timestamp,
  expiresAt: timestamp,
  quantity: Type.Integer({ minimum: 1, maximum: OrderItemLimit }),
  totalCents: centavos,
});

export const RecoveredOrderSchema = Type.Object({
  ...OrderReceiptSchema.properties,
  codes: OrderCartRequestSchema.properties.codes,
});

const confirmedRequest = Type.Object({
  state: Type.Literal("confirmed"),
  order: RecoveredOrderSchema,
});
export const OrderRequestStatusSchema = Type.Union([
  confirmedRequest,
  Type.Object({
    state: Type.Literal("awaiting_confirmation"),
    codes: OrderCartRequestSchema.properties.codes,
    expiresAt: timestamp,
    mail: OrderMailStateSchema,
    resendAt: timestamp,
    remainingResends: Type.Integer({ minimum: 0, maximum: 3 }),
  }),
]);
export const OrderConfirmationPreviewSchema = Type.Union([
  confirmedRequest,
  Type.Object({
    state: Type.Literal("review"),
    cart: OrderCartSchema,
    originalTotalCents: centavos,
    changed: Type.Boolean(),
    pricesChanged: Type.Boolean(),
    unavailableLines: Type.Array(
      Type.Object({ code: itemCode, name: Type.Union([Type.String(), Type.Null()]) }),
    ),
  }),
]);
export const PublicOrderDetailSchema = Type.Object({
  code: OrderCodeSchema,
  status: OrderStatusSchema,
  createdAt: timestamp,
  expiresAt: timestamp,
  totalCents: centavos,
  lines: Type.Array(
    Type.Object({
      code: itemCode,
      name: Type.String(),
      informedCents: centavos,
      available: Type.Boolean(),
      includedInSale: Type.Boolean(),
    }),
  ),
});

export const RecentOrdersRequestSchema = Type.Object(
  {
    attempts: Type.Array(Type.Union([OrderAttemptSchema, OrderCodeSchema]), {
      minItems: 1,
      maxItems: RecentOrderLimit,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);

const recentReceipt = Type.Object({
  ...OrderReceiptSchema.properties,
  mail: Type.Optional(OrderMailStateSchema),
});
export const RecentOrdersSchema = Type.Object({
  items: Type.Array(recentReceipt),
});

const summary = {
  id: uuid,
  code: OrderCodeSchema,
  name: Type.String(),
  status: OrderStatusSchema,
  createdAt: timestamp,
  expiresAt: timestamp,
  totalCents: centavos,
  quantity: Type.Integer({ minimum: 1, maximum: OrderItemLimit }),
  saleId: Type.Union([uuid, Type.Null()]),
  mail: OrderMailStateSchema,
};

export const OrdersPageSchema = Type.Object({
  items: Type.Array(Type.Object(summary)),
  next: Type.Union([uuid, Type.Null()]),
  total: Type.Integer({ minimum: 0 }),
});

export const OrderDetailSchema = Type.Object({
  ...summary,
  email: Type.String(),
  surname: Type.Union([Type.String(), Type.Null()]),
  dni: Type.Union([Type.String(), Type.Null()]),
  closedAt: Type.Union([timestamp, Type.Null()]),
  closedBy: Type.Union([Type.String(), Type.Null()]),
  discardReason: Type.Union([Type.String(), Type.Null()]),
  lines: Type.Array(
    Type.Object({
      code: itemCode,
      name: Type.String(),
      informedCents: centavos,
      includedInSale: Type.Boolean(),
      inventoryItemId: Type.Optional(uuid),
      current: Type.Union([
        Type.Object({
          baseCents: centavos,
          finalCents: centavos,
          campaign: Type.Union([Type.String(), Type.Null()]),
        }),
        Type.Null(),
      ]),
    }),
  ),
});

export type OrderCart = Static<typeof OrderCartSchema>;
export type CreateOrder = Static<typeof CreateOrderSchema>;
export type CreateOrderRequest = Static<typeof CreateOrderRequestSchema>;
export type OrderRequestStatus = Static<typeof OrderRequestStatusSchema>;
export type OrderConfirmationPreview = Static<
  typeof OrderConfirmationPreviewSchema
>;
export type PublicOrderDetail = Static<typeof PublicOrderDetailSchema>;
export type OrderReceipt = Static<typeof OrderReceiptSchema>;
export type RecentOrderReceipt = Static<typeof recentReceipt>;
export type RecoveredOrder = Static<typeof RecoveredOrderSchema>;
export type OrderMailState = Static<typeof OrderMailStateSchema>;
export type OrderStatus = Static<typeof OrderStatusSchema>;
export type OrderManagementQuery = Static<typeof OrderManagementQuerySchema>;
export type OrdersPage = Static<typeof OrdersPageSchema>;
export type OrderDetail = Static<typeof OrderDetailSchema>;
