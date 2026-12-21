import { Type, type Static } from "@sinclair/typebox";

export const ArsAmountSchema = Type.String({
  pattern: "^(0|[1-9][0-9]{0,15})\\.[0-9]{2}$",
});
export const CreditOriginKindSchema = Type.Union([
  Type.Literal("sale"),
  Type.Literal("opening"),
]);
export type CreditOriginKind = Static<typeof CreditOriginKindSchema>;
const BasisPoints = Type.Integer({ minimum: 0, maximum: 10_000 });
const Version = Type.Integer({ minimum: 1, maximum: 2_147_483_647 });

export const EconomicSharesSchema = Type.Object(
  {
    monetaryBusinessBps: BasisPoints,
    monetarySupplierBps: BasisPoints,
    reinvestmentBusinessBps: BasisPoints,
    reinvestmentSupplierBps: BasisPoints,
  },
  { additionalProperties: false },
);
export const ChangeEconomicConditionsSchema = Type.Object(
  { ...EconomicSharesSchema.properties, expectedVersion: Version },
  { additionalProperties: false },
);
export const EconomicConditionsSchema = Type.Object(
  {
    ...EconomicSharesSchema.properties,
    version: Version,
    effectiveAt: Type.String({ format: "date-time" }),
    algorithm: Type.Literal("f00-budget-v2"),
  },
  { additionalProperties: false },
);
export const OpeningAmountsSchema = Type.Object(
  { cash: ArsAmountSchema, transfer: ArsAmountSchema },
  { additionalProperties: false },
);
export const OpeningFundSchema = Type.Object(
  {
    ...OpeningAmountsSchema.properties,
    total: ArsAmountSchema,
    recordedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export const OpeningFundStatusSchema = Type.Object(
  { fund: Type.Union([OpeningFundSchema, Type.Null()]) },
  { additionalProperties: false },
);
export type EconomicShares = Static<typeof EconomicSharesSchema>;
export type ChangeEconomicConditions = Static<
  typeof ChangeEconomicConditionsSchema
>;
export type EconomicConditions = Static<typeof EconomicConditionsSchema>;
export type OpeningAmounts = Static<typeof OpeningAmountsSchema>;
export type OpeningFund = Static<typeof OpeningFundSchema>;
export type OpeningFundStatus = Static<typeof OpeningFundStatusSchema>;
