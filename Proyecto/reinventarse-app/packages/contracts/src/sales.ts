import { Type, type Static } from "@sinclair/typebox";
import { ArsAmountSchema, CreditOriginKindSchema } from "./economics.js";

const uuid = Type.String({ format: "uuid" });
const timestamp = Type.String({ format: "date-time" });
const text = Type.String();
const nullableText = Type.Union([text, Type.Null()]);
const nullableId = Type.Union([uuid, Type.Null()]);
const totalAmount = Type.String({ pattern: "^-?[0-9]+\\.[0-9]{2}$" });
const count = Type.Integer({ minimum: 0 });
const method = Type.Union([Type.Literal("cash"), Type.Literal("transfer")]);
const paymentMethod = Type.Union([method, Type.Null()]);
const amountOperator = Type.Union([
  Type.Literal("gt"),
  Type.Literal("lt"),
  Type.Literal("eq"),
]);
const creditReference = {
  originId: uuid,
  supplierId: uuid,
  originKind: CreditOriginKindSchema,
};
export const SaleHistoryEventSchema = Type.Union([
  Type.Literal("void"),
  Type.Literal("price"),
  Type.Literal("exchange"),
  Type.Literal("replacement"),
  Type.Literal("blocked"),
]);
export const SaleHistoryQuerySchema = Type.Object(
  {
    after: Type.Optional(uuid),
    pageSize: Type.Optional(Type.String({ pattern: "^(?:[1-9][0-9]?|100)$" })),
    q: Type.Optional(Type.String({ maxLength: 100 })),
    from: Type.Optional(Type.String({ format: "date" })),
    to: Type.Optional(Type.String({ format: "date" })),
    minimumAmount: Type.Optional(ArsAmountSchema),
    maximumAmount: Type.Optional(ArsAmountSchema),
    amountOperator: Type.Optional(amountOperator),
    amount: Type.Optional(ArsAmountSchema),
    method: Type.Optional(Type.Union([method, Type.Literal("balance")])),
    status: Type.Optional(
      Type.Union([Type.Literal("active"), Type.Literal("inactive")]),
    ),
    event: Type.Optional(SaleHistoryEventSchema),
  },
  { additionalProperties: false },
);
export type SaleHistoryQuery = Static<typeof SaleHistoryQuerySchema>;
const fundingSelection = Type.Union([
  Type.Object(
    { kind: Type.Literal("external") },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal("price"), supplierId: uuid },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal("balance"),
      supplierId: uuid,
      amount: ArsAmountSchema,
    },
    { additionalProperties: false },
  ),
]);
const requestFields = {
  codes: Type.Array(Type.String({ minLength: 1, maxLength: 32 }), {
    minItems: 1,
    maxItems: 50,
    uniqueItems: true,
  }),
  funding: fundingSelection,
  orderId: Type.Optional(uuid),
};
export const SaleQuoteRequestSchema = Type.Object(requestFields, {
  additionalProperties: false,
});
export const ConfirmSaleRequestSchema = Type.Object(
  {
    ...requestFields,
    revision: Type.String({ pattern: "^[a-f0-9]{64}$" }),
    external: Type.Object(
      { amount: ArsAmountSchema, method: paymentMethod },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);

const paymentAmounts = {
  total: totalAmount,
  debit: totalAmount,
  benefit: totalAmount,
  external: totalAmount,
};
const quotedLine = {
  itemId: uuid,
  code: text,
  product: nullableText,
  supplier: text,
  base: ArsAmountSchema,
  discountBps: Type.Integer(),
  campaign: nullableText,
  price: ArsAmountSchema,
};
export const SaleQuoteSchema = Type.Object({
  ...paymentAmounts,
  lines: Type.Array(Type.Object(quotedLine)),
  revision: text,
  suggestedBalance: Type.Optional(
    Type.Object({ debit: ArsAmountSchema, benefit: ArsAmountSchema }),
  ),
});
const saleSummary = {
  ...paymentAmounts,
  id: uuid,
  registeredAt: timestamp,
  actor: text,
  method: paymentMethod,
  buyer: nullableText,
  events: Type.Optional(Type.Array(SaleHistoryEventSchema)),
};
export const SaleDetailSchema = Type.Object({
  ...saleSummary,
  conditionsVersion: Type.Integer(),
  balanceApplications: Type.Optional(
    Type.Array(
      Type.Object({
        ...creditReference,
        debit: ArsAmountSchema,
        benefit: ArsAmountSchema,
      }),
    ),
  ),
  exchangeOrigin: Type.Optional(
    Type.Object({
      saleId: uuid,
      code: nullableText,
      product: nullableText,
      supplier: nullableText,
      newCash: ArsAmountSchema,
    }),
  ),
  lines: Type.Array(
    Type.Object({
      ...quotedLine,
      id: uuid,
      credit: Type.Optional(Type.Object(creditReference)),
      category: nullableText,
      credited: ArsAmountSchema,
      historicalCredit: Type.Optional(ArsAmountSchema),
      business: ArsAmountSchema,
      external: ArsAmountSchema,
      active: Type.Boolean(),
      applications: Type.Array(
        Type.Object({
          originId: uuid,
          supplierId: Type.Optional(uuid),
          originKind: Type.Optional(CreditOriginKindSchema),
          debit: ArsAmountSchema,
          benefit: ArsAmountSchema,
        }),
      ),
    }),
  ),
});
export const SaleListSchema = Type.Object({
  items: Type.Array(Type.Object(saleSummary)),
  next: nullableText,
  total: Type.Integer({ minimum: 0 }),
});
export const SaleHistorySummarySchema = Type.Object(
  {
    sales: count,
    garments: count,
    amount: totalAmount,
    cash: count,
    transfer: count,
    balance: count,
    mixed: count,
  },
  { additionalProperties: false },
);
export type SaleHistorySummary = Static<typeof SaleHistorySummarySchema>;

export const SaleInventoryListSchema = Type.Object({
  items: Type.Array(
    Type.Object({
      code: text,
      product: nullableText,
      supplier: text,
      supplierId: uuid,
      price: Type.Union([ArsAmountSchema, Type.Null()]),
      thumbnail: Type.Optional(text),
    }),
  ),
  total: Type.Integer({ minimum: 0 }),
});
export const SaleBuyerBalanceSchema = Type.Object({
  protectedByWithdrawal: Type.Optional(Type.Boolean()),
  balance: totalAmount,
  power: totalAmount,
});
export const EconomicSupplierSchema = Type.Object({
  id: uuid,
  name: text,
  archived: Type.Boolean(),
  reference: text,
  contactHint: Type.Optional(nullableText),
  createdAt: Type.Optional(timestamp),
});
export type EconomicSupplier = Static<typeof EconomicSupplierSchema>;
export const EconomicSupplierListSchema = Type.Object({
  items: Type.Array(EconomicSupplierSchema),
  next: nullableText,
});

const accountAmounts = {
  balance: totalAmount,
  eligible: totalAmount,
  waiting: totalAmount,
  power: totalAmount,
};
const origin = {
  id: uuid,
  saleId: nullableId,
  code: nullableText,
  itemId: Type.Optional(nullableId),
  product: Type.Optional(nullableText),
  corrections: Type.Optional(Type.Array(Type.String())),
  creditedAt: timestamp,
  withdrawalAt: Type.Union([timestamp, Type.Null()]),
  initial: ArsAmountSchema,
  remaining: ArsAmountSchema,
};
export const AccountBalanceSchema = Type.Object({
  ...accountAmounts,
  total: Type.Integer({ minimum: 0 }),
  powerBreakdown: Type.Optional(
    Type.Object({
      withoutBenefit: totalAmount,
      withBenefit: totalAmount,
      potentialBenefit: totalAmount,
    }),
  ),
  origins: Type.Array(Type.Object({ ...origin, eligible: Type.Boolean() })),
  next: nullableText,
});
export const SimulationRequestSchema = Type.Object(
  {
    mode: Type.Union([Type.Literal("price"), Type.Literal("balance")]),
    amount: ArsAmountSchema,
  },
  { additionalProperties: false },
);
export const SimulationSchema = Type.Object({
  ...accountAmounts,
  ...paymentAmounts,
  remaining: totalAmount,
  remainingPower: totalAmount,
});
const application = {
  id: uuid,
  saleId: nullableId,
  withdrawalId: nullableId,
  at: timestamp,
  debit: ArsAmountSchema,
  benefit: ArsAmountSchema,
};
const statementOrigin = {
  ...origin,
  purchased: ArsAmountSchema,
  withdrawn: ArsAmountSchema,
  benefit: ArsAmountSchema,
  reconciled: Type.Boolean(),
};
const creditEconomics = Type.Optional(
  Type.Object({
    original: Type.Union([ArsAmountSchema, Type.Null()]),
    used: Type.Union([ArsAmountSchema, Type.Null()]),
    reversal: Type.Union([
      Type.Null(),
      Type.Object({
        kind: Type.Union([
          Type.Literal("void"),
          Type.Literal("exchange"),
          Type.Literal("unknown"),
        ]),
        amount: Type.Union([ArsAmountSchema, Type.Null()]),
        replacementSaleId: nullableId,
      }),
    ]),
  }),
);
export const AccountStatementSchema = Type.Object({
  origins: Type.Array(Type.Object(statementOrigin)),
  next: nullableText,
  reconciled: Type.Boolean(),
});
export const AccountCreditSchema = Type.Object({
  ...statementOrigin,
  economics: creditEconomics,
  supplierName: Type.String(),
  eligible: Type.Boolean(),
  saleLineId: nullableId,
  saleLineActive: Type.Optional(Type.Union([Type.Boolean(), Type.Null()])),
});
export type AccountCredit = Static<typeof AccountCreditSchema>;
export const OriginApplicationsSchema = Type.Object({
  items: Type.Array(Type.Object(application)),
  next: nullableText,
  reconciled: Type.Boolean(),
});
const accountMovementKind = Type.Union([
  Type.Literal("opening"),
  Type.Literal("credit"),
  Type.Literal("purchase"),
  Type.Literal("withdrawal"),
]);
export const AccountMovementQuerySchema = Type.Object(
  {
    after: Type.Optional(uuid),
    q: Type.Optional(Type.String({ maxLength: 100 })),
    kind: Type.Optional(accountMovementKind),
    correction: Type.Optional(
      Type.Union([
        Type.Literal("applied"),
        Type.Literal("pending"),
        Type.Literal("none"),
      ]),
    ),
    amountOperator: Type.Optional(amountOperator),
    amount: Type.Optional(ArsAmountSchema),
    from: Type.Optional(Type.String({ format: "date" })),
    to: Type.Optional(Type.String({ format: "date" })),
    pageSize: Type.Optional(
      Type.Union([Type.Literal("10"), Type.Literal("25"), Type.Literal("50")]),
    ),
  },
  { additionalProperties: false },
);
export type AccountMovementQuery = Static<typeof AccountMovementQuerySchema>;
export const AccountMovementSummarySchema = Type.Object(
  {
    movements: count,
    saleCredits: totalAmount,
    openingCredits: totalAmount,
    credited: totalAmount,
    debited: totalAmount,
    benefit: totalAmount,
    covered: totalAmount,
    withdrawals: totalAmount,
  },
  { additionalProperties: false },
);
export type AccountMovementSummary = Static<
  typeof AccountMovementSummarySchema
>;

const statementCreditStatus = Type.Union([
  Type.Literal("active"),
  Type.Literal("spent"),
  Type.Literal("reversed"),
  Type.Literal("incomplete"),
]);
export const AccountStatementQuerySchema = Type.Composite(
  [
    Type.Pick(AccountMovementQuerySchema, [
      "after",
      "q",
      "correction",
      "amountOperator",
      "amount",
      "from",
      "to",
      "pageSize",
    ]),
    Type.Object({
      supplierId: Type.Optional(uuid),
      origin: Type.Optional(
        Type.Union([Type.Literal("opening"), Type.Literal("sale")]),
      ),
      status: Type.Optional(statementCreditStatus),
    }),
  ],
  { additionalProperties: false },
);
export type AccountStatementQuery = Static<typeof AccountStatementQuerySchema>;
export const AccountStatementSummarySchema = Type.Object(
  {
    suppliersWithBalance: count,
    suppliersWithoutBalance: count,
    active: count,
    spent: count,
    reversed: count,
    incomplete: count,
    outstanding: Type.Union([totalAmount, Type.Null()]),
    withdrawable: Type.Union([totalAmount, Type.Null()]),
    waiting: Type.Union([totalAmount, Type.Null()]),
  },
  { additionalProperties: false },
);
export type AccountStatementSummary = Static<
  typeof AccountStatementSummarySchema
>;
export const AccountStatementListSchema = Type.Object({
  origins: Type.Array(
    Type.Object({
      ...statementOrigin,
      economics: creditEconomics,
      supplierId: uuid,
      supplierName: text,
      saleLineId: nullableId,
      status: statementCreditStatus,
      appliedCorrections: Type.Integer({ minimum: 0 }),
      pendingCorrections: Type.Integer({ minimum: 0 }),
      applications: Type.Array(Type.Object(application)),
      applicationCount: Type.Integer({ minimum: 0 }),
    }),
  ),
  next: nullableText,
  reconciled: Type.Boolean(),
});
export type AccountStatementList = Static<typeof AccountStatementListSchema>;
export const AccountMovementsSchema = Type.Object({
  items: Type.Array(
    Type.Object({
      id: uuid,
      at: timestamp,
      originId: nullableId,
      originKind: Type.Optional(CreditOriginKindSchema),
      saleId: nullableId,
      withdrawalId: nullableId,
      code: nullableText,
      kind: accountMovementKind,
      product: Type.Optional(nullableText),
      amount: totalAmount,
      benefit: ArsAmountSchema,
      resultingBalance: Type.Optional(totalAmount),
      supplierId: Type.Optional(uuid),
      supplierName: Type.Optional(Type.String()),
      corrected: Type.Optional(Type.Boolean()),
      pendingCorrection: Type.Optional(Type.Boolean()),
    }),
  ),
  next: nullableText,
});
export const recentAccountMovementsLimit = 10;
export const RecentAccountMovementsSchema = Type.Object({
  items: Type.Array(
    Type.Object({
      id: uuid,
      at: timestamp,
      supplierName: Type.String(),
      kind: accountMovementKind,
      amount: totalAmount,
    }),
    { maxItems: recentAccountMovementsLimit },
  ),
});
export const CashMovementKindSchema = Type.Union([
  Type.Literal("sale"),
  Type.Literal("withdrawal"),
  Type.Literal("expense"),
  Type.Literal("contribution"),
  Type.Literal("partner-payout"),
  Type.Literal("internal-transfer"),
]);
export type CashMovementKind = Static<typeof CashMovementKindSchema>;
const cashFlow = Type.Object(
  { total: totalAmount, cash: totalAmount, transfer: totalAmount },
  { additionalProperties: false },
);
export const CashMovementSummarySchema = Type.Object(
  {
    movements: count,
    income: cashFlow,
    expense: cashFlow,
    difference: totalAmount,
  },
  { additionalProperties: false },
);
export type CashMovementSummary = Static<typeof CashMovementSummarySchema>;

export const CashPositionSchema = Type.Object({
  openingPending: Type.Boolean(),
  openingCash: Type.Optional(totalAmount),
  openingTransfer: Type.Optional(totalAmount),
  cashIn: Type.Optional(totalAmount),
  cashOut: Type.Optional(totalAmount),
  operationsAvailable: Type.Optional(Type.Boolean()),
  cash: totalAmount,
  transfer: totalAmount,
  total: totalAmount,
  obligations: totalAmount,
  eligible: totalAmount,
  waiting: totalAmount,
  afterObligations: Type.Union([totalAmount, Type.Null()]),
  items: Type.Array(
    Type.Object({
      id: uuid,
      at: timestamp,
      saleId: nullableId,
      withdrawalId: Type.Optional(nullableId),
      kind: Type.Optional(CashMovementKindSchema),
      destination: Type.Optional(Type.Union([method, Type.Null()])),
      concept: Type.Optional(nullableText),
      partnerName: Type.Optional(nullableText),
      actorName: Type.Optional(nullableText),
      corrections: Type.Optional(Type.Array(Type.String())),
      method,
      amount: totalAmount,
    }),
  ),
  next: nullableText,
});

export type SaleQuoteRequest = Static<typeof SaleQuoteRequestSchema>;
export type ConfirmSaleRequest = Static<typeof ConfirmSaleRequestSchema>;
export type SaleQuote = Static<typeof SaleQuoteSchema>;
export type SaleDetail = Static<typeof SaleDetailSchema>;
export type SaleList = Static<typeof SaleListSchema>;
export type SaleInventoryList = Static<typeof SaleInventoryListSchema>;
export type SaleBuyerBalance = Static<typeof SaleBuyerBalanceSchema>;
export type EconomicSupplierList = Static<typeof EconomicSupplierListSchema>;
export type AccountBalance = Static<typeof AccountBalanceSchema>;
export type SimulationRequest = Static<typeof SimulationRequestSchema>;
export type Simulation = Static<typeof SimulationSchema>;
export type AccountStatement = Static<typeof AccountStatementSchema>;
export type OriginApplications = Static<typeof OriginApplicationsSchema>;
export type AccountMovements = Static<typeof AccountMovementsSchema>;
export type RecentAccountMovements = Static<
  typeof RecentAccountMovementsSchema
>;
export type CashPosition = Static<typeof CashPositionSchema>;
