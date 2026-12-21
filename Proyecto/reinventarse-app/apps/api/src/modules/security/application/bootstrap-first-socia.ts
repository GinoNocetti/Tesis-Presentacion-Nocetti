import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import type { DatabaseSchema } from "../../../database/types.js";
import { withCoordinatedTransaction } from "../../../database/connection.js";
import { HttpError } from "../../../http/errors.js";
import type { FirebaseIdentityProvider } from "./identity-provider.js";

export async function bootstrapFirstSocia(input: {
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
      "La identidad debe haber iniciado sesión con Google y tener el correo verificado.",
    );
  }

  const now = input.now ?? new Date();
  await withCoordinatedTransaction(input.database, async (transaction) => {
    const existing = await transaction
      .selectFrom("staff_accounts")
      .select((expression) => expression.fn.countAll<number>().as("total"))
      .executeTakeFirstOrThrow();
    if (Number(existing.total) !== 0) {
      throw new HttpError(
        409,
        "FIRST_SOCIA_ALREADY_CONFIGURED",
        "El acceso inicial ya fue configurado; no se modificó ninguna cuenta.",
      );
    }

    const id = randomUUID();
    await transaction
      .insertInto("staff_accounts")
      .values({
        id,
        firebase_uid: external.uid,
        email: external.email,
        email_normalized: normalizedEmail,
        display_name: external.displayName,
        role: "socia",
        is_enabled: true,
        capabilities: [],
        created_at: now,
        created_by_staff_id: null,
        updated_at: now,
        updated_by_staff_id: null,
      })
      .execute();

    await transaction
      .insertInto("staff_audit_events")
      .values({
        id: randomUUID(),
        actor_staff_id: null,
        target_staff_id: id,
        action: "created",
        before_state: null,
        after_state: {
          role: "socia",
          isEnabled: true,
          capabilities: [],
        },
        request_id: null,
        created_at: now,
      })
      .execute();
  });
}
