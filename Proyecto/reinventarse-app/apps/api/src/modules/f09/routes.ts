import { Type, type Static } from "@sinclair/typebox";
import {
  F09_FULL_REVIEW_ORIGIN,
  F09_GOOGLE_REVIEW_ORIGIN,
  PortalApplicationsSchema,
  PortalBalanceSchema,
  PortalCreditSchema,
  PortalEmailRequestSchema,
  PortalEmailStatusSchema,
  PortalExchangeSchema,
  PortalInvitationInputSchema,
  PortalInvitationLinkSchema,
  PortalInvitationLinkStatusSchema,
  PortalPendingCommandSchema,
  PortalMovementsSchema,
  PortalOperationSchema,
  PortalPurchaseReceiptSchema,
  PortalRevisionsSchema,
  PortalSessionSchema,
  PortalStatementSchema,
  PortalStatementQuerySchema,
  PortalStatusSchema,
  PublicFirebaseConfigSchema,
  SimulationRequestSchema,
  SimulationSchema,
  type PortalSession,
  type PortalStatementQuery,
  type PublicFirebaseConfig,
} from "@reinventarse/contracts";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import type { DatabaseSchema } from "../../database/types.js";
import { HttpError } from "../../http/errors.js";
import { workbookMime } from "../../exports/xlsx.js";
import { requireCsrf } from "../../http/request-integrity.js";
import { hasCapability } from "../security/domain/capabilities.js";
import { safeStringEqual } from "../security/domain/session.js";
import {
  PortalAccess,
  portalSessionMaxAgeSeconds,
  type PortalIdentityProvider,
  type PortalMail,
} from "./access.js";
import { PortalQueries } from "./queries.js";
import {
  readPortalOperation,
  readPortalPurchaseReceipt,
  readPortalRevisions,
} from "./details.js";
import { exportPortalMovements } from "./movements-export.js";

declare module "fastify" {
  interface FastifyContextConfig {
    isSupplierPortal?: boolean;
  }
  interface FastifyRequest {
    portalSession: Awaited<ReturnType<PortalAccess["authenticate"]>>;
  }
}
export interface PortalDependencies {
  database: Kysely<DatabaseSchema>;
  identity: PortalIdentityProvider;
  appOrigin: string;
  csrfSecret: string;
  mail?: PortalMail;
  firebaseConfig?: PublicFirebaseConfig;
  authMode?: PortalSession["authMode"];
  clock?: () => Date;
}

const uuid = Type.String({ format: "uuid" });
const supplier = Type.Object(
  { supplierId: uuid },
  { additionalProperties: false },
);
const origin = Type.Object({ originId: uuid }, { additionalProperties: false });
const application = Type.Object(
  { applicationId: uuid },
  { additionalProperties: false },
);
const page = Type.Object(
  { after: Type.Optional(uuid) },
  { additionalProperties: false },
);
type Page = Static<typeof page>;
type Supplier = Static<typeof supplier>;
const auth = { isSupplierPortal: true };
const emailLimit = {
  isPublic: true,
  rateLimit: { max: 8, timeWindow: "1 minute" },
};
const base = "/api/v1/portal";
const manage = "/api/v1/suppliers/:supplierId/portal-access";
const isolatedPortalCookies = new Map([
  [F09_GOOGLE_REVIEW_ORIGIN, "rv_supplier_google_review"],
  [F09_FULL_REVIEW_ORIGIN, "rv_supplier_full_review"],
]);

function staff(request: FastifyRequest) {
  const actor = request.adminSession?.actor;
  if (
    !actor ||
    !hasCapability(actor.role, actor.capabilities, "providerLinks.manage")
  )
    throw new HttpError(
      403,
      "PORTAL_MANAGEMENT_FORBIDDEN",
      "No tenés permiso para gestionar este acceso.",
    );
  return actor;
}

export function createPortalRuntime(deps: PortalDependencies) {
  const secure = new URL(deps.appOrigin).protocol === "https:";
  const cookie =
    isolatedPortalCookies.get(deps.appOrigin) ??
    (secure ? "__Host-rv_supplier" : "rv_supplier");
  const cookieOptions = {
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
  };
  const access = new PortalAccess(
    deps.database,
    deps.identity,
    deps.appOrigin,
    deps.csrfSecret,
    deps.mail,
    deps.clock,
  );
  const clear = (reply: FastifyReply) =>
    reply.clearCookie(cookie, cookieOptions);
  return { access, cookie, cookieOptions, clear };
}

export function registerPortalRoutes(
  app: FastifyInstance,
  deps: PortalDependencies,
  runtime: ReturnType<typeof createPortalRuntime>,
) {
  const { access, cookie, cookieOptions, clear } = runtime;
  const queries = new PortalQueries(deps.database);
  const authMode = deps.authMode ?? "firebase";

  function requireOrigin(request: FastifyRequest) {
    if (
      request.headers.origin !== deps.appOrigin ||
      request.headers["x-portal-request"] !== "1"
    )
      throw new HttpError(
        403,
        "CSRF_VALIDATION_FAILED",
        "Actualizá el portal e intentá nuevamente.",
      );
  }
  function requirePortalCsrf(request: FastifyRequest) {
    requireOrigin(request);
    const provided = request.headers["x-csrf-token"];
    const expected = request.portalSession?.csrfToken;
    if (
      typeof provided !== "string" ||
      !expected ||
      !safeStringEqual(expected, provided)
    )
      throw new HttpError(
        403,
        "CSRF_VALIDATION_FAILED",
        "Actualizá el portal e intentá nuevamente.",
      );
  }

  if (deps.firebaseConfig) {
    const firebaseConfig = deps.firebaseConfig;
    app.get(
      `${base}/public-config`,
      {
        config: { isPublic: true },
        schema: { response: { 200: PublicFirebaseConfigSchema } },
      },
      async () => firebaseConfig,
    );
  }

  app.get(
    `${base}/session`,
    {
      config: { isPublic: true },
      schema: { response: { 200: PortalSessionSchema } },
    },
    async (request, reply) => {
      const token = request.cookies[cookie];
      const result = token ? await access.authenticate(token) : null;
      if (token && !result) clear(reply);
      return {
        authMode,
        session: result
          ? { name: result.name, csrfToken: result.csrfToken }
          : null,
      };
    },
  );
  app.post<{ Body: Static<typeof PortalExchangeSchema> }>(
    `${base}/session`,
    {
      config: {
        isPublic: true,
        rateLimit: { max: 15, timeWindow: "1 minute" },
      },
      schema: {
        body: PortalExchangeSchema,
        response: { 200: PortalSessionSchema },
      },
    },
    async (request, reply) => {
      requireOrigin(request);
      const { token, session } = await access.exchange(
        request.body.idToken,
        request.body.invitation,
        request.cookies[cookie],
        request.body.verification,
      );
      reply.setCookie(cookie, token, {
        ...cookieOptions,
        maxAge: portalSessionMaxAgeSeconds,
      });
      return { authMode, session };
    },
  );
  app.post<{ Body: Static<typeof PortalInvitationLinkSchema> }>(
    `${base}/invitation-status`,
    {
      config: {
        isPublic: true,
        rateLimit: { max: 20, timeWindow: "1 minute" },
      },
      schema: {
        body: PortalInvitationLinkSchema,
        response: { 200: PortalInvitationLinkStatusSchema },
      },
    },
    (request) => {
      requireOrigin(request);
      return access.invitationLinkStatus(
        request.body.invitation,
        request.body.verification,
      );
    },
  );
  app.post<{ Body: Static<typeof PortalEmailRequestSchema> }>(
    `${base}/email`,
    {
      config: emailLimit,
      schema: {
        body: PortalEmailRequestSchema,
        response: { 202: PortalEmailStatusSchema },
      },
    },
    async (request, reply) => {
      requireOrigin(request);
      if (!deps.mail)
        throw new HttpError(
          503,
          "PORTAL_MAIL_UNAVAILABLE",
          "El correo del portal todavía no está disponible.",
        );
      if ("invitation" in request.body)
        return reply
          .code(202)
          .send(
            await access.requestInvitationEmail(
              request.body.invitation,
              request.body.email,
            ),
          );
      const { accepted, status } = await access.reserveSignInEmail(
        request.body.email,
      );
      // The response depends only on the allowance and never waits for a link lookup.
      if (accepted)
        void access.deliverLinkedSignInEmail(request.body.email).catch(() => {
          request.log.warn(
            { route: request.routeOptions.url },
            "portal_email_request_failed",
          );
        });
      return reply.code(202).send(status);
    },
  );
  app.delete(
    `${base}/session`,
    { config: { isPublic: true } },
    async (request, reply) => {
      requireOrigin(request);
      const token = request.cookies[cookie];
      const csrf = request.headers["x-csrf-token"];
      if (
        token &&
        (typeof csrf !== "string" || !safeStringEqual(access.csrf(token), csrf))
      )
        throw new HttpError(
          403,
          "CSRF_VALIDATION_FAILED",
          "Actualizá el portal e intentá nuevamente.",
        );
      if (token) await access.logout(token);
      clear(reply);
      return reply.code(204).send();
    },
  );

  app.get<{ Querystring: Page }>(
    `${base}/balance`,
    {
      config: auth,
      schema: { querystring: page, response: { 200: PortalBalanceSchema } },
    },
    (request) =>
      queries.balance(request.portalSession!.supplierId, request.query.after),
  );
  app.get<{ Querystring: Page }>(
    `${base}/movements`,
    {
      config: auth,
      schema: { querystring: page, response: { 200: PortalMovementsSchema } },
    },
    (request) =>
      queries.movements(request.portalSession!.supplierId, request.query.after),
  );
  app.get(
    `${base}/movements/export`,
    { config: auth },
    async (request, reply) => {
      const file = await exportPortalMovements(
        deps.database,
        request.portalSession!.supplierId,
      );
      return reply
        .type(workbookMime)
        .header(
          "content-disposition",
          'attachment; filename="reinventarse-movimientos.xlsx"',
        )
        .send(file);
    },
  );
  app.get<{ Params: Static<typeof application>; Querystring: Page }>(
    `${base}/operations/:applicationId`,
    {
      config: auth,
      schema: {
        params: application,
        querystring: page,
        response: { 200: PortalOperationSchema },
      },
    },
    (request) =>
      readPortalOperation(
        deps.database,
        request.portalSession!.supplierId,
        request.params.applicationId,
        request.query.after,
      ),
  );
  app.get<{ Params: Static<typeof application> }>(
    `${base}/operations/:applicationId/receipt`,
    {
      config: auth,
      schema: {
        params: application,
        response: { 200: PortalPurchaseReceiptSchema },
      },
    },
    (request) =>
      readPortalPurchaseReceipt(
        deps.database,
        request.portalSession!.supplierId,
        request.params.applicationId,
      ),
  );
  app.get<{ Params: Static<typeof origin>; Querystring: Page }>(
    `${base}/statement/:originId/revisions`,
    {
      config: auth,
      schema: {
        params: origin,
        querystring: page,
        response: { 200: PortalRevisionsSchema },
      },
    },
    (request) =>
      readPortalRevisions(
        deps.database,
        request.portalSession!.supplierId,
        request.params.originId,
        request.query.after,
      ),
  );
  app.get<{ Params: Static<typeof origin> }>(
    `${base}/statement/:originId/credit`,
    {
      config: auth,
      schema: { params: origin, response: { 200: PortalCreditSchema } },
    },
    (request) =>
      queries.credit(
        request.portalSession!.supplierId,
        request.params.originId,
      ),
  );
  app.get<{ Querystring: PortalStatementQuery }>(
    `${base}/statement`,
    {
      config: auth,
      schema: {
        querystring: PortalStatementQuerySchema,
        response: { 200: PortalStatementSchema },
      },
    },
    (request) =>
      queries.statement(request.portalSession!.supplierId, request.query),
  );
  app.get<{ Params: Static<typeof origin>; Querystring: Page }>(
    `${base}/statement/:originId`,
    {
      config: auth,
      schema: {
        params: origin,
        querystring: page,
        response: { 200: PortalApplicationsSchema },
      },
    },
    (request) =>
      queries.applications(
        request.portalSession!.supplierId,
        request.params.originId,
        request.query.after,
      ),
  );
  app.post<{ Body: Static<typeof SimulationRequestSchema> }>(
    `${base}/simulations`,
    {
      config: auth,
      schema: {
        body: SimulationRequestSchema,
        response: { 200: SimulationSchema },
      },
    },
    (request) => {
      requirePortalCsrf(request);
      return queries.simulate(request.portalSession!.supplierId, request.body);
    },
  );

  app.get<{ Params: Supplier }>(
    manage,
    {
      schema: { params: supplier, response: { 200: PortalStatusSchema } },
    },
    (request) => {
      staff(request);
      return access.status(request.params.supplierId);
    },
  );
  app.post<{
    Params: Supplier;
    Body: Static<typeof PortalInvitationInputSchema>;
  }>(
    `${manage}/invitations`,
    {
      config: { rateLimit: { max: 12, timeWindow: "1 minute" } },
      schema: {
        params: supplier,
        body: PortalInvitationInputSchema,
        response: { 202: PortalStatusSchema },
      },
    },
    async (request, reply) => {
      requireCsrf(request, deps.appOrigin);
      await access.invite(
        staff(request),
        request.params.supplierId,
        request.body,
      );
      return reply
        .code(202)
        .send(await access.status(request.params.supplierId));
    },
  );
  for (const action of ["resend", "cancel"] as const) {
    app.post<{
      Params: Supplier;
      Body: Static<typeof PortalPendingCommandSchema>;
    }>(
      `${manage}/invitations/${action}`,
      {
        config: { rateLimit: { max: 12, timeWindow: "1 minute" } },
        schema: {
          params: supplier,
          body: PortalPendingCommandSchema,
          response: { 200: PortalStatusSchema },
        },
      },
      async (request) => {
        requireCsrf(request, deps.appOrigin);
        await access.managePending(
          staff(request),
          request.params.supplierId,
          request.body.revision,
          action,
        );
        return access.status(request.params.supplierId);
      },
    );
  }
  app.delete<{ Params: Supplier }>(
    manage,
    {
      schema: { params: supplier, response: { 200: PortalStatusSchema } },
    },
    async (request) => {
      requireCsrf(request, deps.appOrigin);
      await access.disable(staff(request), request.params.supplierId);
      return access.status(request.params.supplierId);
    },
  );
}
