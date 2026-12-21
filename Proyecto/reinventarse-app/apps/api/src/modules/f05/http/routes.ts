import { Type, type Static } from "@sinclair/typebox";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import {
  AccountBalanceSchema,
  AccountCreditSchema,
  AccountMovementQuerySchema,
  AccountMovementSummarySchema,
  AccountMovementsSchema,
  AccountStatementSchema,
  AccountStatementListSchema,
  AccountStatementQuerySchema,
  AccountStatementSummarySchema,
  ArsAmountSchema,
  CashPositionSchema,
  CashMethodSchema,
  CashMovementSummarySchema,
  CashMovementKindSchema,
  ConfirmSaleRequestSchema,
  EconomicSupplierListSchema,
  EconomicSupplierSchema,
  OriginApplicationsSchema,
  RecentAccountMovementsSchema,
  SaleInventoryListSchema,
  SaleBuyerBalanceSchema,
  SaleDetailSchema,
  SaleHistoryQuerySchema,
  SaleHistorySummarySchema,
  SaleListSchema,
  SaleQuoteRequestSchema,
  SaleQuoteSchema,
  SimulationRequestSchema,
  SimulationSchema,
  type ConfirmSaleRequest,
  type AccountMovementQuery,
  type AccountStatementQuery,
  type SaleQuoteRequest,
  type SimulationRequest,
  type StaffCapability,
} from "@reinventarse/contracts";
import { HttpError } from "../../../http/errors.js";
import type { DatabaseSchema } from "../../../database/types.js";
import {
  requireCsrf,
  requireIdempotencyKey,
} from "../../../http/request-integrity.js";
import { requireCapability } from "../../f04/application/economic-service.js";
import { hasCapability } from "../../security/domain/capabilities.js";
import {
  findAccounts,
  listStatementCredits,
  readAccountIdentity,
  readApplications,
  readBalance,
  readCreditDetail,
  readSaleBuyerBalance,
  readCash,
  readMovements,
  readRecentMovements,
  readStatement,
  simulate,
  summarizeCashMovements,
  summarizeAccountMovements,
  summarizeStatement,
} from "../application/account-queries.js";
import {
  listSales,
  readSale,
  summarizeSales,
} from "../application/sale-queries.js";
import { SalesService } from "../application/sales-service.js";
import type { PrivateMediaStore } from "../../f03/infrastructure/media-store.js";

const uuid = Type.String({ format: "uuid" });
const page = Type.Object(
  { after: Type.Optional(uuid) },
  { additionalProperties: false },
);
const cashPage = Type.Object(
  {
    ...page.properties,
    pageSize: AccountMovementQuerySchema.properties.pageSize,
    kind: Type.Optional(CashMovementKindSchema),
    method: Type.Optional(CashMethodSchema),
    from: Type.Optional(Type.String({ format: "date" })),
    to: Type.Optional(Type.String({ format: "date" })),
    minimumAmount: Type.Optional(ArsAmountSchema),
    q: Type.Optional(Type.String({ maxLength: 36 })),
  },
  { additionalProperties: false },
);
function validateCashPeriod({ from, to }: Static<typeof cashPage>) {
  if (from && to && from > to)
    throw new HttpError(
      422,
      "CASH_INVALID_PERIOD",
      "La fecha Desde debe ser anterior o igual a Hasta.",
    );
}
const find = Type.Object(
  { q: Type.Optional(Type.String({ maxLength: 100 })) },
  { additionalProperties: false },
);
const salesPage = Type.Object(
  { ...page.properties, ...find.properties },
  { additionalProperties: false },
);
const accountLookupPage = Type.Object(
  {
    ...salesPage.properties,
    pageSize: Type.Optional(
      Type.String({ pattern: "^(?:[1-9]|1[0-9]|2[0-5])$" }),
    ),
  },
  { additionalProperties: false },
);
const accountBalancePage = Type.Object(
  {
    ...page.properties,
    pageSize: Type.Optional(
      Type.Union([Type.Literal("5"), Type.Literal("10"), Type.Literal("20")]),
    ),
  },
  { additionalProperties: false },
);
const inventorySearch = Type.Object(
  {
    q: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
    codes: Type.Optional(
      Type.String({ pattern: "^[1-9][0-9]{0,18}(,[1-9][0-9]{0,18}){0,49}$" }),
    ),
    page: Type.Optional(Type.String({ pattern: "^[1-9][0-9]{0,5}$" })),
    pageSize: Type.Optional(
      Type.Union([
        Type.Literal("10"),
        Type.Literal("12"),
        Type.Literal("25"),
        Type.Literal("50"),
      ]),
    ),
  },
  { additionalProperties: false },
);
const id = Type.Object({ id: uuid });
const applicationParams = Type.Object({ id: uuid, originId: uuid });

function actor(request: FastifyRequest, permission?: StaffCapability) {
  const staff = request.adminSession?.actor;
  if (!staff)
    throw new HttpError(
      401,
      "AUTHENTICATION_REQUIRED",
      "Se requiere una sesión autorizada.",
    );
  if (permission) requireCapability(staff, permission);
  return staff;
}

function movementCorrections(request: FastifyRequest) {
  const { role, capabilities } = actor(request, "supplierAccount.read");
  return {
    opening: hasCapability(role, capabilities, "supplierAccount.statement"),
    sales: hasCapability(role, capabilities, "sales.manage"),
    withdrawals: hasCapability(role, capabilities, "supplierPayout.manage"),
  };
}

export interface SalesHttpDependencies {
  database: Kysely<DatabaseSchema>;
  appOrigin: string;
  mediaStore?: PrivateMediaStore | null;
}

export function registerSalesRoutes(
  app: FastifyInstance,
  { database, appOrigin, mediaStore }: SalesHttpDependencies,
  cashOperations = false,
) {
  const service = new SalesService(database);
  const sales = "/api/v1/sales";
  const accounts = "/api/v1/supplier-accounts";
  app.get<{ Querystring: Static<typeof inventorySearch> }>(
    `${sales}/inventory`,
    {
      schema: {
        querystring: inventorySearch,
        response: { 200: SaleInventoryListSchema },
      },
    },
    async (request) => {
      const staff = actor(request, "sales.manage");
      const term = request.query.q?.trim();
      if (term === "") return { items: [], total: 0 };
      const codes = request.query.codes?.split(",");
      if (codes?.some((code) => BigInt(code) > 9_223_372_036_854_775_807n))
        throw new HttpError(
          400,
          "INVALID_ITEM_CODE",
          "Algún código de prenda no es válido.",
        );
      const pictures = hasCapability(
        staff.role,
        staff.capabilities,
        "inventory.manage",
      )
        ? (mediaStore ?? undefined)
        : undefined;
      return service.searchInventory(
        term,
        Number(request.query.page ?? "1"),
        pictures,
        codes,
        request.query.pageSize ? Number(request.query.pageSize) : undefined,
      );
    },
  );
  app.get<{ Querystring: Static<typeof salesPage> }>(
    `${sales}/buyers`,
    {
      schema: {
        querystring: salesPage,
        response: { 200: EconomicSupplierListSchema },
      },
    },
    (request) => {
      const staff = actor(request, "sales.manage");
      const name = request.query.q?.trim();
      return name
        ? findAccounts(database, name, request.query.after, {
            showContact: hasCapability(
              staff.role,
              staff.capabilities,
              "suppliers.read",
            ),
          })
        : { items: [], next: null };
    },
  );
  app.get<{ Params: Static<typeof id> }>(
    `${sales}/buyers/:id/balance`,
    { schema: { params: id, response: { 200: SaleBuyerBalanceSchema } } },
    async (request) => {
      actor(request, "sales.manage");
      return readSaleBuyerBalance(database, request.params.id, cashOperations);
    },
  );
  app.post<{ Body: SaleQuoteRequest }>(
    `${sales}/quote`,
    {
      schema: {
        body: SaleQuoteRequestSchema,
        response: { 200: SaleQuoteSchema },
      },
    },
    async (request) => {
      requireCsrf(request, appOrigin);
      return service.quote(actor(request), request.body);
    },
  );
  app.post<{ Body: ConfirmSaleRequest }>(
    sales,
    {
      schema: {
        body: ConfirmSaleRequestSchema,
        response: { 200: SaleDetailSchema },
      },
    },
    async (request) => {
      requireCsrf(request, appOrigin);
      return service.confirm(
        actor(request, "sales.manage"),
        requireIdempotencyKey(request),
        request.body,
      );
    },
  );
  app.get(
    `${sales}/attempt`,
    { schema: { response: { 200: SaleDetailSchema } } },
    async (request) =>
      service.attempt(actor(request), requireIdempotencyKey(request)),
  );
  app.get<{ Querystring: Static<typeof SaleHistoryQuerySchema> }>(
    sales,
    {
      schema: {
        querystring: SaleHistoryQuerySchema,
        response: { 200: SaleListSchema },
      },
    },
    async (request) => {
      actor(request, "sales.manage");
      return listSales(database, request.query);
    },
  );
  app.get<{ Querystring: Static<typeof SaleHistoryQuerySchema> }>(
    `${sales}/summary`,
    {
      schema: {
        querystring: SaleHistoryQuerySchema,
        response: { 200: SaleHistorySummarySchema },
      },
    },
    async (request) => {
      actor(request, "sales.manage");
      return summarizeSales(database, request.query);
    },
  );
  app.get<{ Params: Static<typeof id> }>(
    `${sales}/:id`,
    { schema: { params: id, response: { 200: SaleDetailSchema } } },
    async (request) => {
      actor(request, "sales.manage");
      return database
        .transaction()
        .setIsolationLevel("repeatable read")
        .setAccessMode("read only")
        .execute((transaction) => readSale(transaction, request.params.id));
    },
  );

  function requireAccountLookup(request: FastifyRequest) {
    const staff = actor(request);
    if (
      !hasCapability(staff.role, staff.capabilities, "sales.manage") &&
      !(
        cashOperations &&
        hasCapability(staff.role, staff.capabilities, "supplierPayout.manage")
      ) &&
      !hasCapability(
        staff.role,
        staff.capabilities,
        "supplierAccount.statement",
      )
    ) {
      requireCapability(staff, "supplierAccount.read");
    }
  }
  app.get<{ Querystring: Static<typeof accountLookupPage> }>(
    accounts,
    {
      schema: {
        querystring: accountLookupPage,
        response: { 200: EconomicSupplierListSchema },
      },
    },
    async (request) => {
      requireAccountLookup(request);
      return findAccounts(
        database,
        request.query.q?.trim() ?? "",
        request.query.after,
        undefined,
        request.query.pageSize === undefined
          ? undefined
          : Number(request.query.pageSize),
      );
    },
  );
  app.get<{ Params: Static<typeof id> }>(
    `${accounts}/:id`,
    { schema: { params: id, response: { 200: EconomicSupplierSchema } } },
    async (request) => {
      requireAccountLookup(request);
      return readAccountIdentity(database, request.params.id);
    },
  );
  app.get(
    `${accounts}/movements/recent`,
    { schema: { response: { 200: RecentAccountMovementsSchema } } },
    async (request) => {
      actor(request, "supplierAccount.read");
      return readRecentMovements(database);
    },
  );
  app.get<{ Querystring: AccountMovementQuery }>(
    `${accounts}/movements`,
    {
      schema: {
        querystring: AccountMovementQuerySchema,
        response: { 200: AccountMovementsSchema },
      },
    },
    async (request) => {
      return readMovements(
        database,
        null,
        request.query,
        movementCorrections(request),
      );
    },
  );
  app.get<{ Querystring: AccountMovementQuery }>(
    `${accounts}/movements/summary`,
    {
      schema: {
        querystring: AccountMovementQuerySchema,
        response: { 200: AccountMovementSummarySchema },
      },
    },
    async (request) =>
      summarizeAccountMovements(database, null, request.query, movementCorrections(request)),
  );
  app.get<{
    Params: Static<typeof id>;
    Querystring: Static<typeof accountBalancePage>;
  }>(
    `${accounts}/:id/balance`,
    {
      schema: {
        params: id,
        querystring: accountBalancePage,
        response: { 200: AccountBalanceSchema },
      },
    },
    async (request) => {
      actor(request, "supplierAccount.read");
      return readBalance(
        database,
        request.params.id,
        request.query.after,
        request.query.pageSize ? Number(request.query.pageSize) : undefined,
      );
    },
  );
  app.get<{ Params: Static<typeof id>; Querystring: AccountMovementQuery }>(
    `${accounts}/:id/movements`,
    {
      schema: {
        params: id,
        querystring: AccountMovementQuerySchema,
        response: { 200: AccountMovementsSchema },
      },
    },
    async (request) => {
      return readMovements(
        database,
        request.params.id,
        request.query,
        movementCorrections(request),
      );
    },
  );
  app.get<{ Querystring: AccountStatementQuery }>(
    `${accounts}/statement`,
    {
      schema: {
        querystring: AccountStatementQuerySchema,
        response: { 200: AccountStatementListSchema },
      },
    },
    async (request) => {
      const { role, capabilities } = actor(
        request,
        "supplierAccount.statement",
      );
      return listStatementCredits(
        database,
        request.query,
        hasCapability(role, capabilities, "sales.manage"),
      );
    },
  );
  app.get<{ Params: Static<typeof id>; Querystring: AccountMovementQuery }>(
    `${accounts}/:id/movements/summary`,
    {
      schema: {
        params: id,
        querystring: AccountMovementQuerySchema,
        response: { 200: AccountMovementSummarySchema },
      },
    },
    async (request) =>
      summarizeAccountMovements(database, request.params.id, request.query, movementCorrections(request)),
  );
  app.get<{ Querystring: AccountStatementQuery }>(
    `${accounts}/statement/summary`,
    {
      schema: {
        querystring: AccountStatementQuerySchema,
        response: { 200: AccountStatementSummarySchema },
      },
    },
    async (request) => {
      const { role, capabilities } = actor(request, "supplierAccount.statement");
      return summarizeStatement(database, request.query, hasCapability(role, capabilities, "sales.manage"));
    },
  );
  app.get<{ Params: Static<typeof id>; Querystring: Static<typeof page> }>(
    `${accounts}/:id/statement`,
    {
      schema: {
        params: id,
        querystring: page,
        response: { 200: AccountStatementSchema },
      },
    },
    async (request) => {
      actor(request, "supplierAccount.statement");
      return readStatement(database, request.params.id, request.query.after);
    },
  );
  app.get<{
    Params: Static<typeof applicationParams>;
  }>(
    `${accounts}/:id/credits/:originId`,
    {
      schema: {
        params: applicationParams,
        response: { 200: AccountCreditSchema },
      },
    },
    async (request) => {
      const { role, capabilities } = actor(request, "supplierAccount.statement");
      return readCreditDetail(
        database,
        request.params.id,
        request.params.originId,
        { canSeeSales: hasCapability(role, capabilities, "sales.manage") },
      );
    },
  );
  app.get<{
    Params: Static<typeof applicationParams>;
    Querystring: Static<typeof page>;
  }>(
    `${accounts}/:id/statement/:originId`,
    {
      schema: {
        params: applicationParams,
        querystring: page,
        response: { 200: OriginApplicationsSchema },
      },
    },
    async (request) => {
      actor(request, "supplierAccount.statement");
      return readApplications(
        database,
        request.params.id,
        request.params.originId,
        request.query.after,
      );
    },
  );
  app.post<{ Body: SimulationRequest; Params: Static<typeof id> }>(
    `${accounts}/:id/simulations`,
    {
      schema: {
        body: SimulationRequestSchema,
        params: id,
        response: { 200: SimulationSchema },
      },
    },
    async (request) => {
      requireCsrf(request, appOrigin);
      actor(request, "supplierAccount.read");
      return simulate(database, request.params.id, request.body);
    },
  );
  app.get<{ Querystring: Static<typeof cashPage> }>(
    "/api/v1/cash",
    {
      schema: { querystring: cashPage, response: { 200: CashPositionSchema } },
    },
    async (request) => {
      actor(request, "cash.read");
      validateCashPeriod(request.query);
      return readCash(
        database,
        request.query.after,
        cashOperations ? request.query : undefined,
      );
    },
  );
  app.get<{ Querystring: Static<typeof cashPage> }>(
    "/api/v1/cash/summary",
    {
      schema: {
        querystring: cashPage,
        response: { 200: CashMovementSummarySchema },
      },
    },
    async (request) => {
      actor(request, "cash.read");
      validateCashPeriod(request.query);
      return summarizeCashMovements(
        database,
        cashOperations ? request.query : undefined,
      );
    },
  );
}
