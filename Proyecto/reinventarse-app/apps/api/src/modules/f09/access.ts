import { createHmac } from "node:crypto";
import type { Kysely, Transaction } from "kysely";
import type {
  PortalInvitationInput,
  PortalInvitationLinkStatus,
  PortalEmailStatus,
  PortalStatus,
} from "@reinventarse/contracts";
import type { DatabaseSchema } from "../../database/types.js";
import { withCoordinatedTransaction } from "../../database/connection.js";
import { HttpError } from "../../http/errors.js";
import { sqlStateFromError } from "../../http/error-diagnostics.js";
import { SupplierService } from "../f03/application/supplier-service.js";
import { revalidateStaff } from "../f04/application/economic-service.js";
import type { StaffActor } from "../security/application/admin-session-service.js";
import {
  createOpaqueToken,
  deriveSessionCsrfToken,
  FIREBASE_STATUS_CACHE_MS,
  hashOpaqueToken,
  isFirebaseSessionCurrent,
  isRecentAuthentication,
} from "../security/domain/session.js";
import {
  InvalidFirebaseIdentityError,
  type FirebaseIdentityProvider,
  type VerifiedGoogleIdentity,
} from "../security/application/identity-provider.js";

export interface PortalIdentityProvider {
  verifyPortalIdToken(
    token: string,
    method?: "email",
  ): Promise<VerifiedGoogleIdentity>;
  getUserByUid: FirebaseIdentityProvider["getUserByUid"];
  createPortalEmailLink(email: string, continuation: string): Promise<string>;
}

export interface PortalMail {
  readonly real?: boolean;
  allows?(email: string): boolean;
  deliver(message: {
    email: string;
    link: string;
    purpose: "invite" | "recover" | "sign-in";
  }): Promise<void>;
}

const dayMs = 24 * 60 * 60 * 1000;
const sessionIdleMs = 7 * dayMs;
const sessionMs = 30 * dayMs;
export const portalSessionMaxAgeSeconds = sessionMs / 1000;
const invitationMs = dayMs;
const portalEmailDelaySeconds = 60;
const emailDelay = portalEmailDelaySeconds * 1000;
const maxVerificationRequests = 3;
const signInWindowMs = 60 * 60 * 1000;
const maxSignInRequests = 3;
const normalizeEmail = (email: string) => email.trim().toLowerCase();
const invalidInvitation = () =>
  new HttpError(
    403,
    "PORTAL_INVITATION_INVALID",
    "El enlace venció, ya fue usado o no corresponde a este correo. Pedí asistencia a Reinventarse.",
  );
const noAccess = () =>
  new HttpError(
    403,
    "PORTAL_ACCESS_DENIED",
    "Este correo no está vinculado a ninguna proveedora. Contactá al equipo de Reinventarse para solicitar acceso.",
  );
const revokedAccess = () =>
  new HttpError(
    403,
    "PORTAL_ACCESS_REVOKED",
    "El acceso asociado a este correo fue revocado. Contactá al equipo de Reinventarse para solicitar asistencia.",
  );
const unavailable = () =>
  new HttpError(
    503,
    "PORTAL_IDENTITY_UNAVAILABLE",
    "No pudimos completar el acceso. Intentá nuevamente en unos minutos.",
  );

export class PortalAccess {
  constructor(
    private readonly db: Kysely<DatabaseSchema>,
    private readonly identity: PortalIdentityProvider,
    private readonly origin: string,
    private readonly csrfSecret: string,
    private readonly mail?: PortalMail,
    private readonly clock = () => new Date(),
  ) {}

  private async authorizeChange(
    tx: Transaction<DatabaseSchema>,
    actor: StaffActor,
  ) {
    const now = this.clock();
    await revalidateStaff(tx, actor, "providerLinks.manage", now);
    if (!isRecentAuthentication(actor.authTime, now))
      throw new HttpError(
        403,
        "PORTAL_RECENT_STAFF_LOGIN_REQUIRED",
        "Cerrá la sesión administrativa y volvé a ingresar con Google antes de gestionar este acceso.",
      );
  }

  private async requireSupplier(
    db: Kysely<DatabaseSchema>,
    supplierId: string,
    lock = false,
  ) {
    const query = db
      .selectFrom("suppliers")
      .select(["id", "name", "email", "version"])
      .where("id", "=", supplierId);
    const supplier = await (
      lock ? query.forUpdate() : query
    ).executeTakeFirst();
    if (!supplier)
      throw new HttpError(
        404,
        "PORTAL_SUPPLIER_NOT_FOUND",
        "No encontramos la ficha de la proveedora.",
      );
    return supplier;
  }

  private link(db: Kysely<DatabaseSchema>, supplierId: string) {
    return db
      .selectFrom("supplier_portal_links")
      .selectAll()
      .where("supplier_id", "=", supplierId)
      .executeTakeFirst();
  }

  private cancelPending(
    tx: Transaction<DatabaseSchema>,
    supplierId: string,
    now: Date,
  ) {
    return tx
      .updateTable("supplier_portal_invitations")
      .set({ cancelled_at: now })
      .where("supplier_id", "=", supplierId)
      .where("accepted_at", "is", null)
      .where("cancelled_at", "is", null)
      .execute();
  }

  private pendingInvitation(db: Kysely<DatabaseSchema>, supplierId: string) {
    return db
      .selectFrom("supplier_portal_invitations")
      .selectAll()
      .where("supplier_id", "=", supplierId)
      .where("accepted_at", "is", null)
      .where("cancelled_at", "is", null)
      .executeTakeFirst();
  }

  async status(supplierId: string): Promise<PortalStatus> {
    const supplier = await this.requireSupplier(this.db, supplierId);
    const link = await this.link(this.db, supplierId);
    const last = await this.pendingInvitation(this.db, supplierId);
    const pending = last && last.expires_at > this.clock() ? last : undefined;
    return {
      access: link?.disabled_at ? "disabled" : link ? "linked" : "unlinked",
      pending: pending?.purpose ?? null,
      mail: this.mail ? (this.mail.real ? "real" : "test") : "unavailable",
      contactEmail: supplier.email,
      ...(link ? { linkedEmail: link.email_normalized } : {}),
      pendingExpired: Boolean(last && !pending),
      ...(pending
        ? {
            pendingEmail: pending.email_normalized,
            pendingIssuedAt: pending.issued_at.toISOString(),
            pendingRevision: hashOpaqueToken(pending.token_hash),
            pendingExpiresAt: pending.expires_at.toISOString(),
            pendingResendAt: new Date(
              +(pending.notice_resent_at ?? pending.issued_at) + emailDelay,
            ).toISOString(),
          }
        : {}),
    };
  }

  async invite(
    actor: StaffActor,
    supplierId: string,
    input: PortalInvitationInput,
  ) {
    if (!this.mail)
      throw new HttpError(
        503,
        "PORTAL_MAIL_UNAVAILABLE",
        "El correo del portal todavía no está disponible.",
      );
    const email = normalizeEmail(input.email);
    const token = createOpaqueToken();
    await withCoordinatedTransaction(this.db, async (tx) => {
      await this.authorizeChange(tx, actor);
      const supplier = await this.requireSupplier(tx, supplierId, true);
      const link = await this.link(tx, supplierId);
      if (link?.disabled_at || (input.purpose === "recover") !== Boolean(link))
        throw new HttpError(
          409,
          "PORTAL_ACCESS_CHANGED",
          "El estado del acceso cambió. Actualizá la ficha.",
        );
      if (
        input.purpose === "recover" &&
        (!input.identityChecked || email === link?.email_normalized)
      )
        throw new HttpError(
          422,
          "PORTAL_RECOVERY_CHECK_REQUIRED",
          "Verificá la identidad y confirmá un correo nuevo.",
        );
      if (
        input.purpose === "invite" &&
        input.useContactEmail &&
        (!supplier.email || normalizeEmail(supplier.email) !== email)
      )
        throw new HttpError(
          409,
          "PORTAL_CONTACT_CHANGED",
          "El correo de contacto cambió. Revisá la ficha antes de emitir el enlace.",
        );
      const now = this.clock();
      const current = await this.pendingInvitation(tx, supplierId);
      if (current && current.expires_at > now)
        throw new HttpError(
          409,
          "PORTAL_INVITATION_PENDING",
          "Esta ficha ya tiene un enlace vigente. Podés reenviarlo o cancelarlo.",
        );
      const conflict = await tx
        .selectFrom("supplier_portal_links")
        .select((eb) => eb.val("PORTAL_EMAIL_IN_USE").as("code"))
        .where("email_normalized", "=", email)
        .where("disabled_at", "is", null)
        .unionAll(
          tx
            .selectFrom("supplier_portal_invitations")
            .select((eb) => eb.val("PORTAL_EMAIL_PENDING").as("code"))
            .where("supplier_id", "!=", supplierId)
            .where("email_normalized", "=", email)
            .where("accepted_at", "is", null)
            .where("cancelled_at", "is", null)
            .where("expires_at", ">", now),
        )
        .executeTakeFirst();
      if (conflict)
        throw new HttpError(
          409,
          conflict.code,
          conflict.code === "PORTAL_EMAIL_IN_USE"
            ? "Ese correo ya está vinculado a un acceso."
            : "Ese correo ya tiene una invitación vigente para otra ficha.",
        );
      if (this.mail?.allows?.(email) === false)
        throw new HttpError(
          422,
          "PORTAL_RECIPIENT_NOT_ALLOWED",
          "Este entorno solo permite enviar a los correos habilitados para la prueba.",
        );
      await this.cancelPending(tx, supplierId, now);
      await tx
        .insertInto("supplier_portal_invitations")
        .values({
          token_hash: hashOpaqueToken(token),
          supplier_id: supplierId,
          email_normalized: email,
          issued_by: actor.id,
          purpose: input.purpose,
          previous_uid: link?.firebase_uid ?? null,
          issued_at: now,
          expires_at: new Date(+now + invitationMs),
        })
        .execute();
      if (input.purpose === "invite" && !supplier.email) {
        await new SupplierService(this.db).updateInTransaction(
          tx,
          supplierId,
          { email, expectedVersion: supplier.version },
          actor.id,
          now,
        );
      }
    });
    await this.deliverInvitation(this.mail, email, input.purpose, token);
  }

  async managePending(
    actor: StaffActor,
    supplierId: string,
    revision: string,
    action: "resend" | "cancel",
  ) {
    const mail = this.mail;
    if (action === "resend" && !mail)
      throw new HttpError(
        503,
        "PORTAL_MAIL_UNAVAILABLE",
        "El correo del portal todavía no está disponible.",
      );
    const token = createOpaqueToken();
    const reminder = await this.db.transaction().execute(async (tx) => {
      await this.authorizeChange(tx, actor);
      await this.requireSupplier(tx, supplierId, true);
      const now = this.clock();
      const pending = await this.pendingInvitation(tx, supplierId);
      if (
        !pending ||
        hashOpaqueToken(pending.token_hash) !== revision ||
        pending.expires_at <= now
      )
        throw new HttpError(
          409,
          "PORTAL_ACCESS_CHANGED",
          "El enlace pendiente cambió o venció. Revisá el estado de la ficha.",
        );
      if (action === "cancel") {
        await this.cancelPending(tx, supplierId, now);
        return;
      }
      if (mail?.allows?.(pending.email_normalized) === false)
        throw new HttpError(
          422,
          "PORTAL_RECIPIENT_NOT_ALLOWED",
          "Este entorno solo permite enviar a los correos habilitados para la prueba.",
        );
      if (+now - +(pending.notice_resent_at ?? pending.issued_at) < emailDelay)
        throw new HttpError(
          429,
          "PORTAL_INVITATION_RESEND_WAIT",
          "Esperá un minuto entre envíos de la invitación.",
        );
      await tx
        .updateTable("supplier_portal_invitations")
        .set({
          token_hash: hashOpaqueToken(token),
          notice_resent_at: now,
          verification_token_hash: null,
        })
        .where("token_hash", "=", pending.token_hash)
        .executeTakeFirstOrThrow();
      return pending;
    });
    if (mail && reminder)
      await this.deliverInvitation(
        mail,
        reminder.email_normalized,
        reminder.purpose,
        token,
      );
  }

  private async deliverInvitation(
    mail: PortalMail,
    email: string,
    purpose: "invite" | "recover",
    token: string,
  ) {
    try {
      const link = new URL("/portal", this.origin);
      link.hash = `invite=${token}`;
      await mail.deliver({ email, purpose, link: link.href });
    } catch {
      throw new HttpError(
        503,
        "PORTAL_DELIVERY_UNCERTAIN",
        "El enlace quedó registrado. No pudimos confirmar el envío. Revisá el estado y el destinatario en la ficha.",
      );
    }
  }

  async disable(actor: StaffActor, supplierId: string) {
    await this.db.transaction().execute(async (tx) => {
      await this.authorizeChange(tx, actor);
      await this.requireSupplier(tx, supplierId, true);
      const link = await this.link(tx, supplierId);
      if (!link)
        throw new HttpError(
          409,
          "PORTAL_ACCESS_CHANGED",
          "La ficha todavía no tiene un acceso vinculado.",
        );
      if (link.disabled_at) return;
      const now = this.clock();
      await this.cancelPending(tx, supplierId, now);
      await tx
        .updateTable("supplier_portal_links")
        .set({ disabled_at: now, disabled_by: actor.id })
        .where("supplier_id", "=", supplierId)
        .execute();
      await this.revokeSessions(tx, supplierId);
    });
  }

  async invitationLinkStatus(
    invitation: string,
    verification?: string,
  ): Promise<PortalInvitationLinkStatus> {
    const link = await this.db
      .selectFrom("supplier_portal_invitations")
      .select([
        "purpose",
        "expires_at",
        "cancelled_at",
        "accepted_at",
        "verification_token_hash",
      ])
      .where("token_hash", "=", hashOpaqueToken(invitation))
      .executeTakeFirst();
    if (!link) return { state: "unavailable" };
    if (link.cancelled_at) return { state: "cancelled" };
    if (link.accepted_at) return { state: "used" };
    if (link.expires_at <= this.clock()) return { state: "expired" };
    if (
      verification &&
      link.verification_token_hash !== hashOpaqueToken(verification)
    )
      return { state: "superseded" };
    return { state: "valid", purpose: link.purpose };
  }

  async requestInvitationEmail(
    invitation: string,
    legacyEmail?: string,
  ): Promise<PortalEmailStatus> {
    const result = await this.db.transaction().execute(async (tx) => {
      const pending = await tx
        .selectFrom("supplier_portal_invitations")
        .select([
          "token_hash",
          "email_normalized",
          "expires_at",
          "verification_requests",
          "verification_requested_at",
        ])
        .where("token_hash", "=", hashOpaqueToken(invitation))
        .where("accepted_at", "is", null)
        .where("cancelled_at", "is", null)
        .forUpdate()
        .executeTakeFirst();
      const now = this.clock();
      if (!pending || pending.expires_at <= now)
        return {
          state: "expired",
          remaining: 0,
          retryAfterSeconds: 0,
        } as const;
      const remaining = maxVerificationRequests - pending.verification_requests;
      const wait = pending.verification_requested_at
        ? Math.max(
            0,
            Math.ceil(
              (+pending.verification_requested_at + emailDelay - +now) / 1000,
            ),
          )
        : 0;
      if (remaining === 0 || wait > 0)
        return {
          state: "waiting",
          remaining,
          retryAfterSeconds: remaining ? wait : 0,
        } as const;
      // Older clients may submit an address. Only the stored recipient is used.
      const delivery =
        legacyEmail === undefined ||
        normalizeEmail(legacyEmail) === pending.email_normalized
          ? {
              email: pending.email_normalized,
              verification: createOpaqueToken(),
            }
          : undefined;
      await tx
        .updateTable("supplier_portal_invitations")
        .set({
          verification_requests: pending.verification_requests + 1,
          verification_requested_at: now,
          ...(delivery
            ? {
                verification_token_hash: hashOpaqueToken(delivery.verification),
              }
            : {}),
        })
        .where("token_hash", "=", pending.token_hash)
        .executeTakeFirstOrThrow();
      // The allowance belongs to the invitation, independently of the address entered.
      return {
        state: "waiting",
        remaining: remaining - 1,
        retryAfterSeconds: remaining > 1 ? portalEmailDelaySeconds : 0,
        delivery,
      } as const;
    });
    if (result.delivery)
      void this.deliverSignIn(result.delivery.email, {
        invitation,
        verification: result.delivery.verification,
      });
    const { state, remaining, retryAfterSeconds } = result;
    return { state, remaining, retryAfterSeconds };
  }

  async reserveSignInEmail(rawEmail: string) {
    const addressHash = createHmac("sha256", this.csrfSecret)
      .update("f09-sign-in-allowance\0")
      .update(normalizeEmail(rawEmail))
      .digest("hex");
    return this.db.transaction().execute(async (tx) => {
      // The upsert locks the same allowance for all callers, even on its first use.
      const { requested_at } = await tx
        .insertInto("supplier_portal_sign_in_allowance")
        .values({
          address_hash: addressHash,
          expires_at: new Date(+this.clock() + signInWindowMs),
        })
        .onConflict((conflict) =>
          conflict
            .column("address_hash")
            .doUpdateSet({ address_hash: addressHash }),
        )
        .returning("requested_at")
        .executeTakeFirstOrThrow();
      const now = this.clock();
      const requests = requested_at.filter(
        (requested) => +requested > +now - signInWindowMs,
      );
      const lastRequest = requests.at(-1);
      const accepted =
        requests.length < maxSignInRequests &&
        (!lastRequest || +now - +lastRequest >= emailDelay);
      if (accepted) {
        requests.push(now);
        await tx
          .updateTable("supplier_portal_sign_in_allowance")
          .set({
            requested_at: requests,
            expires_at: new Date(+now + signInWindowMs),
          })
          .where("address_hash", "=", addressHash)
          .execute();
        await tx
          .deleteFrom("supplier_portal_sign_in_allowance")
          .where("address_hash", "in", (query) =>
            query
              .selectFrom("supplier_portal_sign_in_allowance")
              .select("address_hash")
              .where("expires_at", "<=", now)
              .orderBy("expires_at")
              .limit(50)
              .forUpdate()
              .skipLocked(),
          )
          .execute();
      }
      const remaining = maxSignInRequests - requests.length;
      const nextAfterCooldown = +(requests.at(-1) ?? now) + emailDelay;
      const nextAfterWindow =
        remaining === 0 ? +requests[0]! + signInWindowMs : +now;
      return {
        accepted,
        status: {
          state: "waiting",
          remaining,
          retryAfterSeconds: Math.ceil(
            (Math.max(nextAfterCooldown, nextAfterWindow) - +now) / 1000,
          ),
        } satisfies PortalEmailStatus,
      };
    });
  }

  async deliverLinkedSignInEmail(rawEmail: string) {
    const email = normalizeEmail(rawEmail);
    if (this.mail?.allows?.(email) === false) return;
    const linked = await this.db
      .selectFrom("supplier_portal_links")
      .select("supplier_id")
      .where("email_normalized", "=", email)
      .where("disabled_at", "is", null)
      .executeTakeFirst();
    if (linked) await this.deliverSignIn(email);
  }

  private async deliverSignIn(
    email: string,
    linkProof?: { invitation: string; verification: string },
  ) {
    if (!this.mail) return;
    const continuation = new URL("/portal", this.origin);
    if (linkProof)
      continuation.hash = new URLSearchParams({
        invite: linkProof.invitation,
        verification: linkProof.verification,
      }).toString();
    try {
      const link = await this.identity.createPortalEmailLink(
        email,
        continuation.href,
      );
      await this.mail.deliver({ email, link, purpose: "sign-in" });
    } catch {
      // The response is identical for absent accounts and delivery failures.
    }
  }

  private revokeSessions(tx: Transaction<DatabaseSchema>, supplierId: string) {
    return tx
      .deleteFrom("supplier_portal_sessions")
      .where("supplier_id", "=", supplierId)
      .execute();
  }

  private async accept(
    tx: Transaction<DatabaseSchema>,
    token: string,
    verification: string,
    verified: VerifiedGoogleIdentity,
    now: Date,
  ) {
    const hash = hashOpaqueToken(token);
    const invitation = await tx
      .selectFrom("supplier_portal_invitations")
      .selectAll()
      .where("token_hash", "=", hash)
      .executeTakeFirst();
    if (
      !invitation ||
      invitation.email_normalized !== normalizeEmail(verified.email)
    )
      throw invalidInvitation();
    await this.requireSupplier(tx, invitation.supplier_id, true);
    const fresh = this.clock();
    const consumed = await tx
      .updateTable("supplier_portal_invitations")
      .set({ accepted_at: fresh, accepted_uid: verified.uid })
      .where("token_hash", "=", hash)
      .where("verification_token_hash", "=", hashOpaqueToken(verification))
      .where("accepted_at", "is", null)
      .where("cancelled_at", "is", null)
      .where("expires_at", ">", fresh)
      .returning("supplier_id")
      .executeTakeFirst();
    if (!consumed) throw invalidInvitation();
    const current = await this.link(tx, invitation.supplier_id);
    if (
      current?.disabled_at ||
      (current?.firebase_uid ?? null) !== invitation.previous_uid ||
      current?.firebase_uid === verified.uid
    )
      throw invalidInvitation();
    const value = {
      firebase_uid: verified.uid,
      email_normalized: invitation.email_normalized,
      linked_at: now,
      sign_in_requested_at: null,
    };
    if (current) {
      await tx
        .updateTable("supplier_portal_links")
        .set(value)
        .where("supplier_id", "=", invitation.supplier_id)
        .execute();
      await this.revokeSessions(tx, invitation.supplier_id);
    } else {
      await tx
        .insertInto("supplier_portal_links")
        .values({ supplier_id: invitation.supplier_id, ...value })
        .execute();
    }
    return invitation.supplier_id;
  }

  async exchange(
    idToken: string,
    invitation?: string,
    previousToken?: string,
    verification?: string,
  ) {
    if (invitation && !verification) throw invalidInvitation();
    let verified: VerifiedGoogleIdentity;
    try {
      verified = await this.identity.verifyPortalIdToken(
        idToken,
        invitation ? "email" : undefined,
      );
    } catch (error) {
      if (error instanceof InvalidFirebaseIdentityError)
        throw new HttpError(
          401,
          "PORTAL_IDENTITY_INVALID",
          "No pudimos verificar tu identidad. Volvé a iniciar sesión.",
        );
      throw unavailable();
    }
    const now = this.clock();
    if (!isRecentAuthentication(verified.authTime, now))
      throw new HttpError(
        401,
        "PORTAL_IDENTITY_EXPIRED",
        "Volvé a verificar tu identidad.",
      );
    const token = createOpaqueToken();
    const name = await this.db
      .transaction()
      .execute(async (tx) => {
        let supplierId: string;
        if (invitation && verification)
          supplierId = await this.accept(
            tx,
            invitation,
            verification,
            verified,
            now,
          );
        else {
          const linked = await tx
            .selectFrom("supplier_portal_links")
            .select("supplier_id")
            .where("firebase_uid", "=", verified.uid)
            .executeTakeFirst();
          if (!linked) throw noAccess();
          await this.requireSupplier(tx, linked.supplier_id, true);
          const current = await this.link(tx, linked.supplier_id);
          if (
            current?.firebase_uid !== verified.uid ||
            current.email_normalized !== normalizeEmail(verified.email)
          )
            throw noAccess();
          if (current.disabled_at) throw revokedAccess();
          supplierId = linked.supplier_id;
        }
        await tx
          .insertInto("supplier_portal_sessions")
          .values({
            token_hash: hashOpaqueToken(token),
            supplier_id: supplierId,
            firebase_uid: verified.uid,
            auth_time: verified.authTime,
            checked_at: now,
            active_at: now,
            expires_at: new Date(+now + sessionMs),
          })
          .execute();
        if (previousToken) {
          await tx
            .deleteFrom("supplier_portal_sessions")
            .where("token_hash", "=", hashOpaqueToken(previousToken))
            .execute();
        }
        return (await this.requireSupplier(tx, supplierId)).name;
      })
      .catch((error: unknown) => {
        if (sqlStateFromError(error) === "23505") throw invalidInvitation();
        throw error;
      });
    return { token, session: { name, csrfToken: this.csrf(token) } };
  }

  csrf(token: string) {
    return deriveSessionCsrfToken(this.csrfSecret, token);
  }

  async authenticate(token: string, activity = false) {
    const hash = hashOpaqueToken(token);
    const session = await this.db
      .selectFrom("supplier_portal_sessions as session")
      .innerJoin("supplier_portal_links as link", (join) =>
        join
          .onRef("link.supplier_id", "=", "session.supplier_id")
          .onRef("link.firebase_uid", "=", "session.firebase_uid"),
      )
      .innerJoin("suppliers", "suppliers.id", "session.supplier_id")
      .selectAll("session")
      .select(["suppliers.name", "link.email_normalized"])
      .where("session.token_hash", "=", hash)
      .where("link.disabled_at", "is", null)
      .executeTakeFirst();
    const now = this.clock();
    if (!session) return null;
    if (
      +session.expires_at <= +now ||
      +now - +session.active_at >= sessionIdleMs
    ) {
      await this.logout(token);
      return null;
    }
    const check = +now - +session.checked_at >= FIREBASE_STATUS_CACHE_MS;
    if (check) {
      const record = await this.identity
        .getUserByUid(session.firebase_uid)
        .catch(() => {
          throw unavailable();
        });
      if (
        !record ||
        record.disabled ||
        !record.emailVerified ||
        normalizeEmail(record.email) !== session.email_normalized ||
        !isFirebaseSessionCurrent(
          session.auth_time,
          record.tokensValidAfterTime,
        )
      ) {
        await this.logout(token);
        return null;
      }
    }
    if (check || activity) {
      const updated = await this.db
        .updateTable("supplier_portal_sessions")
        .set({
          ...(check ? { checked_at: now } : {}),
          ...(activity ? { active_at: now } : {}),
        })
        .where("token_hash", "=", hash)
        .returning("token_hash")
        .executeTakeFirst();
      if (!updated) return null;
    }
    return {
      supplierId: session.supplier_id,
      name: session.name,
      csrfToken: this.csrf(token),
    };
  }

  async logout(token: string) {
    await this.db
      .deleteFrom("supplier_portal_sessions")
      .where("token_hash", "=", hashOpaqueToken(token))
      .execute();
  }
}
