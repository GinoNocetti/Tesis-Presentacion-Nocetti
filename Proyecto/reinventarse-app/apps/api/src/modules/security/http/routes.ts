import type { Kysely } from "kysely";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import {
  ActionSucceededSchema,
  CreateStaffRequestSchema,
  CurrentSessionSchema,
  F09_EXTERNAL_ORIGINS,
  LoginChallengeSchema,
  LoginRequestSchema,
  PublicFirebaseConfigSchema,
  StaffAccountSchema,
  StaffListSchema,
  UpdateStaffRequestSchema,
} from "@reinventarse/contracts";
import type { DatabaseSchema } from "../../../database/types.js";
import { HttpError } from "../../../http/errors.js";
import {
  AdminSessionService,
  type ActiveAdminSession,
  type StaffActor,
} from "../application/admin-session-service.js";
import {
  FirebaseIdentityUnavailableError,
  InvalidFirebaseIdentityError,
  type FirebaseIdentityProvider,
} from "../application/identity-provider.js";
import { StaffService } from "../application/staff-service.js";
import { LOGIN_CHALLENGE_TTL_MS, safeStringEqual } from "../domain/session.js";
import { hasCapability } from "../domain/capabilities.js";
import {
  LoginChallengeCapacityError,
  LoginChallengeStore,
} from "../domain/login-challenge.js";

export interface SecurityHttpDependencies {
  readonly database: Kysely<DatabaseSchema>;
  readonly identity: FirebaseIdentityProvider;
  readonly appOrigin: string;
  readonly csrfSecret: string;
  readonly production: boolean;
  readonly firebaseWebApiKey: string;
  readonly firebaseWebAppId: string;
}

export interface SecurityHttpRuntime {
  readonly sessions: AdminSessionService;
  readonly staff: StaffService;
  readonly sessionCookieName: string;
  readonly sessionCookieOptions: CookieOptions;
  readonly challengeCookieName: string;
  readonly challengeCookieOptions: CookieOptions;
  readonly secure: boolean;
  readonly challengeStore: LoginChallengeStore;
}

export interface CookieOptions {
  readonly httpOnly: true;
  readonly secure: boolean;
  readonly sameSite: "lax";
  readonly path: "/";
  readonly maxAge: number;
}

const emptyBodySchema = Type.Object({}, { additionalProperties: false });
const staffListQuerySchema = Type.Object(
  {
    page: Type.Optional(
      Type.String({ pattern: "^(?:[1-9][0-9]{0,3}|10000)$" }),
    ),
    pageSize: Type.Optional(Type.String({ pattern: "^(?:[1-9][0-9]?|100)$" })),
  },
  { additionalProperties: false },
);

function toActorDto(session: ActiveAdminSession) {
  const { actor } = session;
  return {
    id: actor.id,
    email: actor.email,
    displayName: actor.displayName,
    role: actor.role,
    capabilities: [...actor.capabilities],
    expiresAt: actor.expiresAt.toISOString(),
  };
}

function toSessionDto(session: ActiveAdminSession) {
  return { actor: toActorDto(session), csrfToken: session.csrfToken };
}

function requireOrigin(request: FastifyRequest, expectedOrigin: string): void {
  if (request.headers.origin !== expectedOrigin) {
    throw new HttpError(
      403,
      "ORIGIN_NOT_ALLOWED",
      "El origen de esta solicitud no está autorizado.",
    );
  }
}

function requireCsrf(
  request: FastifyRequest,
  expectedOrigin: string,
  sessionCookieName: string,
): void {
  requireOrigin(request, expectedOrigin);
  const active = request.adminSession;
  const sessionToken = request.cookies[sessionCookieName];
  const provided = request.headers["x-csrf-token"];
  if (
    !active ||
    !sessionToken ||
    typeof provided !== "string" ||
    !safeStringEqual(provided, active.csrfToken)
  ) {
    throw new HttpError(
      403,
      "CSRF_VALIDATION_FAILED",
      "No pudimos validar esta solicitud. Actualizá la página e intentá nuevamente.",
    );
  }
  if (provided.length !== 43) {
    throw new HttpError(
      403,
      "CSRF_VALIDATION_FAILED",
      "No pudimos validar esta solicitud. Actualizá la página e intentá nuevamente.",
    );
  }
}

function mapIdentityFailure(error: unknown): never {
  if (error instanceof InvalidFirebaseIdentityError) {
    throw new HttpError(
      401,
      "GOOGLE_IDENTITY_INVALID",
      "No pudimos verificar tu inicio de sesión con Google.",
    );
  }
  if (error instanceof FirebaseIdentityUnavailableError) {
    throw new HttpError(
      503,
      "IDENTITY_PROVIDER_UNAVAILABLE",
      "Firebase Authentication no está disponible. Intentá nuevamente.",
    );
  }
  throw error;
}

function clearSessionCookie(
  reply: FastifyReply,
  cookieName: string,
  options: CookieOptions,
): void {
  reply.clearCookie(cookieName, {
    path: options.path,
    secure: options.secure,
    httpOnly: options.httpOnly,
    sameSite: options.sameSite,
  });
}

export function createSecurityHttpRuntime(
  dependencies: SecurityHttpDependencies,
): SecurityHttpRuntime {
  const sessions = new AdminSessionService(
    dependencies.database,
    dependencies.identity,
    dependencies.csrfSecret,
  );
  const staff = new StaffService(dependencies.database, dependencies.identity);
  const origin = new URL(dependencies.appOrigin);
  const secure = origin.protocol === "https:";
  // Host-only cookies are shared across ports. The F09 trials use distinct databases on localhost.
  const trialSuffix = F09_EXTERNAL_ORIGINS.includes(origin.origin)
    ? `_f09_${origin.port}`
    : "";
  const sessionCookieName = dependencies.production
    ? "__Host-reinventarse_session"
    : `rv_session${trialSuffix}`;
  const challengeCookieName = dependencies.production
    ? "__Host-reinventarse_login_challenge"
    : `rv_login_challenge${trialSuffix}`;
  const sessionCookieOptions: CookieOptions = {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: 8 * 60 * 60,
  };
  const challengeCookieOptions: CookieOptions = {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: LOGIN_CHALLENGE_TTL_MS / 1_000,
  };
  const challengeStore = new LoginChallengeStore(
    dependencies.csrfSecret,
    LOGIN_CHALLENGE_TTL_MS,
  );

  return {
    sessions,
    staff,
    sessionCookieName,
    sessionCookieOptions,
    challengeCookieName,
    challengeCookieOptions,
    secure,
    challengeStore,
  };
}

export function registerSecurityRoutes(
  app: FastifyInstance,
  dependencies: SecurityHttpDependencies,
  runtime: SecurityHttpRuntime,
  firebaseProjectId: string,
): void {
  const {
    sessions,
    staff,
    sessionCookieName,
    sessionCookieOptions,
    challengeCookieName,
    challengeCookieOptions,
    secure,
    challengeStore,
  } = runtime;

  app.get(
    "/api/v1/public-config",
    {
      config: { isPublic: true },
      schema: { response: { 200: PublicFirebaseConfigSchema } },
    },
    async () => {
      if (
        !dependencies.firebaseWebApiKey ||
        !/^1:\d+:web:[a-f0-9]+$/.test(dependencies.firebaseWebAppId)
      ) {
        throw new HttpError(
          503,
          "FIREBASE_WEB_CONFIG_UNAVAILABLE",
          "La configuración de inicio con Google todavía no está disponible.",
        );
      }
      return {
        apiKey: dependencies.firebaseWebApiKey,
        authDomain: `${firebaseProjectId}.firebaseapp.com`,
        projectId: firebaseProjectId,
        appId: dependencies.firebaseWebAppId,
      };
    },
  );

  app.get(
    "/api/v1/auth/challenge",
    {
      config: {
        isPublic: true,
        rateLimit: { max: 12, timeWindow: "1 minute" },
      },
      schema: { response: { 200: LoginChallengeSchema } },
    },
    async (_request, reply) => {
      try {
        const challenge = challengeStore.issue(new Date());
        reply.setCookie(challengeCookieName, challenge.nonce, {
          httpOnly: true,
          secure,
          sameSite: "lax",
          path: "/",
          maxAge: LOGIN_CHALLENGE_TTL_MS / 1_000,
        });
        return {
          csrfToken: challenge.csrfToken,
          expiresAt: challenge.expiresAt.toISOString(),
        };
      } catch (error) {
        if (error instanceof LoginChallengeCapacityError) {
          throw new HttpError(
            503,
            "LOGIN_CHALLENGE_CAPACITY_REACHED",
            "El inicio de sesión está temporalmente ocupado.",
          );
        }
        throw error;
      }
    },
  );

  app.post<{ Body: Static<typeof LoginRequestSchema> }>(
    "/api/v1/auth/session",
    {
      config: {
        isPublic: true,
        rateLimit: { max: 10, timeWindow: "1 minute" },
      },
      schema: {
        body: LoginRequestSchema,
        response: { 200: CurrentSessionSchema },
      },
    },
    async (request, reply) => {
      requireOrigin(request, dependencies.appOrigin);
      const nonce = request.cookies[challengeCookieName];
      const csrfToken = request.headers["x-csrf-token"];
      const validChallenge =
        nonce &&
        typeof csrfToken === "string" &&
        challengeStore.consume(nonce, csrfToken, new Date());
      clearSessionCookie(reply, challengeCookieName, challengeCookieOptions);
      if (!validChallenge) {
        throw new HttpError(
          403,
          "LOGIN_CHALLENGE_INVALID",
          "La solicitud de inicio venció. Volvé a intentarlo.",
        );
      }

      let identity: Awaited<
        ReturnType<FirebaseIdentityProvider["verifyGoogleIdToken"]>
      >;
      try {
        identity = await dependencies.identity.verifyGoogleIdToken(
          request.body.idToken,
        );
      } catch (error) {
        mapIdentityFailure(error);
      }
      const result = await sessions.create(identity, new Date());
      reply.setCookie(sessionCookieName, result.token, sessionCookieOptions);
      return { session: toSessionDto(result.session) };
    },
  );

  app.get(
    "/api/v1/auth/session",
    {
      config: { isPublic: true },
      schema: { response: { 200: CurrentSessionSchema } },
    },
    async (request, reply) => {
      const token = request.cookies[sessionCookieName];
      if (!token) return { session: null };
      const active = await sessions.authenticate(token, new Date());
      if (!active) {
        clearSessionCookie(reply, sessionCookieName, sessionCookieOptions);
        return { session: null };
      }
      return { session: toSessionDto(active) };
    },
  );

  const csrfPreHandler = async (request: FastifyRequest) => {
    requireCsrf(request, dependencies.appOrigin, sessionCookieName);
  };

  app.post(
    "/api/v1/auth/logout",
    {
      preHandler: csrfPreHandler,
      schema: {
        body: emptyBodySchema,
        response: { 200: ActionSucceededSchema },
      },
    },
    async (request, reply) => {
      await sessions.logout(
        request.adminSession!.actor.sessionTokenHash,
        new Date(),
      );
      clearSessionCookie(reply, sessionCookieName, sessionCookieOptions);
      return { ok: true as const };
    },
  );

  app.post(
    "/api/v1/auth/activity",
    {
      preHandler: csrfPreHandler,
      schema: {
        body: emptyBodySchema,
        response: { 200: ActionSucceededSchema },
      },
    },
    async (request, reply) => {
      const active = request.adminSession!;
      if (
        !(await sessions.recordActivity(
          active.actor.sessionTokenHash,
          new Date(),
        ))
      ) {
        clearSessionCookie(reply, sessionCookieName, sessionCookieOptions);
        throw new HttpError(
          401,
          "ADMIN_SESSION_INVALID",
          "La sesión venció. Volvé a iniciar sesión.",
        );
      }
      return { ok: true as const };
    },
  );

  const requireStaffManagement = (actor: StaffActor) => {
    if (
      !hasCapability(actor.role, actor.capabilities, "security.staff.manage")
    ) {
      throw new HttpError(
        403,
        "STAFF_MANAGEMENT_FORBIDDEN",
        "Solo una Socia puede administrar accesos.",
      );
    }
  };

  app.get<{ Querystring: Static<typeof staffListQuerySchema> }>(
    "/api/v1/staff",
    {
      schema: {
        querystring: staffListQuerySchema,
        response: { 200: StaffListSchema },
      },
    },
    async (request) => {
      const actor = request.adminSession!.actor;
      requireStaffManagement(actor);
      return staff.list({
        page: Number(request.query.page ?? 1),
        pageSize: Number(request.query.pageSize ?? 50),
      });
    },
  );

  app.post<{ Body: Static<typeof CreateStaffRequestSchema> }>(
    "/api/v1/staff",
    {
      preHandler: csrfPreHandler,
      schema: {
        body: CreateStaffRequestSchema,
        response: { 201: StaffAccountSchema },
      },
    },
    async (request, reply) => {
      const actor = request.adminSession!.actor;
      requireStaffManagement(actor);
      const account = await staff.create(request.body, actor, request.id);
      return reply.code(201).send(account);
    },
  );

  app.patch<{
    Params: { id: string };
    Body: Static<typeof UpdateStaffRequestSchema>;
  }>(
    "/api/v1/staff/:id",
    {
      preHandler: csrfPreHandler,
      schema: {
        params: Type.Object(
          { id: Type.String({ format: "uuid" }) },
          { additionalProperties: false },
        ),
        body: UpdateStaffRequestSchema,
        response: { 200: StaffAccountSchema },
      },
    },
    async (request) => {
      const actor = request.adminSession!.actor;
      requireStaffManagement(actor);
      return staff.update(request.params.id, request.body, actor, request.id);
    },
  );
}
