import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import type { DatabaseSchema } from "../../../database/types.js";
import { withCoordinatedTransaction } from "../../../database/connection.js";
import { HttpError } from "../../../http/errors.js";
import type { FirebaseIdentityProvider } from "./identity-provider.js";

export async function recoverDisabledSociaAccess(input: {
  readonly database: Kysely<DatabaseSchema>;
  readonly identity: FirebaseIdentityProvider;
  readonly email: string;
  readonly now?: Date;
}): Promise<void> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const external =
    await input.identity.findGoogleUserByVerifiedEmail(normalizedEmail);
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
      "La identidad debe estar habilitada en Google y tener el correo verificado.",
    );
  }

  const now = input.now ?? new Date();
  await withCoordinatedTransaction(input.database, async (transaction) => {
    const account = await transaction
      .selectFrom("staff_accounts")
      .select([
        "id",
        "firebase_uid",
        "email_normalized",
        "role",
        "is_enabled",
        "capabilities",
      ])
      .where("firebase_uid", "=", external.uid)
      .forUpdate()
      .executeTakeFirst();

    if (!account || account.email_normalized !== normalizedEmail) {
      throw new HttpError(
        404,
        "EXISTING_SOCIA_LINK_REQUIRED",
        "La recuperación solo puede habilitar una cuenta Socia ya vinculada a esta identidad.",
      );
    }
    if (account.role !== "socia") {
      throw new HttpError(
        403,
        "SOCIA_RECOVERY_REQUIRED",
        "La recuperación de emergencia no cambia el perfil de una cuenta Empleada.",
      );
    }
    if (account.is_enabled) {
      throw new HttpError(
        409,
        "SOCIA_ALREADY_ENABLED",
        "La cuenta Socia ya está habilitada; no se modificó.",
      );
    }

    await transaction
      .updateTable("staff_accounts")
      .set({
        is_enabled: true,
        updated_at: now,
        updated_by_staff_id: null,
      })
      .where("id", "=", account.id)
      .execute();
    await transaction
      .updateTable("admin_sessions")
      .set({ revoked_at: now })
      .where("staff_id", "=", account.id)
      .where("revoked_at", "is", null)
      .execute();
    await transaction
      .insertInto("staff_audit_events")
      .values({
        id: randomUUID(),
        actor_staff_id: null,
        target_staff_id: account.id,
        action: "enabled",
        before_state: {
          role: account.role,
          isEnabled: false,
          capabilities: [...account.capabilities].sort(),
        },
        after_state: {
          role: account.role,
          isEnabled: true,
          capabilities: [...account.capabilities].sort(),
        },
        request_id: null,
        created_at: now,
      })
      .execute();
  });
}
