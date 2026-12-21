import { randomUUID } from "node:crypto";
import type { Kysely, Transaction } from "kysely";
import type {
  StaffAccount,
  StaffCapability,
  StaffRole,
} from "@reinventarse/contracts";
import type { DatabaseSchema } from "../../../database/types.js";
import { withCoordinatedTransaction } from "../../../database/connection.js";
import { HttpError } from "../../../http/errors.js";
import { validateEmployeeCapabilities } from "../domain/capabilities.js";
import {
  isRecentAuthentication,
  isSessionTimeValid,
} from "../domain/session.js";
import type { StaffActor } from "./admin-session-service.js";
import {
  FirebaseIdentityUnavailableError,
  type FirebaseIdentityProvider,
} from "./identity-provider.js";

export interface CreateStaffInput {
  readonly email: string;
  readonly role: StaffRole;
  readonly capabilities: readonly string[];
}

export interface UpdateStaffInput {
  readonly role?: StaffRole;
  readonly capabilities?: readonly string[];
  readonly isEnabled?: boolean;
}

export interface StaffPage {
  readonly data: readonly StaffAccount[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

interface StaffState {
  readonly role: StaffRole;
  readonly isEnabled: boolean;
  readonly capabilities: readonly string[];
}

function toStaffAccount(row: {
  readonly id: string;
  readonly email: string;
  readonly display_name: string | null;
  readonly role: StaffRole;
  readonly is_enabled: boolean;
  readonly capabilities: readonly string[];
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
}): StaffAccount {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    isEnabled: row.is_enabled,
    capabilities: row.capabilities as StaffCapability[],
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function stateOf(input: {
  readonly role: StaffRole;
  readonly is_enabled: boolean;
  readonly capabilities: readonly string[];
}): StaffState {
  return {
    role: input.role,
    isEnabled: input.is_enabled,
    capabilities: [...input.capabilities].sort(),
  };
}

function parseCapabilities(
  role: StaffRole,
  capabilities: readonly string[],
): readonly string[] {
  if (role === "socia") {
    if (capabilities.length > 0) {
      throw new HttpError(
        400,
        "INVALID_STAFF_CAPABILITIES",
        "Las facultades de Socia ya incluyen el alcance administrativo completo.",
      );
    }
    return [];
  }

  const valid = validateEmployeeCapabilities(capabilities);
  if (!valid) {
    throw new HttpError(
      400,
      "INVALID_STAFF_CAPABILITIES",
      "Una o más facultades no se pueden asignar al perfil Empleada.",
    );
  }
  return valid;
}

function staffStateSnapshot(state: StaffState): Record<string, unknown> {
  return {
    role: state.role,
    isEnabled: state.isEnabled,
    capabilities: [...state.capabilities],
  };
}

export class StaffService {
  constructor(
    private readonly database: Kysely<DatabaseSchema>,
    private readonly identity: FirebaseIdentityProvider,
  ) {}

  async list(input: {
    readonly page: number;
    readonly pageSize: number;
  }): Promise<StaffPage> {
    const offset = (input.page - 1) * input.pageSize;
    const [rows, count] = await Promise.all([
      this.database
        .selectFrom("staff_accounts")
        .select([
          "id",
          "email",
          "display_name",
          "role",
          "is_enabled",
          "capabilities",
          "created_at",
          "updated_at",
        ])
        .orderBy("created_at", "asc")
        .orderBy("id", "asc")
        .limit(input.pageSize)
        .offset(offset)
        .execute(),
      this.database
        .selectFrom("staff_accounts")
        .select((expression) => expression.fn.countAll<number>().as("total"))
        .executeTakeFirstOrThrow(),
    ]);

    return {
      data: rows.map(toStaffAccount),
      page: input.page,
      pageSize: input.pageSize,
      total: Number(count.total),
    };
  }

  async create(
    input: CreateStaffInput,
    actor: StaffActor,
    requestId: string,
    now = new Date(),
  ): Promise<StaffAccount> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const capabilities = parseCapabilities(input.role, input.capabilities);
    let external;
    try {
      external =
        await this.identity.findGoogleUserByVerifiedEmail(normalizedEmail);
    } catch (error) {
      if (error instanceof FirebaseIdentityUnavailableError) {
        throw new HttpError(
          503,
          "IDENTITY_PROVIDER_UNAVAILABLE",
          "Firebase Authentication no está disponible. Intentá nuevamente.",
        );
      }
      throw error;
    }
    if (
      !external ||
      external.disabled ||
      !external.emailVerified ||
      !external.isGoogleAccount ||
      external.email.trim().toLowerCase() !== normalizedEmail
    ) {
      throw new HttpError(
        422,
        "GOOGLE_IDENTITY_NOT_READY",
        "No encontramos una cuenta Google verificada y habilitada para ese correo. Comprobá la dirección. Después de que la persona ingrese con Google desde el inicio de Gestión, volvé a intentar la vinculación.",
      );
    }
    if (external.uid === actor.firebaseUid) {
      throw new HttpError(
        409,
        "SELF_ACCESS_CHANGE_DENIED",
        "No podés volver a vincular tu propia identidad desde esta pantalla.",
      );
    }

    try {
      return await withCoordinatedTransaction(
        this.database,
        async (transaction) => {
          await this.#requireCurrentSocia(transaction, actor, now, true);
          const id = randomUUID();
          const row = await transaction
            .insertInto("staff_accounts")
            .values({
              id,
              firebase_uid: external.uid,
              email: external.email,
              email_normalized: normalizedEmail,
              display_name: external.displayName,
              role: input.role,
              is_enabled: true,
              capabilities: [...capabilities],
              created_at: now,
              created_by_staff_id: actor.id,
              updated_at: now,
              updated_by_staff_id: actor.id,
            })
            .returning([
              "id",
              "email",
              "display_name",
              "role",
              "is_enabled",
              "capabilities",
              "created_at",
              "updated_at",
            ])
            .executeTakeFirstOrThrow();
          await this.#audit(transaction, {
            actorStaffId: actor.id,
            targetStaffId: id,
            action: "created",
            beforeState: null,
            afterState: stateOf(row),
            requestId,
            now,
          });
          return toStaffAccount(row);
        },
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new HttpError(
          409,
          "STAFF_IDENTITY_ALREADY_LINKED",
          "Esa identidad ya está vinculada a una cuenta de personal.",
        );
      }
      throw error;
    }
  }

  async update(
    id: string,
    input: UpdateStaffInput,
    actor: StaffActor,
    requestId: string,
    now = new Date(),
  ): Promise<StaffAccount> {
    return withCoordinatedTransaction(this.database, async (transaction) => {
      await this.#requireCurrentSocia(transaction, actor, now, true);
      if (id === actor.id) {
        throw new HttpError(
          409,
          "SELF_ACCESS_CHANGE_DENIED",
          "Otra Socia debe administrar tu propio acceso.",
        );
      }
      const before = await transaction
        .selectFrom("staff_accounts")
        .select([
          "id",
          "email",
          "display_name",
          "role",
          "is_enabled",
          "capabilities",
          "created_at",
          "updated_at",
        ])
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (!before) {
        throw new HttpError(
          404,
          "STAFF_ACCOUNT_NOT_FOUND",
          "No encontramos esa cuenta de personal.",
        );
      }

      const role = input.role ?? before.role;
      const capabilities = parseCapabilities(
        role,
        input.capabilities ?? (role === before.role ? before.capabilities : []),
      );
      const isEnabled = input.isEnabled ?? before.is_enabled;
      const previousState = stateOf(before);
      const nextState: StaffState = {
        role,
        isEnabled,
        capabilities: [...capabilities].sort(),
      };
      const changed =
        previousState.role !== nextState.role ||
        previousState.isEnabled !== nextState.isEnabled ||
        JSON.stringify(previousState.capabilities) !==
          JSON.stringify(nextState.capabilities);

      if (
        before.role === "socia" &&
        before.is_enabled &&
        (!isEnabled || role !== "socia")
      ) {
        const activeSocias = await transaction
          .selectFrom("staff_accounts")
          .select((expression) => expression.fn.countAll<number>().as("total"))
          .where("role", "=", "socia")
          .where("is_enabled", "=", true)
          .executeTakeFirstOrThrow();
        if (Number(activeSocias.total) <= 1) {
          throw new HttpError(
            409,
            "LAST_ACTIVE_SOCIA_REQUIRED",
            "Debe quedar al menos una cuenta Socia habilitada.",
          );
        }
      }

      if (!changed) return toStaffAccount(before);

      const updated = await transaction
        .updateTable("staff_accounts")
        .set({
          role,
          capabilities: [...capabilities],
          is_enabled: isEnabled,
          updated_at: now,
          updated_by_staff_id: actor.id,
        })
        .where("id", "=", id)
        .returning([
          "id",
          "email",
          "display_name",
          "role",
          "is_enabled",
          "capabilities",
          "created_at",
          "updated_at",
        ])
        .executeTakeFirstOrThrow();

      await transaction
        .updateTable("admin_sessions")
        .set({ revoked_at: now })
        .where("staff_id", "=", id)
        .where("revoked_at", "is", null)
        .execute();

      const action =
        previousState.isEnabled !== nextState.isEnabled
          ? nextState.isEnabled
            ? "enabled"
            : "disabled"
          : "updated";
      await this.#audit(transaction, {
        actorStaffId: actor.id,
        targetStaffId: id,
        action,
        beforeState: previousState,
        afterState: nextState,
        requestId,
        now,
      });
      return toStaffAccount(updated);
    });
  }

  async #requireCurrentSocia(
    transaction: Transaction<DatabaseSchema>,
    actor: StaffActor,
    now: Date,
    requireRecentAuthentication: boolean,
  ): Promise<void> {
    const session = await transaction
      .selectFrom("admin_sessions")
      .select(["created_at", "last_active_at", "expires_at", "revoked_at"])
      .where("session_token_hash", "=", actor.sessionTokenHash)
      .where("staff_id", "=", actor.id)
      .forUpdate()
      .executeTakeFirst();
    if (
      !session ||
      session.revoked_at !== null ||
      !isSessionTimeValid({
        createdAt: new Date(session.created_at),
        lastActiveAt: new Date(session.last_active_at),
        expiresAt: new Date(session.expires_at),
        now,
      })
    ) {
      throw new HttpError(
        401,
        "ADMIN_SESSION_INVALID",
        "La sesión venció. Volvé a iniciar sesión.",
      );
    }
    const current = await transaction
      .selectFrom("staff_accounts")
      .select(["role", "is_enabled"])
      .where("id", "=", actor.id)
      .executeTakeFirst();
    if (!current || !current.is_enabled || current.role !== "socia") {
      throw new HttpError(
        403,
        "STAFF_MANAGEMENT_FORBIDDEN",
        "Solo una Socia habilitada puede administrar accesos.",
      );
    }
    if (
      requireRecentAuthentication &&
      !isRecentAuthentication(actor.authTime, now)
    ) {
      throw new HttpError(
        403,
        "RECENT_AUTHENTICATION_REQUIRED",
        "Volvé a iniciar sesión con Google para confirmar este cambio.",
      );
    }
  }

  async #audit(
    transaction: Transaction<DatabaseSchema>,
    input: {
      readonly actorStaffId: string | null;
      readonly targetStaffId: string;
      readonly action: "created" | "updated" | "enabled" | "disabled";
      readonly beforeState: StaffState | null;
      readonly afterState: StaffState;
      readonly requestId: string | null;
      readonly now: Date;
    },
  ): Promise<void> {
    await transaction
      .insertInto("staff_audit_events")
      .values({
        id: randomUUID(),
        actor_staff_id: input.actorStaffId,
        target_staff_id: input.targetStaffId,
        action: input.action,
        before_state: input.beforeState
          ? staffStateSnapshot(input.beforeState)
          : null,
        after_state: staffStateSnapshot(input.afterState),
        request_id: input.requestId,
        created_at: input.now,
      })
      .execute();
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}
