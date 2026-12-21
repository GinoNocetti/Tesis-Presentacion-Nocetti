import { Type, type Static } from "@sinclair/typebox";
import { ArsAmountSchema, CreditOriginKindSchema } from "./economics.js";

const uuid = Type.String({ format: "uuid" });
const instant = Type.String({ format: "date-time" });
const note = Type.String({ minLength: 1, maxLength: 240 });
const closed = { additionalProperties: false } as const;
export const CashMethodSchema = Type.Union([
  Type.Literal("cash"),
  Type.Literal("transfer"),
]);
const value = { amount: ArsAmountSchema, method: CashMethodSchema };
export const PrepareWithdrawalSchema = Type.Object(value, closed);
export type PrepareWithdrawal = Static<typeof PrepareWithdrawalSchema>;
export const ResolveWithdrawalSchema = Type.Object(
  {
    decision: Type.Union([
      Type.Literal("delivered"),
      Type.Literal("not-delivered"),
      Type.Literal("uncertain"),
      Type.Literal("contradiction"),
    ]),
    note: Type.Optional(note),
  },
  closed,
);
export type ResolveWithdrawal = Static<typeof ResolveWithdrawalSchema>;
const withdrawalSummary = {
  id: uuid,
  supplierId: uuid,
  supplierName: Type.String(),
  ...value,
  status: Type.Union([
    Type.Literal("protected"),
    Type.Literal("uncertain"),
    Type.Literal("confirmed"),
    Type.Literal("cancelled"),
  ]),
  preparedAt: instant,
  deliveryUntil: instant,
  resolvedAt: Type.Union([instant, Type.Null()]),
  holderCorrected: Type.Optional(Type.Boolean()),
};
export const WithdrawalListSchema = Type.Object({
  items: Type.Array(Type.Object(withdrawalSummary)),
});
export type WithdrawalList = Static<typeof WithdrawalListSchema>;
export const WithdrawalSchema = Type.Object({
  ...withdrawalSummary,
  mayDeliver: Type.Boolean(),
  resolution: Type.Optional(
    Type.Object({
      actorName: Type.Union([Type.String(), Type.Null()]),
      note: Type.Union([Type.String(), Type.Null()]),
    }),
  ),
  applications: Type.Array(
    Type.Object({
      originId: uuid,
      originKind: Type.Optional(CreditOriginKindSchema),
      amount: ArsAmountSchema,
      code: Type.Optional(Type.Union([Type.String(), Type.Null()])),
      product: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    }),
  ),
});
export type Withdrawal = Static<typeof WithdrawalSchema>;

export const DirectCashSchema = Type.Union([
  Type.Object(
    { kind: Type.Literal("expense"), ...value, concept: note },
    closed,
  ),
  Type.Object(
    { kind: Type.Literal("contribution"), ...value, partnerId: uuid },
    closed,
  ),
  Type.Object(
    { kind: Type.Literal("partner-payout"), ...value, partnerId: uuid },
    closed,
  ),
  Type.Object(
    {
      kind: Type.Literal("internal-transfer"),
      ...value,
      destination: CashMethodSchema,
    },
    closed,
  ),
]);
export type DirectCash = Static<typeof DirectCashSchema>;
export const CashOperationResultSchema = Type.Object({
  id: uuid,
  at: instant,
  operation: DirectCashSchema,
});
export type CashOperationResult = Static<typeof CashOperationResultSchema>;
export const CashPartnersSchema = Type.Object({
  items: Type.Array(Type.Object({ id: uuid, name: Type.String() })),
});
export type CashPartners = Static<typeof CashPartnersSchema>;
