import { Type, type Static, type TSchema } from "@sinclair/typebox";

const date = Type.String({
  format: "date",
  pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
});
const uuid = Type.String({ format: "uuid" });
const text = Type.String();
const amount = Type.String({ pattern: "^-?[0-9]+[.][0-9]{2}$" });
const count = Type.Integer({ minimum: 0 });
const method = Type.Union([Type.Literal("cash"), Type.Literal("transfer")]);
const unit = Type.Union([
  Type.Literal("day"),
  Type.Literal("week"),
  Type.Literal("month"),
  Type.Literal("year"),
  Type.Literal("custom"),
]);
const nullable = <T extends TSchema>(schema: T) =>
  Type.Union([schema, Type.Null()]);
const queryOptions = { additionalProperties: false };

const periodsQuery = {
  unit: Type.Optional(unit),
  from: date,
  to: Type.Optional(date),
  compareFrom: Type.Optional(date),
  compareTo: Type.Optional(date),
};
const supplierQuery = { supplierId: Type.Optional(uuid) };
const salesFilters = {
  ...supplierQuery,
  category: Type.Optional(
    Type.String({
      maxLength: 200,
      pattern: "^(category:.+|unclassified)$",
    }),
  ),
  payment: Type.Optional(Type.Union([method, Type.Literal("balance")])),
};
const cashFilters = { method: Type.Optional(method) };
const inventoryFilters = {
  status: Type.Optional(
    Type.Union([
      Type.Literal("available"),
      Type.Literal("returned"),
      Type.Literal("donated"),
      Type.Literal("sold"),
    ]),
  ),
  categoryId: Type.Optional(uuid),
  subcategoryId: Type.Optional(uuid),
  segmentId: Type.Optional(uuid),
  age: Type.Optional(
    Type.Union([
      Type.Literal("unknown"),
      Type.Literal("upToTwoYears"),
      Type.Literal("overTwoYears"),
    ]),
  ),
};
export const salesQuery = Type.Object(
  { ...periodsQuery, ...salesFilters },
  queryOptions,
);
export const cashQuery = Type.Object(
  { ...periodsQuery, ...cashFilters },
  queryOptions,
);
export const balanceUsesQuery = Type.Object(
  { ...periodsQuery, ...supplierQuery },
  queryOptions,
);
export const obligationsQuery = Type.Object(supplierQuery, queryOptions);
export const inventoryQuery = Type.Object(inventoryFilters, queryOptions);

const period = Type.Object({
  unit,
  from: date,
  to: date,
  fromInclusive: Type.String({ format: "date-time" }),
  toExclusive: Type.String({ format: "date-time" }),
});
const periods = Type.Object({ first: period, second: Type.Optional(period) });
const pair = <T extends TSchema, D extends TSchema>(
  result: T,
  difference: D,
) => ({
  periods,
  first: result,
  second: nullable(result),
  difference: nullable(difference),
});

export function reportResponse<T extends TSchema>(
  data: T,
  scope: "socia" | "inventory" | "cash",
) {
  return Type.Object({
    snapshot: Type.Object({
      at: Type.String({ format: "date-time" }),
      revision: text,
      source: Type.Literal("postgresql"),
      currency: Type.Literal("ARS"),
      zone: Type.Literal("America/Argentina/Cordoba"),
    }),
    scope: Type.Literal(scope),
    data,
  });
}

const grain = Type.Union([
  Type.Literal("day"),
  Type.Literal("week"),
  Type.Literal("month"),
  Type.Literal("year"),
]);
const timeline = <T extends TSchema>(values: T) =>
  Type.Object({
    grain,
    points: Type.Array(Type.Intersect([Type.Object({ on: date }), values])),
  });

const salesMetrics = Type.Object({
  sales: count,
  units: count,
  sold: amount,
  balanceUsed: amount,
  benefit: amount,
  cashAllocated: amount,
  transferAllocated: amount,
  commercialDifference: amount,
});
const salesClassification = Type.Array(
  Type.Object({
    key: text,
    label: nullable(text),
    units: count,
    sold: amount,
  }),
);
const salesPeriod = Type.Object({
  timeline: Type.Optional(
    timeline(Type.Object({ sold: amount, units: count, sales: count })),
  ),
  total: salesMetrics,
  categories: salesClassification,
  subcategories: Type.Optional(salesClassification),
  segments: Type.Optional(salesClassification),
  categoryKeysByAmount: Type.Array(text),
  suppliers: Type.Array(
    Type.Object({ id: uuid, label: text, units: count, sold: amount }),
  ),
});
export const salesResponse = reportResponse(
  Type.Object({
    filters: Type.Object(salesFilters),
    ...pair(
      salesPeriod,
      Type.Object({
        sold: amount,
        units: Type.Integer(),
        sales: Type.Integer(),
      }),
    ),
  }),
  "socia",
);

export const inventoryResponse = reportResponse(
  Type.Object({
    filters: Type.Object(inventoryFilters),
    on: date,
    units: count,
    availableUnits: count,
    availableAge: Type.Optional(
      Type.Array(Type.Object({ key: text, units: count })),
    ),
    groups: Type.Array(
      Type.Object({
        dimension: text,
        key: nullable(text),
        label: nullable(text),
        units: count,
      }),
    ),
  }),
  "inventory",
);

const knownDebt = {
  knownObligations: amount,
  eligible: amount,
  waiting: amount,
};
const flow = {
  incoming: amount,
  outgoing: amount,
  transferredIn: amount,
  transferredOut: amount,
  net: amount,
};
const cashPeriod = Type.Object({
  ...flow,
  timeline: Type.Optional(
    timeline(Type.Object({ incoming: amount, outgoing: amount })),
  ),
  groups: Type.Array(Type.Object({ kind: text, method, ...flow })),
});
export const cashResponse = reportResponse(
  Type.Object({
    filters: Type.Object(cashFilters),
    position: Type.Object({
      openingCash: nullable(amount),
      openingTransfer: nullable(amount),
      cash: amount,
      transfer: amount,
      registered: amount,
      cashIn: amount,
      cashOut: amount,
      ...knownDebt,
      pendingAccounts: count,
      afterObligations: nullable(amount),
    }),
    ...pair(
      cashPeriod,
      Type.Object({ incoming: amount, outgoing: amount, net: amount }),
    ),
  }),
  "cash",
);

const obligationAmounts = { ...knownDebt, buyingPower: amount };
export const obligationsResponse = reportResponse(
  Type.Object({
    filters: Type.Object(supplierQuery),
    total: Type.Object({ ...obligationAmounts, pendingAccounts: count }),
    origins: Type.Optional(
      Type.Array(
        Type.Object({
          key: Type.Union([Type.Literal("opening"), Type.Literal("sale")]),
          amount,
        }),
      ),
    ),
    releases: Type.Optional(
      Type.Array(Type.Object({ through: count, amount })),
    ),
    accounts: Type.Array(
      Type.Object({
        id: uuid,
        label: text,
        archived: Type.Boolean(),
        openingPending: Type.Boolean(),
        ...obligationAmounts,
      }),
    ),
  }),
  "socia",
);

const usageAmounts = { withdrawn: amount, reinvested: amount, benefit: amount };
const usagePeriod = Type.Object({
  ...usageAmounts,
  timeline: Type.Optional(timeline(Type.Object(usageAmounts))),
  withdrawalsByMethod: Type.Optional(
    Type.Array(Type.Object({ method, amount, count })),
  ),
  reinvestingSuppliers: Type.Optional(
    Type.Array(Type.Object({ label: text, amount }), { maxItems: 20 }),
  ),
  purchaseCovered: amount,
  withdrawalOnly: count,
  purchaseOnly: count,
  both: count,
  participants: count,
});
export const balanceUsesResponse = reportResponse(
  Type.Object({
    filters: Type.Object(supplierQuery),
    ...pair(usagePeriod, Type.Object(usageAmounts)),
  }),
  "socia",
);

export const reportSchemas = {
  sales: salesResponse,
  inventory: inventoryResponse,
  cash: cashResponse,
  obligations: obligationsResponse,
  "balance-uses": balanceUsesResponse,
} as const;

export type ReportKind = keyof typeof reportSchemas;
export type ReportResult<K extends ReportKind> = Static<
  (typeof reportSchemas)[K]
>;
export type ReportPeriod = Static<typeof period>;

export const catalogAnalyticsQuery = Type.Object(
  { from: date, to: date },
  queryOptions,
);
const catalogTotals = { visits: count, views: count };
export const catalogAnalyticsResponse = Type.Object({
  source: Type.Literal("google-analytics"),
  from: date,
  to: date,
  status: Type.Union([Type.Literal("ready"), Type.Literal("unconfigured")]),
  readAt: nullable(Type.String({ format: "date-time" })),
  visits: nullable(count),
  views: nullable(count),
  previous: nullable(Type.Object({ from: date, to: date, ...catalogTotals })),
  timeline: Type.Array(Type.Object({ on: date, ...catalogTotals })),
  categories: Type.Array(
    Type.Object({ id: nullable(uuid), label: text, views: count }),
  ),
  items: Type.Array(
    Type.Object({
      id: uuid,
      views: count,
      label: nullable(text),
      category: nullable(text),
      inventoryStatus: nullable(
        Type.Union([
          Type.Literal("available"),
          Type.Literal("sold"),
          Type.Literal("returned"),
          Type.Literal("donated"),
        ]),
      ),
    }),
  ),
  itemsTruncated: Type.Boolean(),
  availableFrom: nullable(date),
});
export type CatalogAnalytics = Static<typeof catalogAnalyticsResponse>;
