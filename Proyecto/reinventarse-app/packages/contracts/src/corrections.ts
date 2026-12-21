import { Type, type Static } from "@sinclair/typebox";
import { ArsAmountSchema } from "./economics.js";

const uuid = Type.String({ format: "uuid" });
const method = Type.Union([Type.Literal("cash"), Type.Literal("transfer")]);
const fields = { reason: Type.String({ minLength: 1, maxLength: 500 }) };
const options = { additionalProperties: false };

export const CorrectionSchema = Type.Union([
  Type.Object(
    {
      ...fields,
      kind: Type.Literal("void"),
      saleId: uuid,
      duplicateOf: Type.Optional(uuid),
    },
    options,
  ),
  Type.Object(
    {
      ...fields,
      kind: Type.Literal("price"),
      lineId: uuid,
      tariffLabel: Type.String({ minLength: 1, maxLength: 80 }),
    },
    options,
  ),
  Type.Object(
    {
      ...fields,
      kind: Type.Literal("exchange"),
      lineId: uuid,
      code: Type.String({ pattern: "^[1-9][0-9]{0,18}$" }),
      inspected: Type.Literal(true),
      method: Type.Optional(method),
    },
    options,
  ),
  Type.Object(
    {
      ...fields,
      kind: Type.Literal("opening"),
      originId: uuid,
      amount: ArsAmountSchema,
      source: Type.String({ minLength: 1, maxLength: 96 }),
    },
    options,
  ),
  Type.Object(
    {
      ...fields,
      kind: Type.Literal("withdrawal"),
      withdrawalId: uuid,
      supplierId: uuid,
      amount: ArsAmountSchema,
      method,
    },
    options,
  ),
  Type.Object(
    {
      ...fields,
      kind: Type.Literal("cash"),
      movementId: uuid,
      amount: ArsAmountSchema,
      method,
      concept: Type.Optional(Type.String({ minLength: 1, maxLength: 240 })),
    },
    options,
  ),
]);
export type Correction = Static<typeof CorrectionSchema>;

export const CorrectionPreviewSchema = Type.Object({
  revision: Type.String({ pattern: "^[a-f0-9]{64}$" }),
  rows: Type.Array(
    Type.Object({
      label: Type.String(),
      before: Type.String(),
      after: Type.String(),
      monetary: Type.Boolean(),
    }),
  ),
});
export type CorrectionPreview = Static<typeof CorrectionPreviewSchema>;

export const ConfirmCorrectionSchema = Type.Object(
  {
    input: CorrectionSchema,
    revision: CorrectionPreviewSchema.properties.revision,
  },
  options,
);
export type ConfirmCorrection = Static<typeof ConfirmCorrectionSchema>;

export const CorrectionResultSchema = Type.Object({
  id: uuid,
  replacementSaleId: Type.Union([uuid, Type.Null()]),
});
export type CorrectionResult = Static<typeof CorrectionResultSchema>;

export const CorrectionHistorySchema = Type.Object({
  items: Type.Array(
    Type.Object({
      id: uuid,
      reason: Type.String(),
      actor: Type.String(),
      recordedAt: Type.String({ format: "date-time" }),
      kind: Type.String(),
      replacementSaleId: Type.Union([uuid, Type.Null()]),
      rows: CorrectionPreviewSchema.properties.rows,
    }),
  ),
  next: Type.Optional(Type.Union([uuid, Type.Null()])),
});
export type CorrectionHistory = Static<typeof CorrectionHistorySchema>;
