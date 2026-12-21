import fastifyStatic from "@fastify/static";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import Fastify, { LogController, type FastifyReply } from "fastify";
import pino from "pino";
import { randomUUID } from "node:crypto";
import { Type } from "@sinclair/typebox";
import path from "node:path";
import { HealthLiveSchema, HealthReadySchema } from "@reinventarse/contracts";
import { type AppConfig } from "../config.js";
import { errorResponse, HttpError } from "../http/errors.js";
import { createLoggerOptions } from "../http/logger.js";
import {
  fastifyCodeFromError,
  safeErrorDiagnostic,
  sqlStateFromError,
} from "../http/error-diagnostics.js";
import {
  createSecurityHttpRuntime,
  registerSecurityRoutes,
  type SecurityHttpDependencies,
} from "../modules/security/http/routes.js";
import {
  registerF03Routes,
  type F03HttpDependencies,
} from "../modules/f03/http/routes.js";
import {
  registerEconomicRoutes,
  type EconomicHttpDependencies,
} from "../modules/f04/http/routes.js";
import {
  registerSalesRoutes,
  type SalesHttpDependencies,
} from "../modules/f05/http/routes.js";
import {
  registerCashRoutes,
  type CashHttpDependencies,
} from "../modules/f06/http/routes.js";
import { registerCorrectionRoutes } from "../modules/f07/http/routes.js";
import { registerReportRoutes } from "../modules/f08/routes.js";
import { registerManagementHome } from "../modules/management-home/routes.js";
import type { CatalogAnalyticsReader } from "../modules/f08/google-analytics.js";
import { registerCatalogRoutes } from "../modules/f10/routes.js";
import type { NavigationSender } from "../modules/f10/navigation.js";
import { registerOrderRoutes, type OrdersDependencies } from "../modules/f11/routes.js";
import {
  createPortalRuntime,
  registerPortalRoutes,
  type PortalDependencies,
} from "../modules/f09/routes.js";

export interface AppDependencies {
  readonly config: Pick<AppConfig, "logLevel"> & Partial<Pick<AppConfig, "nodeEnv">>;
  readonly firebaseProjectId?: string;
  readonly checkDatabase: () => Promise<void>;
  readonly webDistDir?: string;
  readonly loggerEnabled?: boolean;
  readonly security?: SecurityHttpDependencies;
  readonly f03?: F03HttpDependencies;
  readonly economics?: EconomicHttpDependencies;
  readonly sales?: SalesHttpDependencies;
  readonly cashOperations?: CashHttpDependencies;
  readonly catalogAnalytics?: CatalogAnalyticsReader;
  readonly catalogNavigation?: NavigationSender;
  readonly portal?: PortalDependencies;
  readonly orders?: OrdersDependencies;
}

const safeAssetName = Type.String({
  pattern: "^[A-Za-z0-9._-]+$",
  minLength: 1,
  maxLength: 180,
});

function supplierValidationMessage(
  route: string | undefined,
  validation: unknown,
): string | null {
  if (
    route !== "/api/v1/suppliers" &&
    route !== "/api/v1/suppliers/:supplierId"
  )
    return null;
  if (!Array.isArray(validation)) return null;

  const fields = new Set<string>();
  for (const issue of validation) {
    if (typeof issue !== "object" || issue === null) continue;
    const candidate = issue as {
      instancePath?: unknown;
      params?: unknown;
    };
    if (typeof candidate.instancePath === "string") {
      const field = candidate.instancePath.split("/").filter(Boolean).at(-1);
      if (field) fields.add(field);
    }
    if (typeof candidate.params === "object" && candidate.params !== null) {
      const missingProperty = (
        candidate.params as { missingProperty?: unknown }
      ).missingProperty;
      if (typeof missingProperty === "string") fields.add(missingProperty);
    }
  }

  if (fields.has("email") && fields.has("phone"))
    return "El correo y el teléfono de la proveedora tienen un formato no válido.";
  if (fields.has("email"))
    return "El correo de la proveedora debe tener un formato válido.";
  if (fields.has("phone"))
    return "El teléfono debe incluir entre 6 y 15 dígitos y usar solo los separadores admitidos.";
  if (fields.has("name"))
    return "El nombre de la proveedora es obligatorio y admite hasta 160 caracteres.";
  return null;
}

export async function buildApp(dependencies: AppDependencies) {
  if (
    dependencies.portal?.authMode === "local-test" &&
    (dependencies.config.nodeEnv === "production" ||
      dependencies.security?.production)
  )
    throw new Error("El Portal de producción requiere autenticación con Firebase.");
  const firebaseProjectId = dependencies.firebaseProjectId ?? "reinventarse---demo";
  const app = Fastify({
    ...(dependencies.loggerEnabled === false
      ? { logger: false as const }
      : {
          loggerInstance: pino(
            createLoggerOptions(dependencies.config.logLevel),
          ),
        }),
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => randomUUID(),
    ajv: {
      customOptions: {
        allErrors: true,
        coerceTypes: false,
        removeAdditional: false,
        useDefaults: false,
      },
    },
  });

  await app.register(helmet, {
    global: true,
    // Firebase OAuth popups need to retain their opener relationship.
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        "base-uri": ["'self'"],
        "connect-src": [
          "'self'",
          "https://identitytoolkit.googleapis.com",
          "https://securetoken.googleapis.com",
          "https://www.googleapis.com",
        ],
        "font-src": ["'self'", "https:", "data:"],
        "form-action": ["'self'", "https://accounts.google.com"],
        "frame-ancestors": ["'none'"],
        "frame-src": [
          "'self'",
          `https://${firebaseProjectId}.firebaseapp.com`,
            ...(dependencies.portal?.firebaseConfig
              ? [`https://${dependencies.portal.firebaseConfig.authDomain}`]
              : []),
          "https://accounts.google.com",
        ],
        "img-src": ["'self'", "data:", "https://storage.googleapis.com"],
        "object-src": ["'none'"],
        "script-src": ["'self'", "https://www.gstatic.com", "https://apis.google.com"],
        "style-src": ["'self'", "'unsafe-inline'"],
      },
    },
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    max: 100,
    timeWindow: "1 minute",
  });
  await app.register(swagger, {
    openapi: {
      info: {
        title: "Reinventarse API",
        version: "0.1.0",
        description:
          "Administración de proveedoras, inventario, precios, condiciones comerciales y fondo inicial.",
      },
    },
  });

  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("x-request-id", request.id);
    reply.header("cache-control", "no-store");
    return payload;
  });

  const securityRuntime = dependencies.security
    ? createSecurityHttpRuntime(dependencies.security)
    : undefined;
  const portalRuntime = dependencies.portal
    ? createPortalRuntime(dependencies.portal)
    : undefined;
  app.decorateRequest("adminSession", null);
  app.decorateRequest("portalSession", null);
  app.addHook("preHandler", async (request, reply) => {
    // A not-found request has no registered route to protect. Let Fastify's
    // normalized 404 handler respond instead of turning unknown paths into 401s.
    if (!request.routeOptions.url) return;
    if (request.routeOptions.config.isPublic === true) return;
    if (request.routeOptions.config.isSupplierPortal && portalRuntime) {
      const token = request.cookies[portalRuntime.cookie];
      request.portalSession = token
        ? await portalRuntime.access.authenticate(token, true)
        : null;
      if (!request.portalSession) {
        portalRuntime.clear(reply);
        throw new HttpError(
          401,
          "PORTAL_SESSION_INVALID",
          "La sesión venció o fue revocada. Volvé a iniciar sesión.",
        );
      }
      return;
    }
    if (!securityRuntime) {
      throw new HttpError(
        401,
        "AUTHENTICATION_REQUIRED",
        "Se requiere una sesión autorizada.",
      );
    }
    const token = request.cookies[securityRuntime.sessionCookieName];
    if (!token) {
      reply.clearCookie(securityRuntime.sessionCookieName, {
        path: "/",
        secure: securityRuntime.secure,
        httpOnly: true,
        sameSite: "lax",
      });
      throw new HttpError(
        401,
        "AUTHENTICATION_REQUIRED",
        "Se requiere una sesión autorizada.",
      );
    }
    const active = await securityRuntime.sessions.authenticate(
      token,
      new Date(),
    );
    if (!active) {
      reply.clearCookie(securityRuntime.sessionCookieName, {
        path: "/",
        secure: securityRuntime.secure,
        httpOnly: true,
        sameSite: "lax",
      });
      throw new HttpError(
        401,
        "ADMIN_SESSION_INVALID",
        "La sesión venció o fue revocada. Volvé a iniciar sesión.",
      );
    }
    request.adminSession = active;
  });

  if (dependencies.security && securityRuntime) {
    registerSecurityRoutes(
      app as unknown as import("fastify").FastifyInstance,
      dependencies.security,
      securityRuntime,
      firebaseProjectId,
    );
  }
  if (dependencies.portal && portalRuntime) {
    registerPortalRoutes(
      app as unknown as import("fastify").FastifyInstance,
      dependencies.portal,
      portalRuntime,
    );
  }
  if (dependencies.f03) {
    registerF03Routes(
      app as unknown as import("fastify").FastifyInstance,
      dependencies.f03,
    );
    registerCatalogRoutes(
      app as unknown as import("fastify").FastifyInstance,
      dependencies.f03,
      dependencies.catalogNavigation,
    );
  }
  if (dependencies.economics) {
    registerEconomicRoutes(
      app as unknown as import("fastify").FastifyInstance,
      dependencies.economics,
    );
  }
  if (dependencies.sales) {
    registerSalesRoutes(
      app as unknown as import("fastify").FastifyInstance,
      {
        ...dependencies.sales,
        mediaStore: dependencies.f03?.mediaStore ?? null,
      },
      Boolean(dependencies.cashOperations),
    );
  }
  if (dependencies.orders) {
    registerOrderRoutes(app as unknown as import("fastify").FastifyInstance, dependencies.orders);
  }
  if (dependencies.security && dependencies.cashOperations && dependencies.orders && dependencies.f03 && dependencies.sales) {
    registerManagementHome(
      app as unknown as import("fastify").FastifyInstance,
      dependencies.cashOperations.database,
      dependencies.cashOperations.clock,
    );
  }
  if (dependencies.cashOperations) {
    registerCashRoutes(
      app as unknown as import("fastify").FastifyInstance,
      dependencies.cashOperations,
    );
    registerCorrectionRoutes(
      app as unknown as import("fastify").FastifyInstance,
      dependencies.cashOperations.database,
      dependencies.cashOperations.appOrigin,
      dependencies.cashOperations.clock,
    );
    registerReportRoutes(
      app as unknown as import("fastify").FastifyInstance,
      dependencies.cashOperations.database,
      dependencies.cashOperations.clock,
      dependencies.catalogAnalytics,
    );
  }

  app.addHook("onResponse", async (request, reply) => {
    request.log.info(
      {
        requestId: request.id,
        method: request.method,
        route: request.routeOptions.url ?? "unmatched",
        statusCode: reply.statusCode,
      },
      "request_completed",
    );
  });

  app.setErrorHandler((error, request, reply) => {
    const requestId = request.id;
    let statusCode = 500;
    let code = "INTERNAL_ERROR";
    let message = "Ocurrió un error interno.";
    const sqlState = sqlStateFromError(error);
    const fastifyCode = fastifyCodeFromError(error);

    if (error instanceof HttpError) {
      statusCode = error.statusCode;
      code = error.code;
      message = error.message;
    } else if ((error as { validation?: unknown }).validation) {
      statusCode = 400;
      code = "INVALID_REQUEST";
      message =
        supplierValidationMessage(
          request.routeOptions.url,
          (error as { validation?: unknown }).validation,
        ) ?? "La solicitud no cumple el contrato esperado.";
    } else if (fastifyCode === "FST_ERR_CTP_EMPTY_JSON_BODY") {
      statusCode = 400;
      code = "INVALID_REQUEST";
      message = "La solicitud no contiene un cuerpo JSON válido.";
    } else if ((error as { statusCode?: number }).statusCode === 429) {
      statusCode = 429;
      code = "RATE_LIMITED";
      message = "Se alcanzó el límite temporal de solicitudes.";
    } else if ((error as { statusCode?: number }).statusCode === 413) {
      statusCode = 413;
      code = "REQUEST_TOO_LARGE";
      message = "La solicitud supera el tamaño permitido.";
    } else if ((error as { statusCode?: number }).statusCode === 415) {
      statusCode = 415;
      code = "UNSUPPORTED_MEDIA_TYPE";
      message = "El tipo de contenido de la solicitud no está admitido.";
    } else if (sqlState === "23505") {
      statusCode = 409;
      code = "RESOURCE_CONFLICT";
      message = "El registro entra en conflicto con un dato existente.";
    } else if (sqlState === "23503") {
      statusCode = 409;
      code = "RELATION_CONFLICT";
      message = "El registro tiene relaciones que impiden este cambio.";
    } else if (sqlState === "23514") {
      statusCode = 400;
      code = "BUSINESS_CONSTRAINT_FAILED";
      message = "Los datos no cumplen las condiciones del sistema.";
    } else if (sqlState === "22P02") {
      statusCode = 400;
      code = "INVALID_IDENTIFIER";
      message = "El identificador de la solicitud no es válido.";
    }

    request.log[statusCode >= 500 ? "error" : "warn"](
      {
        requestId,
        route: request.routeOptions.url ?? "unmatched",
        code,
        statusCode,
        ...(statusCode >= 500 ? safeErrorDiagnostic(error) : {}),
      },
      "request_failed",
    );
    return reply.code(statusCode).send(errorResponse(code, message, requestId));
  });

  app.setNotFoundHandler((request, reply) => {
    return reply
      .code(404)
      .send(
        errorResponse(
          "NOT_FOUND",
          "No se encontró la ruta solicitada.",
          request.id,
        ),
      );
  });

  app.get(
    "/health/live",
    {
      config: { isPublic: true },
      schema: { response: { 200: HealthLiveSchema } },
    },
    async (request) => ({ status: "ok" as const, requestId: request.id }),
  );

  app.get(
    "/health/ready",
    {
      config: { isPublic: true },
      schema: { response: { 200: HealthReadySchema, 503: HealthReadySchema } },
    },
    async (request, reply) => {
      try {
        await dependencies.checkDatabase();
        return { status: "ok" as const, requestId: request.id };
      } catch {
        request.log.warn(
          { requestId: request.id },
          "readiness_dependency_unavailable",
        );
        return reply
          .code(503)
          .send({ status: "unavailable" as const, requestId: request.id });
      }
    },
  );

  app.get("/api/v1/openapi.json", { config: { isPublic: true } }, async () =>
    (app as unknown as { swagger: () => unknown }).swagger(),
  );

  if (dependencies.webDistDir) {
    const webRoot = path.resolve(dependencies.webDistDir);
    const assetsRoot = path.join(webRoot, "assets");
    await app.register(fastifyStatic, {
      root: webRoot,
      prefix: "/",
      serve: false,
      wildcard: false,
    });

    const serveIndex = async (_request: unknown, reply: FastifyReply) => {
      const staticReply = reply as FastifyReply & {
        sendFile(filename: string, rootPath?: string): FastifyReply;
      };
      staticReply.type("text/html; charset=utf-8");
      return staticReply.sendFile("index.html", webRoot);
    };
    app.get("/", { config: { isPublic: true } }, serveIndex);
    if (dependencies.security) {
      app.get("/personal", { config: { isPublic: true } }, serveIndex);
    }
    if (dependencies.f03) {
      for (const route of ["/tienda", "/tienda/", "/tienda/catalogo", "/tienda/favoritos", "/tienda/prendas/:code",
        "/gestion", "/gestion/", "/gestion/catalogo", "/gestion/proveedoras", "/gestion/inventario", "/gestion/recepcion", "/gestion/tarifario", "/gestion/promociones"]) {
        app.get(route, { config: { isPublic: true } }, serveIndex);
      }
    }
    if (dependencies.orders) {
      for (const route of ["/tienda/carrito", "/gestion/pedidos", "/gestion/pedidos/:id"]) {
        app.get(route, { config: { isPublic: true } }, serveIndex);
      }
      app.get("/tienda/pedidos/confirmar", { config: { isPublic: true } }, (request, reply) =>
        serveIndex(request, reply.header("Referrer-Policy", "no-referrer")),
      );
    }
    if (dependencies.portal) {
      for (const route of [
        "/portal",
        "/portal/",
        "/portal/movimientos",
        "/portal/rendicion",
        "/portal/calculadora",
      ]) {
        app.get(route, { config: { isPublic: true } }, serveIndex);
      }
    }
    if (dependencies.economics) {
      app.get(
        "/gestion/porcentajes",
        { config: { isPublic: true } },
        serveIndex,
      );
      app.get(
        "/gestion/fondo-inicial",
        { config: { isPublic: true } },
        serveIndex,
      );
    }
    if (dependencies.sales) {
      for (const route of [
        "/gestion/ventas",
        "/gestion/saldos",
        "/gestion/caja",
      ]) {
        app.get(route, { config: { isPublic: true } }, serveIndex);
      }
    }
    if (dependencies.cashOperations) {
      app.get("/gestion/reportes", { config: { isPublic: true } }, serveIndex);
    }
    app.get(
      "/favicon.ico",
      { config: { isPublic: true } },
      async (_request, reply) => reply.code(204).send(),
    );
    app.get<{ Params: { asset: string } }>(
      "/assets/:asset",
      {
        config: { isPublic: true, rateLimit: { max: 300, timeWindow: "1 minute" } },
        schema: {
          params: Type.Object(
            { asset: safeAssetName },
            { additionalProperties: false },
          ),
        },
      },
      async (request, reply) =>
        (
          reply as FastifyReply & {
            sendFile(filename: string, rootPath?: string): FastifyReply;
          }
        ).sendFile(request.params.asset, assetsRoot),
    );
  }

  return app;
}
