import type { Kysely } from "kysely";
import type { DatabaseSchema } from "../../../database/types.js";
import { withCoordinatedTransaction } from "../../../database/connection.js";
import { HttpError } from "../../../http/errors.js";
import {
  FIREBASE_STATUS_CACHE_MS,
  ADMIN_ABSOLUTE_SESSION_MS,
  ADMIN_IDLE_SESSION_MS,
  createOpaqueToken,
  deriveSessionCsrfToken,
  hashOpaqueToken,
  isFirebaseSessionCurrent,
  isRecentAuthentication,
  isSessionTimeValid,
} from "../domain/session.js";
import type {
  FirebaseIdentityProvider,
  GoogleAccountRecord,
  VerifiedGoogleIdentity,
} from "./identity-provider.js";

export interface StaffActor {
  readonly id: string;
  readonly firebaseUid: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly role: "socia" | "empleada";
  readonly capabilities: readonly string[];
  readonly authTime: Date;
  readonly sessionTokenHash: string;
  readonly expiresAt: Date;
}

export interface ActiveAdminSession {
  readonly actor: StaffActor;
  readonly csrfToken: string;
}

function isGoogleAccountActive(user: GoogleAccountRecord): boolean {
  return (
    !user.disabled &&
    user.emailVerified &&
    user.isGoogleAccount &&
    user.email.length > 0
  );
}

export class AdminSessionService {
  constructor(
    private readonly database: Kysely<DatabaseSchema>,
    private readonly identity: FirebaseIdentityProvider,
    private readonly csrfSecret: string,
  ) {}

  async create(
    identity: VerifiedGoogleIdentity,
    now: Date,
  ): Promise<{ readonly token: string; readonly session: ActiveAdminSession }> {
    if (!isRecentAuthentication(identity.authTime, now)) {
      throw new HttpError(
        401,
        "RECENT_GOOGLE_AUTHENTICATION_REQUIRED",
        "Volvé a elegir tu cuenta de Google para iniciar sesión.",
      );
    }

    const normalizedIdentityEmail = identity.email.trim().toLowerCase();
    return withCoordinatedTransaction(this.database, async (transaction) => {
      const account = await transaction
        .selectFrom("staff_accounts")
        .select([
          "id",
          "email",
          "email_normalized",
          "display_name",
          "role",
          "is_enabled",
          "capabilities",
        ])
        .where("firebase_uid", "=", identity.uid)
        .forUpdate()
        .executeTakeFirst();

      if (
        !account ||
        !account.is_enabled ||
        account.email_normalized !== normalizedIdentityEmail
      ) {
        throw new HttpError(
          403,
          "ADMIN_ACCESS_DENIED",
          "Esta identidad no tiene acceso administrativo habilitado.",
        );
      }

      const token = createOpaqueToken();
      const sessionTokenHash = hashOpaqueToken(token);
      const expiresAt = new Date(now.getTime() + ADMIN_ABSOLUTE_SESSION_MS);
      await transaction
        .insertInto("admin_sessions")
        .values({
          session_token_hash: sessionTokenHash,
          staff_id: account.id,
          firebase_auth_time: identity.authTime,
          created_at: now,
          last_active_at: now,
          firebase_checked_at: now,
          expires_at: expiresAt,
          revoked_at: null,
        })
        .execute();

      return {
        token,
        session: {
          actor: {
            id: account.id,
            firebaseUid: identity.uid,
            email: account.email,
            displayName: account.display_name,
            role: account.role,
            capabilities: account.capabilities,
            authTime: identity.authTime,
            sessionTokenHash,
            expiresAt,
          },
          csrfToken: this.#csrfToken(token),
        },
      };
    });
  }

  async authenticate(
    token: string,
    now: Date,
  ): Promise<ActiveAdminSession | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const sessionTokenHash = hashOpaqueToken(token);
    const session = await this.database
      .selectFrom("admin_sessions")
      .innerJoin(
        "staff_accounts",
        "staff_accounts.id",
        "admin_sessions.staff_id",
      )
      .select([
        "staff_accounts.id as staffId",
        "staff_accounts.firebase_uid as firebaseUid",
        "staff_accounts.email as email",
        "staff_accounts.display_name as displayName",
        "staff_accounts.role as role",
        "staff_accounts.is_enabled as staffEnabled",
        "staff_accounts.capabilities as capabilities",
        "admin_sessions.firebase_auth_time as firebaseAuthTime",
        "admin_sessions.created_at as createdAt",
        "admin_sessions.last_active_at as lastActiveAt",
        "admin_sessions.firebase_checked_at as firebaseCheckedAt",
        "admin_sessions.expires_at as expiresAt",
        "admin_sessions.revoked_at as revokedAt",
      ])
      .where("admin_sessions.session_token_hash", "=", sessionTokenHash)
      .executeTakeFirst();

    if (!session) return null;
    const authTime = new Date(session.firebaseAuthTime);
    const createdAt = new Date(session.createdAt);
    const lastActiveAt = new Date(session.lastActiveAt);
    const expiresAt = new Date(session.expiresAt);
    if (
      session.revokedAt !== null ||
      !session.staffEnabled ||
      !isSessionTimeValid({ createdAt, lastActiveAt, expiresAt, now })
    ) {
      await this.#revoke(sessionTokenHash, now);
      return null;
    }

    const firebaseCheckedAt = new Date(session.firebaseCheckedAt);
    if (
      now.getTime() - firebaseCheckedAt.getTime() >=
      FIREBASE_STATUS_CACHE_MS
    ) {
      let user: GoogleAccountRecord | null;
      try {
        user = await this.identity.getUserByUid(session.firebaseUid);
      } catch {
        throw new HttpError(
          503,
          "IDENTITY_PROVIDER_UNAVAILABLE",
          "No pudimos comprobar la identidad. Intentá nuevamente.",
        );
      }
      if (
        !user ||
        !isGoogleAccountActive(user) ||
        !isFirebaseSessionCurrent(authTime, user.tokensValidAfterTime)
      ) {
        await this.#revoke(sessionTokenHash, now);
        return null;
      }
      const checked = await this.database
        .updateTable("admin_sessions")
        .set({ firebase_checked_at: now })
        .where("session_token_hash", "=", sessionTokenHash)
        .where("revoked_at", "is", null)
        .returning("session_token_hash")
        .executeTakeFirst();
      if (!checked) return null;
    }

    return {
      actor: {
        id: session.staffId,
        firebaseUid: session.firebaseUid,
        email: session.email,
        displayName: session.displayName,
        role: session.role,
        capabilities: session.capabilities,
        authTime,
        sessionTokenHash,
        expiresAt,
      },
      csrfToken: this.#csrfToken(token),
    };
  }

  async recordActivity(sessionTokenHash: string, now: Date): Promise<boolean> {
    const updated = await this.database
      .updateTable("admin_sessions")
      .set({ last_active_at: now })
      .where("session_token_hash", "=", sessionTokenHash)
      .where("revoked_at", "is", null)
      .where(
        "created_at",
        ">",
        new Date(now.getTime() - ADMIN_ABSOLUTE_SESSION_MS),
      )
      .where("expires_at", ">", now)
      .where(
        "last_active_at",
        ">",
        new Date(now.getTime() - ADMIN_IDLE_SESSION_MS),
      )
      .returning("session_token_hash")
      .executeTakeFirst();
    return updated !== undefined;
  }

  async logout(sessionTokenHash: string, now: Date): Promise<void> {
    await this.#revoke(sessionTokenHash, now);
  }

  #csrfToken(token: string): string {
    return deriveSessionCsrfToken(this.csrfSecret, token);
  }

  async #revoke(sessionTokenHash: string, now: Date): Promise<void> {
    await withCoordinatedTransaction(this.database, async (transaction) => {
      await transaction
        .updateTable("admin_sessions")
        .set({ revoked_at: now })
        .where("session_token_hash", "=", sessionTokenHash)
        .where("revoked_at", "is", null)
        .execute();
    });
  }
}
