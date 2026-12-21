import { randomUUID } from "node:crypto";
import {
  F09_EXTERNAL_ORIGIN,
  F09_RECOVERY_ORIGIN,
  OPENING_BALANCES_CAPABILITY,
  OPENING_FUND_CAPABILITY,
} from "@reinventarse/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../app/build-app.js";
import { parseConfig } from "../../config.js";
import {
  createDatabase,
  withCoordinatedTransaction,
} from "../../database/connection.js";
import {
  runMigrations,
  verifyDatabaseConnection,
} from "../../database/migrate.js";
import { requireLocalIntegrationDatabaseUrl } from "../../database/integration-url.js";
import { hashOpaqueToken } from "./domain/session.js";
import {
  InvalidFirebaseIdentityError,
  type FirebaseIdentityProvider,
  type GoogleAccountRecord,
  type VerifiedGoogleIdentity,
} from "./application/identity-provider.js";
import { recoverDisabledSociaAccess } from "./application/recover-socia-access.js";

const databaseUrl = requireLocalIntegrationDatabaseUrl(
  process.env.TEST_DATABASE_URL,
);
const config = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: databaseUrl,
  DATABASE_POOL_MAX: "5",
  DATABASE_SSL_MODE: "disable",
  LOG_LEVEL: "silent",
});
const runtime = createDatabase(config);
const origin = "http://localhost:5173";
const csrfSecret = "synthetic-test-only-csrf-secret-48-characters-long";
const sociaId = randomUUID();
const recoverableSociaId = randomUUID();
const employeeId = randomUUID();
const sociaUid = `synthetic-socia-${sociaId}`;
const recoverableSociaUid = `synthetic-recoverable-socia-${recoverableSociaId}`;
const employeeUid = `synthetic-employee-${employeeId}`;
const sociaEmail = "socia.synthetic@example.invalid";
const recoverableSociaEmail = "recoverable-socia.synthetic@example.invalid";
const employeeEmail = "employee.synthetic@example.invalid";
const linkedAccountIds: string[] = [sociaId, recoverableSociaId];
type TestApp = Awaited<ReturnType<typeof buildApp>>;
let app: TestApp | undefined;

const users: Readonly<Record<string, GoogleAccountRecord>> = {
  [sociaUid]: {
    uid: sociaUid,
    email: sociaEmail,
    emailVerified: true,
    displayName: "Socia sintética",
    disabled: false,
    isGoogleAccount: true,
    tokensValidAfterTime: null,
  },
  [employeeUid]: {
    uid: employeeUid,
    email: employeeEmail,
    emailVerified: true,
    displayName: "Empleada sintética",
    disabled: false,
    isGoogleAccount: true,
    tokensValidAfterTime: null,
  },
  [recoverableSociaUid]: {
    uid: recoverableSociaUid,
    email: recoverableSociaEmail,
    emailVerified: true,
    displayName: "Socia de recuperación sintética",
    disabled: false,
    isGoogleAccount: true,
    tokensValidAfterTime: null,
  },
};

const identities: Readonly<Record<string, VerifiedGoogleIdentity>> = {
  "synthetic-socia-token": {
    uid: sociaUid,
    email: sociaEmail,
    displayName: "Socia sintética",
    authTime: new Date(),
  },
  "synthetic-employee-token": {
    uid: employeeUid,
    email: employeeEmail,
    displayName: "Empleada sintética",
    authTime: new Date(),
  },
  "synthetic-unlinked-token": {
    uid: "synthetic-unlinked-uid",
    email: "unlinked.synthetic@example.invalid",
    displayName: "Identidad no vinculada",
    authTime: new Date(),
  },
};

const identityProvider: FirebaseIdentityProvider = {
  async verifyGoogleIdToken(token) {
    const identity = identities[token];
    if (!identity) throw new InvalidFirebaseIdentityError();
    return identity;
  },
  async getUserByUid(uid) {
    return users[uid] ?? null;
  },
  async findGoogleUserByVerifiedEmail(email) {
    return Object.values(users).find((user) => user.email === email) ?? null;
  },
};

beforeAll(async () => {
  await verifyDatabaseConnection(runtime.pool);
  await runMigrations(runtime);
  await runtime.database
    .insertInto("staff_accounts")
    .values([
      {
        id: sociaId,
        firebase_uid: sociaUid,
        email: sociaEmail,
        email_normalized: sociaEmail,
        display_name: "Socia sintética",
        role: "socia",
        is_enabled: true,
        capabilities: [],
        created_at: new Date(),
        created_by_staff_id: null,
        updated_at: new Date(),
        updated_by_staff_id: null,
      },
      {
        id: recoverableSociaId,
        firebase_uid: recoverableSociaUid,
        email: recoverableSociaEmail,
        email_normalized: recoverableSociaEmail,
        display_name: "Socia de recuperación sintética",
        role: "socia",
        is_enabled: false,
        capabilities: [],
        created_at: new Date(),
        created_by_staff_id: null,
        updated_at: new Date(),
        updated_by_staff_id: null,
      },
    ])
    .execute();
  app = await buildApp({
    config: { logLevel: "silent" },
    loggerEnabled: false,
    checkDatabase: () => verifyDatabaseConnection(runtime.pool),
    security: {
      database: runtime.database,
      identity: identityProvider,
      appOrigin: origin,
      csrfSecret,
      production: false,
      firebaseWebApiKey: "synthetic-public-firebase-api-key",
      firebaseWebAppId: "1:123456789:web:0123456789abcdef",
    },
    economics: { database: runtime.database, appOrigin: origin },
  });
});

afterAll(async () => {
  await app?.close();
  if (linkedAccountIds.length > 0) {
    await runtime.database
      .updateTable("staff_accounts")
      .set({ created_by_staff_id: null, updated_by_staff_id: null })
      .where("id", "in", linkedAccountIds)
      .execute();
    await runtime.database
      .deleteFrom("staff_audit_events")
      .where("target_staff_id", "in", linkedAccountIds)
      .execute();
    await runtime.database
      .deleteFrom("admin_sessions")
      .where("staff_id", "in", linkedAccountIds)
      .execute();
    await runtime.database
      .deleteFrom("staff_accounts")
      .where("id", "in", linkedAccountIds)
      .execute();
  }
  await runtime.close();
});

function firstCookie(
  response: {
    readonly headers: Readonly<Record<string, unknown>>;
  },
  name: string,
): string {
  const value = response.headers["set-cookie"];
  const entries = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/,(?=\s*(?:rv_|__Host-reinventarse_))/)
      : [];
  const setCookie = entries.find(
    (entry): entry is string =>
      typeof entry === "string" && entry.startsWith(`${name}=`),
  );
  if (!setCookie) throw new Error(`Expected a ${name} cookie.`);
  const match = new RegExp(`^${name}=([^;]+)`).exec(setCookie);
  if (!match?.[1]) throw new Error("Expected the named cookie");
  return `${name}=${match[1]}`;
}

async function signIn(
  server: TestApp,
  token: string,
): Promise<{
  readonly response: Awaited<ReturnType<TestApp["inject"]>>;
  readonly cookie: string;
  readonly csrfToken: string;
}> {
  const challengeResponse = await server.inject({
    method: "GET",
    url: "/api/v1/auth/challenge",
  });
  const challenge = challengeResponse.json<{ csrfToken: string }>();
  const challengeCookie = firstCookie(challengeResponse, "rv_login_challenge");
  const response = await server.inject({
    method: "POST",
    url: "/api/v1/auth/session",
    headers: {
      origin,
      cookie: challengeCookie,
      "x-csrf-token": challenge.csrfToken,
    },
    payload: { idToken: token },
  });
  if (response.statusCode !== 200) {
    const code = response.json<{ error?: { code?: string } }>().error?.code;
    throw new Error(
      `Synthetic sign-in failed with HTTP ${response.statusCode} (${code ?? "unknown"}).`,
    );
  }
  return {
    response,
    cookie: firstCookie(response, "rv_session"),
    csrfToken: response.json<{ session: { csrfToken: string } }>().session
      .csrfToken,
  };
}

describe("F02 Firebase-backed local sessions and staff authorization", () => {
  it("restores each F09 host-only session after login, reload and logout on the other port", async () => {
    const ports = [F09_EXTERNAL_ORIGIN, F09_RECOVERY_ORIGIN];
    const apps = await Promise.all(
      ports.map((appOrigin) =>
        buildApp({
          config: { logLevel: "silent" },
          loggerEnabled: false,
          checkDatabase: async () => {},
          security: {
            database: runtime.database,
            identity: identityProvider,
            appOrigin,
            csrfSecret,
            production: false,
            firebaseWebApiKey: "",
            firebaseWebAppId: "",
          },
        }),
      ),
    );
    // Browsers share host-only cookies between ports on the same hostname.
    const sharedCookies = new Map<string, string>();
    const issuedSessionHashes = new Set<string>();
    const cookieHeader = () =>
      Array.from(sharedCookies, ([key, value]) => `${key}=${value}`).join("; ");
    const storeCookies = (response: Awaited<ReturnType<TestApp["inject"]>>) => {
      for (const cookie of response.cookies) {
        if (cookie.maxAge === 0 || !cookie.value)
          sharedCookies.delete(cookie.name);
        else {
          sharedCookies.set(cookie.name, cookie.value);
          if (/^rv_session(?:_f09_\d+)?$/.test(cookie.name)) {
            issuedSessionHashes.add(hashOpaqueToken(cookie.value));
          }
        }
      }
    };
    try {
      const sessions = [];
      for (const [index, server] of apps.entries()) {
        const challenge = await server.inject({
          url: "/api/v1/auth/challenge",
        });
        expect(challenge.statusCode).toBe(200);
        storeCookies(challenge);
        const response = await server.inject({
          method: "POST",
          url: "/api/v1/auth/session",
          headers: {
            origin: ports[index]!,
            cookie: cookieHeader(),
            "x-csrf-token": challenge.json<{ csrfToken: string }>().csrfToken,
          },
          payload: { idToken: "synthetic-socia-token" },
        });
        expect(response.statusCode).toBe(200);
        storeCookies(response);
        sessions.push(
          response.json<{ session: { csrfToken: string } }>().session.csrfToken,
        );
      }
      expect(sessions[0]).not.toBe(sessions[1]);
      for (const [index, server] of apps.entries()) {
        const reload = await server.inject({
          url: "/api/v1/auth/session",
          headers: { cookie: cookieHeader() },
        });
        expect(reload.statusCode).toBe(200);
        expect(
          reload.json<{ session?: { csrfToken: string } }>().session
            ?.csrfToken === sessions[index],
        ).toBe(true);
        const activity = await server.inject({
          method: "POST",
          url: "/api/v1/auth/activity",
          headers: {
            origin: ports[index]!,
            cookie: cookieHeader(),
            "x-csrf-token": sessions[index]!,
          },
          payload: {},
        });
        expect(activity.statusCode).toBe(200);
      }
      const logout = await apps[1]!.inject({
        method: "POST",
        url: "/api/v1/auth/logout",
        headers: {
          origin: ports[1]!,
          cookie: cookieHeader(),
          "x-csrf-token": sessions[1]!,
        },
        payload: {},
      });
      expect(logout.statusCode).toBe(200);
      storeCookies(logout);
      const stillActive = await apps[0]!.inject({
        url: "/api/v1/auth/session",
        headers: { cookie: cookieHeader() },
      });
      expect(
        stillActive.json<{ session?: { csrfToken: string } }>().session
          ?.csrfToken === sessions[0],
      ).toBe(true);
      expect(
        (
          await apps[1]!.inject({
            url: "/api/v1/auth/session",
            headers: { cookie: cookieHeader() },
          })
        ).json(),
      ).toEqual({ session: null });

      const challenges = [];
      for (const server of apps) {
        const challenge = await server.inject({
          url: "/api/v1/auth/challenge",
        });
        expect(challenge.statusCode).toBe(200);
        storeCookies(challenge);
        challenges.push(challenge.json<{ csrfToken: string }>().csrfToken);
      }
      for (const [index, server] of apps.entries()) {
        const response = await server.inject({
          method: "POST",
          url: "/api/v1/auth/session",
          headers: {
            origin: ports[index]!,
            cookie: cookieHeader(),
            "x-csrf-token": challenges[index]!,
          },
          payload: { idToken: "synthetic-socia-token" },
        });
        expect(response.statusCode).toBe(200);
        storeCookies(response);
      }
    } finally {
      await Promise.all(apps.map((server) => server.close()));
      if (issuedSessionHashes.size) {
        await runtime.database
          .deleteFrom("admin_sessions")
          .where("session_token_hash", "in", [...issuedSessionHashes])
          .execute();
      }
    }
  });

  it("recovers only a disabled, previously linked Socia and revokes old sessions", async () => {
    const now = new Date();
    const tokenHash = hashOpaqueToken("synthetic-recovery-session-token");
    await runtime.database
      .insertInto("admin_sessions")
      .values({
        session_token_hash: tokenHash,
        staff_id: recoverableSociaId,
        firebase_auth_time: new Date(now.getTime() - 60_000),
        created_at: new Date(now.getTime() - 60_000),
        last_active_at: new Date(now.getTime() - 30_000),
        firebase_checked_at: new Date(now.getTime() - 30_000),
        expires_at: new Date(now.getTime() + 60 * 60_000),
        revoked_at: null,
      })
      .execute();

    await recoverDisabledSociaAccess({
      database: runtime.database,
      identity: identityProvider,
      email: recoverableSociaEmail,
      now,
    });

    const account = await runtime.database
      .selectFrom("staff_accounts")
      .select(["role", "is_enabled"])
      .where("id", "=", recoverableSociaId)
      .executeTakeFirstOrThrow();
    const session = await runtime.database
      .selectFrom("admin_sessions")
      .select("revoked_at")
      .where("session_token_hash", "=", tokenHash)
      .executeTakeFirstOrThrow();
    const audit = await runtime.database
      .selectFrom("staff_audit_events")
      .select(["actor_staff_id", "action", "before_state", "after_state"])
      .where("target_staff_id", "=", recoverableSociaId)
      .executeTakeFirstOrThrow();

    expect(account).toEqual({ role: "socia", is_enabled: true });
    expect(session.revoked_at).toEqual(now);
    expect(audit).toMatchObject({
      actor_staff_id: null,
      action: "enabled",
      before_state: { role: "socia", isEnabled: false, capabilities: [] },
      after_state: { role: "socia", isEnabled: true, capabilities: [] },
    });
    await expect(
      recoverDisabledSociaAccess({
        database: runtime.database,
        identity: identityProvider,
        email: recoverableSociaEmail,
        now,
      }),
    ).rejects.toMatchObject({ code: "SOCIA_ALREADY_ENABLED" });
  });

  it("uses only the replacement project's public configuration", async () => {
    const response = await app!.inject({
      method: "GET",
      url: "/api/v1/public-config",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      projectId: "reinventarse---demo",
      authDomain: "reinventarse---demo.firebaseapp.com",
      appId: "1:123456789:web:0123456789abcdef",
    });
  });

  it("requires a session for private routes and rejects an unlinked Google identity", async () => {
    const anonymous = await app!.inject({
      method: "GET",
      url: "/api/v1/staff",
    });
    expect(anonymous.statusCode).toBe(401);

    const challengeResponse = await app!.inject({
      method: "GET",
      url: "/api/v1/auth/challenge",
    });
    const challenge = challengeResponse.json<{ csrfToken: string }>();
    const rejected = await app!.inject({
      method: "POST",
      url: "/api/v1/auth/session",
      headers: {
        origin,
        cookie: firstCookie(challengeResponse, "rv_login_challenge"),
        "x-csrf-token": challenge.csrfToken,
      },
      payload: { idToken: "synthetic-unlinked-token" },
    });
    expect(rejected.statusCode).toBe(403);
    expect(rejected.json()).toMatchObject({
      error: { code: "ADMIN_ACCESS_DENIED" },
    });
    expect(rejected.headers["set-cookie"]).toContain("rv_login_challenge=");
  });

  it("links staff only through Socia, applies employee limits, revokes sessions, and enforces CSRF", async () => {
    const login = await signIn(app!, "synthetic-socia-token");
    expect(login.response.statusCode).toBe(200);
    const sessionCookie = firstCookie(login.response, "rv_session");
    const listed = await app!.inject({
      method: "GET",
      url: "/api/v1/staff?page=1&pageSize=100",
      headers: { cookie: sessionCookie },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toMatchObject({ page: 1, pageSize: 100 });
    for (const query of [
      "page=0",
      "page=10001",
      "pageSize=101",
      "page=1&page=2",
    ]) {
      const rejected = await app!.inject({
        method: "GET",
        url: `/api/v1/staff?${query}`,
        headers: { cookie: sessionCookie },
      });
      expect(rejected.statusCode).toBe(400);
    }
    const hashRows = await runtime.database
      .selectFrom("admin_sessions")
      .select("session_token_hash")
      .where("staff_id", "=", sociaId)
      .execute();
    const rawToken = sessionCookie.slice("rv_session=".length);
    expect(hashRows).toHaveLength(1);
    expect(hashRows[0]?.session_token_hash).not.toBe(rawToken);
    expect(hashRows[0]?.session_token_hash).toMatch(/^[a-f0-9]{64}$/);

    const noCsrf = await app!.inject({
      method: "POST",
      url: "/api/v1/staff",
      headers: { cookie: sessionCookie, origin },
      payload: {
        email: employeeEmail,
        role: "empleada",
        capabilities: ["suppliers.read"],
      },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json()).toMatchObject({
      error: { code: "CSRF_VALIDATION_FAILED" },
    });

    const capabilities = [
      "suppliers.read",
      OPENING_FUND_CAPABILITY,
      OPENING_BALANCES_CAPABILITY,
    ];
    const created = await app!.inject({
      method: "POST",
      url: "/api/v1/staff",
      headers: {
        cookie: sessionCookie,
        origin,
        "x-csrf-token": login.csrfToken,
      },
      payload: {
        email: employeeEmail,
        role: "empleada",
        capabilities,
      },
    });
    expect(created.statusCode).toBe(201);
    const employee = created.json<{
      id: string;
      role: string;
      capabilities: string[];
    }>();
    employeeIdForCleanup(employee.id);
    expect(employee).toMatchObject({
      role: "empleada",
      capabilities: expect.arrayContaining(capabilities),
    });

    const audit = await runtime.database
      .selectFrom("staff_audit_events")
      .select(["actor_staff_id", "action", "after_state"])
      .where("target_staff_id", "=", employee.id)
      .executeTakeFirstOrThrow();
    expect(audit).toMatchObject({ actor_staff_id: sociaId, action: "created" });
    expect(JSON.stringify(audit.after_state)).not.toContain(employeeEmail);

    for (const capability of [
      "cash.partnerPayout.manage",
      "businessPercentages.manage",
    ]) {
      const forbiddenCapability = await app!.inject({
        method: "POST",
        url: "/api/v1/staff",
        headers: {
          cookie: sessionCookie,
          origin,
          "x-csrf-token": login.csrfToken,
        },
        payload: {
          email: "another.synthetic@example.invalid",
          role: "empleada",
          capabilities: [capability],
        },
      });
      expect(forbiddenCapability.statusCode).toBe(400);
      expect(forbiddenCapability.json()).toMatchObject({
        error: { code: "INVALID_STAFF_CAPABILITIES" },
      });
    }

    await expect(
      runtime.database
        .insertInto("staff_accounts")
        .values({
          id: randomUUID(),
          firebase_uid: `synthetic-invalid-capability-${randomUUID()}`,
          email: "invalid.capability.synthetic@example.invalid",
          email_normalized: "invalid.capability.synthetic@example.invalid",
          display_name: null,
          role: "empleada",
          is_enabled: true,
          capabilities: ["cash.partnerPayout.manage"],
          created_at: new Date(),
          created_by_staff_id: sociaId,
          updated_at: new Date(),
          updated_by_staff_id: sociaId,
        })
        .execute(),
    ).rejects.toThrow();

    const employeeLogin = await signIn(app!, "synthetic-employee-token");
    expect(employeeLogin.response.statusCode).toBe(200);
    const employeeCookie = firstCookie(employeeLogin.response, "rv_session");
    const openingFund = await app!.inject({
      method: "GET",
      url: "/api/v1/economics/opening-fund",
      headers: { cookie: employeeCookie },
    });
    expect(openingFund.statusCode).toBe(200);
    const invalidOpeningFund = await app!.inject({
      method: "POST",
      url: "/api/v1/economics/opening-fund",
      headers: {
        cookie: employeeCookie,
        origin,
        "x-csrf-token": employeeLogin.csrfToken,
        "idempotency-key": randomUUID(),
      },
      payload: { cash: "9999999999999999.99", transfer: "0.01" },
    });
    expect(invalidOpeningFund.statusCode).toBe(422);
    expect(invalidOpeningFund.json()).toMatchObject({
      error: { code: "INVALID_OPENING_FUND_AMOUNT" },
    });
    const deniedConditions = await app!.inject({
      method: "GET",
      url: "/api/v1/economics/conditions",
      headers: { cookie: employeeCookie },
    });
    expect(deniedConditions.statusCode).toBe(403);
    const deniedList = await app!.inject({
      method: "GET",
      url: "/api/v1/staff",
      headers: { cookie: employeeCookie },
    });
    expect(deniedList.statusCode).toBe(403);

    const selfChange = await app!.inject({
      method: "PATCH",
      url: `/api/v1/staff/${sociaId}`,
      headers: {
        cookie: sessionCookie,
        origin,
        "x-csrf-token": login.csrfToken,
      },
      payload: { isEnabled: false },
    });
    expect(selfChange.statusCode).toBe(409);

    const disabled = await app!.inject({
      method: "PATCH",
      url: `/api/v1/staff/${employee.id}`,
      headers: {
        cookie: sessionCookie,
        origin,
        "x-csrf-token": login.csrfToken,
      },
      payload: { isEnabled: false },
    });
    expect(disabled.statusCode).toBe(200);

    const revoked = await app!.inject({
      method: "GET",
      url: "/api/v1/staff",
      headers: { cookie: employeeCookie },
    });
    expect(revoked.statusCode).toBe(401);

    const logout = await app!.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: {
        cookie: sessionCookie,
        origin,
        "x-csrf-token": login.csrfToken,
      },
      payload: {},
    });
    expect(logout.statusCode).toBe(200);
    const afterLogout = await app!.inject({
      method: "GET",
      url: "/api/v1/auth/session",
      headers: { cookie: sessionCookie },
    });
    expect(afterLogout.json()).toEqual({ session: null });
  });

  it("consumes a login challenge exactly once and requires the exact application origin", async () => {
    const challengeResponse = await app!.inject({
      method: "GET",
      url: "/api/v1/auth/challenge",
    });
    const challenge = challengeResponse.json<{ csrfToken: string }>();
    const cookie = firstCookie(challengeResponse, "rv_login_challenge");
    const wrongOrigin = await app!.inject({
      method: "POST",
      url: "/api/v1/auth/session",
      headers: {
        origin: "https://attacker.example.invalid",
        cookie,
        "x-csrf-token": challenge.csrfToken,
      },
      payload: { idToken: "synthetic-socia-token" },
    });
    expect(wrongOrigin.statusCode).toBe(403);
    expect(wrongOrigin.json()).toMatchObject({
      error: { code: "ORIGIN_NOT_ALLOWED" },
    });

    const badCsrf = await app!.inject({
      method: "POST",
      url: "/api/v1/auth/session",
      headers: { origin, cookie, "x-csrf-token": "incorrect" },
      payload: { idToken: "synthetic-socia-token" },
    });
    expect(badCsrf.statusCode).toBe(403);
    const replay = await app!.inject({
      method: "POST",
      url: "/api/v1/auth/session",
      headers: { origin, cookie, "x-csrf-token": challenge.csrfToken },
      payload: { idToken: "synthetic-socia-token" },
    });
    expect(replay.statusCode).toBe(403);
  });

  it("rejects malformed Firebase tokens without echoing the submitted value", async () => {
    const challengeResponse = await app!.inject({
      method: "GET",
      url: "/api/v1/auth/challenge",
    });
    const challenge = challengeResponse.json<{ csrfToken: string }>();
    const submittedToken = "synthetic-invalid-token-that-must-not-be-echoed";
    const response = await app!.inject({
      method: "POST",
      url: "/api/v1/auth/session",
      headers: {
        origin,
        cookie: firstCookie(challengeResponse, "rv_login_challenge"),
        "x-csrf-token": challenge.csrfToken,
      },
      payload: { idToken: submittedToken },
    });
    expect(response.statusCode).toBe(401);
    expect(response.body).not.toContain(submittedToken);
  });

  it("rechecks the Socia session after a command waited for the write lock", async () => {
    const targetId = randomUUID();
    const targetUid = `synthetic-lock-target-${targetId}`;
    await runtime.database
      .insertInto("staff_accounts")
      .values({
        id: targetId,
        firebase_uid: targetUid,
        email: "lock.target.synthetic@example.invalid",
        email_normalized: "lock.target.synthetic@example.invalid",
        display_name: "Destino sintético",
        role: "empleada",
        is_enabled: true,
        capabilities: ["suppliers.read"],
        created_at: new Date(),
        created_by_staff_id: sociaId,
        updated_at: new Date(),
        updated_by_staff_id: sociaId,
      })
      .execute();
    employeeIdForCleanup(targetId);

    const login = await signIn(app!, "synthetic-socia-token");
    const rawToken = login.cookie.slice("rv_session=".length);
    const tokenHash = hashOpaqueToken(rawToken);
    let releaseLock: () => void = () => {};
    let signalLockHeld: () => void = () => {};
    const lockHeld = new Promise<void>((resolve) => {
      signalLockHeld = resolve;
    });
    const release = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const transaction = withCoordinatedTransaction(
      runtime.database,
      async () => {
        signalLockHeld();
        await release;
      },
    );
    await lockHeld;

    const pendingRequest = app!.inject({
      method: "PATCH",
      url: `/api/v1/staff/${targetId}`,
      headers: {
        cookie: login.cookie,
        origin,
        "x-csrf-token": login.csrfToken,
      },
      payload: { isEnabled: false },
    });
    try {
      await waitForCoordinatorLockWait();
      await runtime.database
        .updateTable("admin_sessions")
        .set({ revoked_at: new Date() })
        .where("session_token_hash", "=", tokenHash)
        .execute();
    } finally {
      releaseLock();
    }
    await transaction;

    const rejected = await pendingRequest;
    expect(rejected.statusCode).toBe(401);
    const unchanged = await runtime.database
      .selectFrom("staff_accounts")
      .select("is_enabled")
      .where("id", "=", targetId)
      .executeTakeFirstOrThrow();
    expect(unchanged.is_enabled).toBe(true);
  });
});

function employeeIdForCleanup(id: string): void {
  if (!linkedAccountIds.includes(id)) linkedAccountIds.push(id);
}

async function waitForCoordinatorLockWait(timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await runtime.pool.query<{ waiting: boolean }>(
      `SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
          AND query ILIKE '%system_write_coordinator%'
          AND pid <> pg_backend_pid()
      ) AS waiting`,
    );
    if (result.rows[0]?.waiting) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(
    "The synthetic staff update did not wait on the write coordinator.",
  );
}
