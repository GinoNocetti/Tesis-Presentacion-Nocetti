import { Type, type Static } from "@sinclair/typebox";

const count = Type.Integer({ minimum: 0 });
const money = Type.String({ pattern: "^[0-9]+\\.[0-9]{2}$" });
const uuid = Type.String({ format: "uuid" });
const date = Type.String({ format: "date" });
const timestamp = Type.String({ format: "date-time" });
const nullableText = Type.Union([Type.String(), Type.Null()]);

export const ManagementHomeSchema = Type.Object({
  asOf: timestamp,
  today: date,
  salesByDay: Type.Array(Type.Object({ day: date, amount: money, count }), {
    minItems: 30,
    maxItems: 30,
  }),
  inventory: Type.Object({
    available: count,
    withoutTariff: count,
    eligibleForDonation: count,
    withoutPhotos: count,
    unpublished: count,
  }),
  pendingOrders: count,
  withdrawable: Type.Union([
    Type.Object({ amount: money, suppliers: count }),
    Type.Null(),
  ]),
  recentSales: Type.Array(
    Type.Object({
      id: uuid,
      registeredAt: timestamp,
      total: money,
      origin: Type.Union([Type.Literal("in-person"), Type.Literal("order")]),
      garmentCount: count,
      supplierCount: count,
      item: Type.Union([
        Type.Object({
          name: Type.String(),
          size: nullableText,
          supplier: Type.String(),
          itemId: uuid,
          photoId: Type.Union([uuid, Type.Null()]),
        }),
        Type.Null(),
      ]),
    }),
    { maxItems: 5 },
  ),
});

export type ManagementHome = Static<typeof ManagementHomeSchema>;
