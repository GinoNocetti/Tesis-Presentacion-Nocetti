import { Type, type Static, type TSchema } from "@sinclair/typebox";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { ErrorResponseSchema } from "@reinventarse/contracts";
import { HttpError } from "../../http/errors.js";
import { requireCapability } from "../f04/application/economic-service.js";
import {
  aggregateBalanceUses,
  aggregateCash,
  aggregateObligations,
} from "./finance-reports.js";
import { aggregateInventory } from "./inventory-report.js";
import {
  reportPeriod,
  readReportSnapshot,
  type ReportDatabase,
  type ReportPeriodInput,
} from "./report-snapshot.js";
import {
  balanceUsesQuery,
  balanceUsesResponse,
  catalogAnalyticsQuery,
  catalogAnalyticsResponse,
  cashQuery,
  cashResponse,
  inventoryQuery,
  inventoryResponse,
  obligationsQuery,
  obligationsResponse,
  salesQuery,
  salesResponse,
  type ReportKind,
} from "@reinventarse/contracts";
import { aggregateSales } from "./sales-report.js";
import { exportReportCsv } from "./report-csv.js";
import {
  exportCatalogCsv,
  exportCatalogXlsx,
  exportInventorySubcategoriesXlsx,
  exportReportXlsx,
  exportSupplierObligationsXlsx,
  workbookMime,
} from "./report-xlsx.js";
import { readCatalogAnalytics } from "./catalog-report.js";
import type { CatalogAnalyticsReader } from "./google-analytics.js";

type PeriodQuery = Pick<
  Static<typeof salesQuery>,
  "unit" | "from" | "to" | "compareFrom" | "compareTo"
>;
type Scope = "socia" | "inventory" | "cash";

export function normalizeReportPeriods({
  unit = "custom",
  from,
  to,
  compareFrom,
  compareTo,
}: PeriodQuery) {
  function normalize(start: string, end?: string): ReportPeriodInput {
    if (unit === "custom" && end) return { unit, from: start, to: end };
    if (unit !== "custom" && end === undefined) return { unit, date: start };
    throw new HttpError(
      400,
      "REPORT_PERIOD_INVALID",
      "Indicá ambas fechas para un rango libre o una fecha para un período de calendario.",
    );
  }
  if (compareTo !== undefined && compareFrom === undefined)
    throw new HttpError(
      400,
      "REPORT_COMPARISON_INVALID",
      "Indicá el inicio de la comparación.",
    );

  return {
    first: reportPeriod(normalize(from, to)),
    ...(compareFrom
      ? { second: reportPeriod(normalize(compareFrom, compareTo)) }
      : {}),
  };
}

function authorize(request: FastifyRequest, scope: Scope) {
  const actor = request.adminSession?.actor;
  if (!actor)
    throw new HttpError(
      401,
      "AUTHENTICATION_REQUIRED",
      "Se requiere una sesión autorizada.",
    );
  if (scope === "socia") {
    if (actor.role !== "socia")
      throw new HttpError(
        403,
        "REPORT_ROLE_REQUIRED",
        "Este informe está reservado a Socias.",
      );
  } else {
    requireCapability(
      actor,
      scope === "cash" ? "cash.read" : "inventory.manage",
    );
  }
}

export function registerReportRoutes(
  app: FastifyInstance,
  database: ReportDatabase,
  clock?: () => Date,
  analytics?: CatalogAnalyticsReader,
) {
  function register<Query extends TSchema, Result>(
    resource: ReportKind,
    scope: Scope,
    description: string,
    query: Query,
    response: TSchema,
    read: (
      database: ReportDatabase,
      at: Date,
      filters: Static<Query>,
    ) => Promise<Result>,
  ) {
    async function execute(
      request: FastifyRequest<{ Querystring: Static<Query> }>,
    ) {
      const snapshot = await readReportSnapshot(
        database,
        (transaction, at) => read(transaction, at, request.query),
        clock,
      );
      return { scope, ...snapshot };
    }
    app.get<{ Querystring: Static<Query> }>(
      `/api/v1/reports/${resource}`,
      {
        config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
        schema: {
          tags: ["Reportes"],
          description,
          querystring: query,
          response: {
            200: response,
            400: ErrorResponseSchema,
            401: ErrorResponseSchema,
            403: ErrorResponseSchema,
            429: ErrorResponseSchema,
            500: ErrorResponseSchema,
          },
        },
      },
      async (request) => {
        authorize(request, scope);
        return execute(request);
      },
    );
    app.get<{ Querystring: Static<Query> }>(
      `/api/v1/reports/${resource}/export`,
      {
        config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
        schema: {
          tags: ["Reportes"],
          description: `CSV o XLSX con el conjunto completo. ${description} Exclusivo para Socias.`,
          querystring: query,
          response: {
            400: ErrorResponseSchema,
            401: ErrorResponseSchema,
            403: ErrorResponseSchema,
            429: ErrorResponseSchema,
            500: ErrorResponseSchema,
          },
        },
      },
      async (request, reply) => {
        authorize(request, "socia");
        const snapshot = await execute(request);
        const xlsx = request.headers.accept === workbookMime;
        return reply
          .header("Vary", "Accept")
          .header(
            "Content-Disposition",
            'attachment; filename="reinventarse-' +
              resource +
              (xlsx ? '.xlsx"' : '.csv"'),
          )
          .type(xlsx ? workbookMime : "text/csv; charset=utf-8")
          .send(
            xlsx
              ? exportReportXlsx(resource, snapshot)
              : exportReportCsv(resource, snapshot),
          );
      },
    );
  }

  register(
    "sales",
    "socia",
    "Ventas vigentes y financiación atribuida por línea.",
    salesQuery,
    salesResponse,
    (db, _at, { category, supplierId, payment, ...window }) =>
      aggregateSales(db, normalizeReportPeriods(window), {
        category,
        supplierId,
        payment,
      }),
  );
  register(
    "inventory",
    "inventory",
    "Composición y antigüedad del inventario vigente.",
    inventoryQuery,
    inventoryResponse,
    (db, at, filters) => aggregateInventory(db, at, filters),
  );
  const subcategoriesExportQuery = Type.Object(
    {
      ...inventoryQuery.properties,
      order: Type.Optional(Type.Union([
        Type.Literal("group-asc"),
        Type.Literal("group-desc"),
        Type.Literal("count-asc"),
        Type.Literal("count-desc"),
      ])),
    },
    { additionalProperties: false },
  );
  app.get<{ Querystring: Static<typeof subcategoriesExportQuery> }>(
    "/api/v1/reports/inventory/subcategories/export",
    {
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      schema: {
        tags: ["Reportes"],
        description:
          "Tabla de subcategorías del inventario en Excel. Exclusivo para Socias.",
        querystring: subcategoriesExportQuery,
        response: {
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          429: ErrorResponseSchema,
          500: ErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      authorize(request, "socia");
      const { order, ...filters } = request.query;
      const { data } = await readReportSnapshot(
        database,
        (transaction, at) => aggregateInventory(transaction, at, filters),
        clock,
      );
      return reply
        .header(
          "Content-Disposition",
          'attachment; filename="reinventarse-subcategorias.xlsx"',
        )
        .type(workbookMime)
        .send(exportInventorySubcategoriesXlsx(data.groups, order));
    },
  );
  register(
    "cash",
    "cash",
    "Posición completa de Caja y comparación de flujos efectivos.",
    cashQuery,
    cashResponse,
    (db, at, { method, ...window }) =>
      aggregateCash(db, at, normalizeReportPeriods(window), { method }),
  );
  register(
    "obligations",
    "socia",
    "Obligaciones vigentes y poder de compra por proveedora.",
    obligationsQuery,
    obligationsResponse,
    (db, at, { supplierId }) => aggregateObligations(db, at, supplierId),
  );
  const supplierObligationsExportQuery = Type.Object(
    {
      ...obligationsQuery.properties,
      selectedSupplierId: obligationsQuery.properties.supplierId,
      order: Type.Optional(Type.String({ pattern: "^[0-5]-(asc|desc)$" })),
    },
    { additionalProperties: false },
  );
  app.get<{ Querystring: Static<typeof supplierObligationsExportQuery> }>(
    "/api/v1/reports/obligations/suppliers/export",
    {
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      schema: {
        tags: ["Reportes"],
        description: "Tabla de obligaciones por proveedora en Excel. Exclusivo para Socias.",
        querystring: supplierObligationsExportQuery,
        response: {
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          429: ErrorResponseSchema,
          500: ErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      authorize(request, "socia");
      const { selectedSupplierId, order, supplierId } = request.query;
      const { data } = await readReportSnapshot(
        database,
        (transaction, at) => aggregateObligations(transaction, at, supplierId),
        clock,
      );
      return reply
        .header("Content-Disposition", 'attachment; filename="reinventarse-obligaciones-por-proveedora.xlsx"')
        .type(workbookMime)
        .send(exportSupplierObligationsXlsx(data, selectedSupplierId, order));
    },
  );
  register(
    "balance-uses",
    "socia",
    "Retiros confirmados y compras con saldo registradas.",
    balanceUsesQuery,
    balanceUsesResponse,
    (db, _at, { supplierId, ...window }) =>
      aggregateBalanceUses(db, normalizeReportPeriods(window), supplierId),
  );

  app.get<{ Querystring: Static<typeof catalogAnalyticsQuery> }>(
    "/api/v1/reports/analytics",
    {
      config: { rateLimit: { max: 15, timeWindow: "1 minute" } },
      schema: {
        tags: ["Reportes"],
        querystring: catalogAnalyticsQuery,
        response: {
          200: catalogAnalyticsResponse,
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          502: ErrorResponseSchema,
        },
      },
    },
    (request) => {
      const actor = request.adminSession?.actor;
      if (!actor)
        throw new HttpError(
          401,
          "AUTHENTICATION_REQUIRED",
          "Se requiere una sesión autorizada.",
        );
      requireCapability(actor, "sales.manage");
      const { from, to } = reportPeriod({ ...request.query, unit: "custom" });
      return readCatalogAnalytics(database, analytics, from, to, clock?.());
    },
  );
  app.get<{ Querystring: Static<typeof catalogAnalyticsQuery> }>(
    "/api/v1/reports/analytics/export",
    {
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      schema: {
        tags: ["Reportes"],
        querystring: catalogAnalyticsQuery,
        response: {
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          502: ErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      authorize(request, "socia");
      const { from, to } = reportPeriod({ ...request.query, unit: "custom" });
      const report = await readCatalogAnalytics(database, analytics, from, to, clock?.(), false);
      const csv = request.headers.accept === "text/csv";
      return reply
        .header("Cache-Control", "no-store")
        .header("Vary", "Accept")
        .header("Content-Disposition", `attachment; filename="reinventarse-analitica-catalogo.${csv ? "csv" : "xlsx"}"`)
        .type(csv ? "text/csv; charset=utf-8" : workbookMime)
        .send(csv ? exportCatalogCsv(report) : exportCatalogXlsx(report));
    },
  );
}
