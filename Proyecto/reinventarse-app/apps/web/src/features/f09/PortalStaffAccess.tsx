import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  SUPPLIER_EMAIL_PATTERN,
  type PortalInvitationInput,
} from "@reinventarse/contracts";
import type { ConfirmationRequest } from "../../shared/ui/Feedback.js";
import {
  AdministrativeIconView,
  EditDialog,
} from "../../shared/ui/AdministrativeUi.js";
import { portalApi } from "./portal-api.js";
import { useSecondsUntil } from "./use-seconds-until.js";
import "./portal.css";

const accessPresentation = {
  linked: { label: "Acceso vinculado", icon: "check" },
  disabled: { label: "Acceso revocado", icon: "alert" },
  unlinked: { label: "Sin acceso vinculado", icon: "info" },
} as const;
const supplierEmail = new RegExp(SUPPLIER_EMAIL_PATTERN);
const invitationDateTime = new Intl.DateTimeFormat("es-AR", {
  day: "2-digit",
  month: "2-digit",
  year: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "America/Argentina/Cordoba",
});
type PendingAction = "resend" | "cancel";
type StaffCommand =
  | PortalInvitationInput
  | "disable"
  | { action: PendingAction; revision: string };

export function PortalStaffAccess({
  supplier,
  csrf,
  onContactChanged,
}: {
  supplier: { id: string; name: string };
  csrf: string;
  onContactChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [useDifferentEmail, setUseDifferentEmail] = useState(false);
  const [checked, setChecked] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(
    null,
  );
  const confirmationBack = useRef<HTMLButtonElement>(null);
  const prepareLink = useRef<HTMLButtonElement>(null);
  const revokeAccess = useRef<HTMLButtonElement>(null);
  const resendAccess = useRef<HTMLButtonElement>(null);
  const cancelAccess = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<"link" | "revoke" | PendingAction | null>(null);
  useEffect(() => {
    if (confirmation) confirmationBack.current?.focus();
    else if (returnFocus.current) {
      const focusTarget = {
        revoke: revokeAccess,
        link: prepareLink,
        resend: resendAccess,
        cancel: cancelAccess,
      };
      focusTarget[returnFocus.current].current?.focus();
      returnFocus.current = null;
    }
  }, [confirmation]);
  const queryClient = useQueryClient();
  const key = ["supplier-portal-access", supplier.id, csrf];
  const status = useQuery({
    queryKey: key,
    queryFn: () => portalApi.status(supplier.id),
    enabled: open,
    retry: false,
    refetchInterval: (query) => (query.state.data?.pending ? 15_000 : false),
  });
  const command = useMutation({
    mutationFn: (input: StaffCommand) =>
      input === "disable"
        ? portalApi.disable(supplier.id, csrf)
        : "action" in input
          ? portalApi.managePending(
              supplier.id,
              input.action,
              input.revision,
              csrf,
            )
          : portalApi.invite(supplier.id, input, csrf),
    onSuccess: (data) => {
      if (data.contactEmail !== status.data?.contactEmail) onContactChanged();
      queryClient.setQueryData(key, data);
      setEmail("");
      setUseDifferentEmail(false);
      setChecked(false);
    },
    onError: async () => {
      const before = status.data?.contactEmail;
      const latest = await status.refetch();
      if (latest.data && latest.data.contactEmail !== before)
        onContactChanged();
    },
  });
  const recovering = status.data?.access === "linked";
  const pending = status.data?.pending;
  const canPrepare =
    status.data &&
    !pending &&
    status.data.access !== "disabled" &&
    status.data.mail !== "unavailable";
  const resendAt = status.data?.pendingResendAt;
  const resendWait = useSecondsUntil(
    resendAt ? Date.parse(resendAt) : undefined,
  );
  const contact = status.data?.contactEmail;
  const useContact = !recovering && Boolean(contact) && !useDifferentEmail;
  const recoveryRecipient = email.trim();
  const recoveryReady =
    checked &&
    recoveryRecipient.length <= 254 &&
    supplierEmail.test(recoveryRecipient) &&
    recoveryRecipient.toLowerCase() !== status.data?.linkedEmail;

  function cancelConfirmation() {
    setConfirmation(null);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const recipient = (useContact ? contact! : email).trim();
    if (recovering && !recoveryReady) return;
    const input: PortalInvitationInput = recovering
      ? { email: recipient, purpose: "recover", identityChecked: true }
      : {
          email: recipient,
          purpose: "invite",
          ...(useContact ? { useContactEmail: true } : {}),
        };
    returnFocus.current = "link";
    setConfirmation({
      title: recovering
        ? "Confirmar recuperación de acceso"
        : "Confirmar habilitación del portal",
      message:
        supplier.name +
        " · Ficha " +
        supplier.id.slice(0, 8).toUpperCase() +
        " · " +
        recipient +
        (recovering
          ? ". Al verificar el correo nuevo, las sesiones anteriores se cerrarán."
          : (contact
              ? "."
              : ". Guardaremos este correo como contacto de la ficha.") +
            " La invitación de un solo uso y el enlace de verificación llegarán a esta dirección. Al verificarla, quedará como correo de ingreso al portal."),
      confirmLabel: recovering ? "Emitir enlace" : "Enviar invitación",
      onConfirm: () => {
        setConfirmation(null);
        command.mutate(input);
      },
    });
  }

  function confirmPending(action: PendingAction) {
    const revision = status.data?.pendingRevision;
    if (!revision) return;
    returnFocus.current = action;
    setConfirmation({
      title:
        action === "cancel"
          ? "Cancelar el enlace pendiente"
          : "Reenviar el enlace",
      message:
        action === "cancel"
          ? "La proveedora ya no podrá usar este enlace. Después podés emitir uno nuevo."
          : `Enviaremos un enlace nuevo a ${status.data?.pendingEmail}. El anterior dejará de funcionar y se conserva el vencimiento original.`,
      confirmLabel: action === "cancel" ? "Cancelar enlace" : "Reenviar enlace",
      ...(action === "cancel" ? { risk: "destructive" as const } : {}),
      onConfirm: () => {
        setConfirmation(null);
        command.mutate({ action, revision });
      },
    });
  }

  const revokeButton = recovering ? (
    <button
      ref={revokeAccess}
      className="button button--danger-quiet"
      type="button"
      disabled={command.isPending}
      onClick={() => {
        returnFocus.current = "revoke";
        setConfirmation({
          title: "Revocar acceso al portal",
          message:
            "Se cerrarán todas las sesiones de esta ficha y se invalidarán los enlaces pendientes. Se conservan la ficha, el saldo y la historia.",
          confirmLabel: "Revocar acceso",
          risk: "destructive",
          onConfirm: () => {
            setConfirmation(null);
            command.mutate("disable");
          },
        });
      }}
    >
      Revocar acceso
    </button>
  ) : null;

  return (
    <div className="portal-staff">
      <button
        type="button"
        className="button button--quiet"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <AdministrativeIconView name="view" /> Acceso al portal
      </button>
      <EditDialog
        open={open}
        centered
        fitVisualViewport
        dirty={
          !confirmation && !command.isPending && (Boolean(email) || checked)
        }
        title={confirmation?.title ?? "Acceso al portal"}
        description={
          supplier.name + " · Ficha " + supplier.id.slice(0, 8).toUpperCase()
        }
        onRequestClose={() => {
          if (command.isPending) return;
          if (confirmation) cancelConfirmation();
          else {
            setOpen(false);
            setEmail("");
            setUseDifferentEmail(false);
            setChecked(false);
            command.reset();
          }
        }}
      >
        <div
          className="portal-access-dialog"
          data-compact={status.data?.access !== "disabled"}
        >
          {confirmation ? (
            <div className="portal-confirmation">
              <p>{confirmation.message}</p>
              <div className="portal-actions">
                <button
                  ref={confirmationBack}
                  type="button"
                  className="button button--quiet"
                  onClick={cancelConfirmation}
                >
                  Volver
                </button>
                <button
                  type="button"
                  className={
                    confirmation.risk === "destructive"
                      ? "button button--danger"
                      : "button"
                  }
                  onClick={() => void confirmation.onConfirm()}
                >
                  {confirmation.confirmLabel}
                </button>
              </div>
            </div>
          ) : (
            <>
              {open && status.isPending ? (
                <p role="status">Comprobando el acceso…</p>
              ) : null}
              {status.isError ? (
                <div role="alert">
                  <p>No pudimos consultar el acceso.</p>
                  <button
                    className="button button--quiet"
                    type="button"
                    onClick={() => void status.refetch()}
                  >
                    Reintentar
                  </button>
                </div>
              ) : null}
              {status.data ? (
                <>
                  <p
                    className={`portal-access-banner portal-access-banner--${status.data.access}`}
                  >
                    <AdministrativeIconView
                      name={accessPresentation[status.data.access].icon}
                    />
                    {accessPresentation[status.data.access].label}
                  </p>
                  <dl
                    className={`portal-access-contacts${status.data.access === "disabled" ? " portal-access-contacts--cards" : ""}`}
                  >
                    <div>
                      <dt>Correo de contacto</dt>
                      <dd id="portal-contact-email">
                        {contact ?? "Sin correo informado"}
                      </dd>
                    </div>
                    <div>
                      <dt>Correo de ingreso al portal</dt>
                      <dd>
                        {status.data.linkedEmail ?? "Sin correo vinculado"}
                      </dd>
                    </div>
                  </dl>
                  {pending ? (
                    <>
                      <p className="portal-access-banner portal-access-banner--pending">
                        <AdministrativeIconView name="info" />
                        <span>
                          {pending === "recover"
                            ? "Recuperación pendiente"
                            : "Invitación pendiente"}{" "}
                          para <strong>{status.data.pendingEmail}</strong>.{" "}
                          Vence el{" "}
                          <time dateTime={status.data.pendingExpiresAt}>
                            {invitationDateTime.format(
                              new Date(status.data.pendingExpiresAt!),
                            )}
                          </time>
                          .
                        </span>
                      </p>
                      <div className="portal-staff-actions">
                        <button
                          ref={cancelAccess}
                          className="button button--danger-quiet"
                          type="button"
                          disabled={command.isPending}
                          onClick={() => confirmPending("cancel")}
                        >
                          Cancelar enlace
                        </button>
                        <button
                          ref={resendAccess}
                          className="button"
                          type="button"
                          disabled={
                            command.isPending ||
                            resendWait > 0 ||
                            status.data.mail === "unavailable"
                          }
                          onClick={() => confirmPending("resend")}
                        >
                          Reenviar enlace
                        </button>
                      </div>
                      {resendWait > 0 ? (
                        <p role="timer">
                          Disponible para reenviar en {resendWait} s.
                        </p>
                      ) : null}
                    </>
                  ) : status.data.pendingExpired ? (
                    <p className="portal-access-banner portal-access-banner--pending">
                      El enlace anterior venció. Podés emitir uno nuevo.
                    </p>
                  ) : null}
                  {status.data.mail === "unavailable" ? (
                    <p className="portal-access-banner portal-access-banner--unlinked">
                      <AdministrativeIconView name="info" />
                      El correo del portal todavía no está disponible.
                    </p>
                  ) : null}
                  {command.isError ? (
                    <p role="alert" className="portal-error">
                      {command.error.message}
                    </p>
                  ) : null}
                  {command.isSuccess ? (
                    <p role="status">
                      {command.variables === "disable"
                        ? "Acceso revocado y sesiones cerradas."
                        : typeof command.variables === "object" &&
                            "action" in command.variables &&
                            command.variables.action === "cancel"
                          ? "Enlace cancelado."
                          : status.data.mail === "test"
                            ? "Enlace registrado en el buzón de prueba. La vinculación está pendiente de verificación."
                            : "El servicio de correo aceptó el envío. La vinculación está pendiente de verificación. Si la proveedora no encuentra el mensaje, puede revisar Spam o Correo no deseado."}
                    </p>
                  ) : null}
                  {canPrepare ? (
                    <form
                      className="portal-form portal-access-form"
                      onSubmit={submit}
                    >
                      {!recovering && contact ? (
                        <fieldset
                          className="portal-email-choices"
                          disabled={command.isPending}
                        >
                          <legend>¿Qué correo va a usar para ingresar?</legend>
                          <label>
                            <input
                              type="radio"
                              name="portal-email-choice"
                              checked={!useDifferentEmail}
                              aria-describedby="portal-contact-email"
                              onChange={() => setUseDifferentEmail(false)}
                            />
                            Usar el correo de contacto
                          </label>
                          <label>
                            <input
                              type="radio"
                              name="portal-email-choice"
                              checked={useDifferentEmail}
                              onChange={() => setUseDifferentEmail(true)}
                            />
                            Usar otro correo
                          </label>
                        </fieldset>
                      ) : null}
                      {!useContact ? (
                        <>
                          <label htmlFor="portal-staff-email">
                            {recovering
                              ? "Correo nuevo de acceso"
                              : "Correo para ingresar al portal"}
                          </label>
                          <input
                            id="portal-staff-email"
                            type="email"
                            required
                            maxLength={254}
                            aria-describedby={
                              recovering
                                ? undefined
                                : "portal-invite-email-help"
                            }
                            value={email}
                            disabled={command.isPending}
                            onChange={(event) => setEmail(event.target.value)}
                          />
                          {!recovering ? (
                            <small id="portal-invite-email-help">
                              {contact
                                ? "El correo de contacto de la ficha se conserva."
                                : "Al emitir la invitación, este correo también quedará guardado como contacto."}
                            </small>
                          ) : null}
                        </>
                      ) : null}
                      {recovering ? (
                        <label className="portal-check">
                          <input
                            type="checkbox"
                            checked={checked}
                            required
                            disabled={command.isPending}
                            onChange={(event) =>
                              setChecked(event.target.checked)
                            }
                          />
                          Verifiqué presencialmente quién es la titular y
                          confirmé con ella el correo nuevo.
                        </label>
                      ) : null}
                      <div className="portal-staff-actions">
                        {revokeButton}
                        <button
                          ref={prepareLink}
                          className="button"
                          type="submit"
                          disabled={
                            command.isPending || (recovering && !recoveryReady)
                          }
                        >
                          {command.isPending
                            ? "Procesando…"
                            : recovering
                              ? "Preparar recuperación"
                              : "Preparar habilitación"}
                        </button>
                      </div>
                    </form>
                  ) : (
                    revokeButton
                  )}
                </>
              ) : null}
            </>
          )}
        </div>
      </EditDialog>
    </div>
  );
}
