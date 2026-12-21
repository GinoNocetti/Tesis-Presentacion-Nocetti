import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PortalEmailStatus, PortalSession } from "@reinventarse/contracts";
import { ApiClientError } from "../../shared/api-client.js";
import {
  initializeProjectGoogleAuth,
  startGooglePopup,
  verifyPortalEmailLink,
} from "../security/firebase-client.js";
import { PortalAccount } from "./PortalAccount.js";
import { PortalGoogleTestPicker } from "./PortalGoogleTestPicker.js";
import { portalApi, privatePortalKey } from "./portal-api.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { CatalogFeedback } from "../../shared/ui/CatalogFeedback.js";
import { useSecondsUntil } from "./use-seconds-until.js";
import {
  forgetPortalEmail,
  readPortalEmail,
  rememberPortalEmail,
} from "./portal-email-draft.js";
import googleIcon from "../security/google-g.png";
import "./portal.css";

const sessionKey = ["supplier-portal-session"];
const invitationKey = ["supplier-portal-invitation"];
const sessionEvent = "reinventarse:portal-session-invalid";
const channelName = "reinventarse-supplier-portal";
const unavailableLink = {
  expired: "El enlace venció. Pedí un enlace nuevo a Reinventarse.",
  cancelled:
    "Reinventarse canceló este enlace. Si necesitás continuar, pedí uno nuevo.",
  used: "Este enlace ya se usó. Para volver a entrar, andá al inicio del portal.",
  unavailable:
    "Este enlace ya no está disponible. Abrí el enlace del correo más reciente.",
  superseded:
    "Este enlace de verificación ya no está vigente. Abrí el del correo de verificación más reciente.",
} as const;

function readLink(): {
  invitation?: string | undefined;
  verification?: string | undefined;
  code?: string | undefined;
  firebaseLink?: string | undefined;
} {
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.slice(1));
  const continuation = URL.parse(url.searchParams.get("continueUrl") ?? "");
  const continuationHash =
    continuation?.origin === url.origin && continuation.pathname === "/portal"
      ? new URLSearchParams(continuation.hash.slice(1))
      : null;
  return {
    invitation:
      hash.get("invite") ?? continuationHash?.get("invite") ?? undefined,
    verification:
      hash.get("verification") ??
      continuationHash?.get("verification") ??
      undefined,
    code: hash.get("email") ?? undefined,
    firebaseLink:
      hash.get("firebase") ??
      (url.searchParams.has("oobCode") ? url.href : undefined),
  };
}

function stripLinkFromLocation() {
  window.history.replaceState(
    window.history.state,
    "",
    window.location.pathname,
  );
}

export function PortalPage() {
  return (
    <CatalogFeedback>
      <PortalContent />
    </CatalogFeedback>
  );
}

function PortalContent() {
  const [link, setLink] = useState(readLink);
  const [notice, setNotice] = useState<{ text: string; success?: boolean }>();
  const [remoteSessionChanges, setRemoteSessionChanges] = useState(0);
  const [logoutCsrf, setLogoutCsrf] = useState<string>();
  const [loggingOut, setLoggingOut] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const sessionChannel = useRef<BroadcastChannel | null>(null);
  const queryClient = useQueryClient();
  const session = useQuery({
    queryKey: sessionKey,
    queryFn: portalApi.session,
    retry: false,
    refetchInterval: 30_000,
    refetchOnWindowFocus: "always",
    gcTime: 0,
  });

  useEffect(() => {
    if (link.invitation || link.code || link.firebaseLink)
      stripLinkFromLocation();
  }, [link]);

  useEffect(() => {
    const acceptLinkInCurrentTab = () => {
      const incoming = readLink();
      if (!incoming.invitation && !incoming.code && !incoming.firebaseLink)
        return;
      stripLinkFromLocation();
      setLink(incoming);
      setNotice(undefined);
    };
    window.addEventListener("hashchange", acceptLinkInCurrentTab);
    return () =>
      window.removeEventListener("hashchange", acceptLinkInCurrentTab);
  }, []);

  useEffect(() => {
    function invalidate(message?: string) {
      void queryClient.cancelQueries({ queryKey: sessionKey });
      queryClient.removeQueries({ queryKey: privatePortalKey });
      queryClient.setQueryData<PortalSession>(sessionKey, (current) =>
        current ? { ...current, session: null } : current,
      );
      if (message) setNotice({ text: message });
    }
    const ended = () =>
      invalidate("Tu sesión venció o fue revocada. Volvé a ingresar.");
    const leaving = () => {
      document.documentElement.setAttribute("data-portal-suspended", "");
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    const historyChanged = () => {
      invalidate();
      void queryClient.invalidateQueries({ queryKey: sessionKey });
    };
    window.addEventListener(sessionEvent, ended);
    window.addEventListener("pageshow", restored);
    window.addEventListener("pagehide", leaving);
    window.addEventListener("popstate", historyChanged);
    const channel =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel(channelName);
    sessionChannel.current = channel;
    if (channel)
      channel.onmessage = () => {
        invalidate("La sesión cambió en otra pestaña.");
        setRemoteSessionChanges((count) => count + 1);
        void queryClient.invalidateQueries({ queryKey: sessionKey });
        void queryClient.invalidateQueries({ queryKey: invitationKey });
      };
    return () => {
      window.removeEventListener(sessionEvent, ended);
      window.removeEventListener("pageshow", restored);
      window.removeEventListener("pagehide", leaving);
      window.removeEventListener("popstate", historyChanged);
      channel?.close();
      sessionChannel.current = null;
      queryClient.removeQueries({ queryKey: privatePortalKey });
    };
  }, [queryClient]);

  function broadcast() {
    sessionChannel.current?.postMessage("session-changed");
  }

  function onSignedIn(result: PortalSession) {
    forgetPortalEmail();
    queryClient.removeQueries({ queryKey: privatePortalKey });
    void queryClient.cancelQueries({ queryKey: sessionKey });
    queryClient.setQueryData(sessionKey, result);
    setLink({});
    setNotice(undefined);
    broadcast();
    heading.current?.focus();
  }

  async function signOut(csrf: string) {
    setLogoutCsrf(csrf);
    setLoggingOut(true);
    setNotice(undefined);
    queryClient.removeQueries({ queryKey: privatePortalKey });
    try {
      await portalApi.signOut(csrf);
      forgetPortalEmail();
      await queryClient.cancelQueries({ queryKey: sessionKey });
      queryClient.setQueryData<PortalSession>(sessionKey, (current) =>
        current ? { ...current, session: null } : current,
      );
      setLogoutCsrf(undefined);
      setNotice({ text: "Cerraste tu sesión.", success: true });
      broadcast();
      heading.current?.focus();
    } catch {
      setNotice({
        text: "No pudimos confirmar el cierre de sesión. Volvé a intentarlo.",
      });
    } finally {
      setLoggingOut(false);
    }
  }

  const active = session.data?.session;
  const openingLink = Boolean(
    link.invitation || link.code || link.firebaseLink,
  );
  const showingAccess = !active || openingLink || Boolean(logoutCsrf);
  return (
    <div className="supplier-portal">
      <a className="skip-link" href="#portal-main">
        Saltar al contenido
      </a>
      <header
        className={
          showingAccess
            ? "portal-heading portal-heading--auth"
            : "portal-heading"
        }
      >
        <div>
          <p className="portal-brand">
            <span className="brand__mark" aria-hidden="true">
              R
            </span>{" "}
            Reinventarse
          </p>
          <h1 ref={heading} tabIndex={-1}>
            Portal de proveedoras
          </h1>
        </div>
        {active && !openingLink && !logoutCsrf ? (
          <button
            className="button button--quiet"
            type="button"
            onClick={() => void signOut(active.csrfToken)}
          >
            Cerrar sesión
          </button>
        ) : null}
      </header>
      <main id="portal-main" tabIndex={-1}>
        {notice ? (
          <p
            role="status"
            className={`portal-notice${showingAccess ? " portal-notice--auth" : ""}${notice.success ? " portal-notice--success" : ""}`}
          >
            {notice.success ? <AdministrativeIconView name="check" /> : null}
            {notice.text}
          </p>
        ) : null}
        {logoutCsrf ? (
          <button
            className="button button--quiet"
            type="button"
            disabled={loggingOut}
            onClick={() => void signOut(logoutCsrf)}
          >
            {loggingOut ? "Cerrando sesión…" : "Reintentar cierre"}
          </button>
        ) : session.isPending ? (
          <p role="status">Comprobando tu sesión…</p>
        ) : session.isError ? (
          <div role="alert">
            <p>No pudimos comprobar tu sesión.</p>
            <button
              className="button button--quiet"
              type="button"
              onClick={() => void session.refetch()}
            >
              Reintentar
            </button>
          </div>
        ) : active && !openingLink ? (
          <div className="portal-private">
            <PortalAccount key={active.csrfToken} session={active} />
          </div>
        ) : (
          <PortalSignIn
            key={
              link.firebaseLink ??
              link.code ??
              link.invitation ??
              `sign-in-${remoteSessionChanges}`
            }
            mode={session.data.authMode}
            link={link}
            onSignedIn={onSignedIn}
            clearLink={
              openingLink
                ? () => {
                    forgetPortalEmail();
                    setLink({});
                    heading.current?.focus();
                  }
                : undefined
            }
          />
        )}
      </main>
    </div>
  );
}

function PortalSignIn({
  mode,
  link,
  onSignedIn,
  clearLink,
}: {
  mode: PortalSession["authMode"];
  link: ReturnType<typeof readLink>;
  onSignedIn: (result: PortalSession) => void;
  clearLink?: (() => void) | undefined;
}) {
  const completingEmail = Boolean(link.code || link.firebaseLink);
  const habitual = !link.invitation && !completingEmail;
  const missingVerification = Boolean(
    link.invitation && completingEmail && !link.verification,
  );
  const invitationStatus = useQuery({
    queryKey: [...invitationKey, link.invitation, link.verification],
    queryFn: () =>
      portalApi.invitationStatus(link.invitation!, link.verification),
    enabled: Boolean(link.invitation) && !missingVerification,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const invalidLink = missingVerification
    ? "superseded"
    : invitationStatus.data?.state !== "valid"
      ? invitationStatus.data?.state
      : undefined;
  const checkingLink = Boolean(
    link.invitation && !missingVerification && invitationStatus.isPending,
  );
  const recovering =
    invitationStatus.data?.state === "valid" &&
    invitationStatus.data.purpose === "recover";
  const [draft, setDraft] = useState(() =>
    link.invitation ? null : readPortalEmail(),
  );
  const [email, setEmail] = useState(
    completingEmail ? (draft?.email ?? "") : "",
  );
  const [pending, setPending] = useState(false);
  const [choosingGoogleTestAccount, setChoosingGoogleTestAccount] =
    useState(false);
  const [error, setError] = useState<string>();
  const [emailStatus, setEmailStatus] = useState<PortalEmailStatus>();
  const [deadline, setDeadline] = useState<number>();
  const seconds = useSecondsUntil(deadline);
  const resendWait =
    seconds <= 60
      ? `${seconds} s`
      : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  const invitationLimitReached = !habitual && emailStatus?.remaining === 0;
  const stageHeading = useRef<HTMLHeadingElement>(null);
  const waiting = Boolean(emailStatus);
  useEffect(() => {
    if (waiting) stageHeading.current?.focus();
  }, [waiting]);
  const needsFirebase = mode === "firebase";
  const firebase = useQuery({
    queryKey: ["supplier-portal-firebase"],
    queryFn: async () => {
      await initializeProjectGoogleAuth(await portalApi.firebaseConfig(), "portal");
      return true;
    },
    enabled:
      needsFirebase &&
      !invalidLink &&
      !checkingLink &&
      (habitual || completingEmail),
    retry: false,
    staleTime: Infinity,
  });

  useEffect(() => {
    if (!draft) return;
    const timer = setTimeout(
      () => {
        readPortalEmail();
        setEmail((value) => (value === draft.email ? "" : value));
        setDraft(null);
      },
      Math.max(0, draft.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [draft]);

  async function run(action: () => Promise<void>) {
    setPending(true);
    setError(undefined);
    try {
      await action();
    } catch (problem) {
      if (
        problem instanceof ApiClientError &&
        problem.code === "PORTAL_INVITATION_INVALID"
      ) {
        const current = await invitationStatus.refetch();
        if (current.data?.state === "valid")
          setError("Ingresá con el mismo correo al que llegó la invitación.");
      } else if (
        problem instanceof ApiClientError &&
        (problem.code === "PORTAL_ACCESS_DENIED" ||
          problem.code === "PORTAL_ACCESS_REVOKED")
      ) {
        setError(problem.message);
      } else if (
        completingEmail &&
        typeof problem === "object" &&
        problem &&
        "code" in problem &&
        (problem.code === "auth/expired-action-code" ||
          problem.code === "auth/invalid-action-code" ||
          problem.code === "TEST_IDENTITY_INVALID")
      ) {
        if (problem.code === "auth/expired-action-code") {
          forgetPortalEmail();
          setDraft(null);
          setEmail("");
        }
        setError(
          "El enlace pudo haber vencido o ya haberse usado. Revisá que el correo coincida o volvé al inicio y pedí un enlace nuevo.",
        );
      } else
        setError(
          "No pudimos verificar la identidad. Intentá nuevamente o pedí asistencia a Reinventarse.",
        );
    } finally {
      setPending(false);
    }
  }

  function requestEmail() {
    void run(async () => {
      const address = email.trim();
      const result = link.invitation
        ? await portalApi.invitationEmail(link.invitation)
        : await portalApi.email(address);
      setEmailStatus(result);
      setDeadline(Date.now() + result.retryAfterSeconds * 1000);
      if (result.state === "waiting" && !link.invitation)
        rememberPortalEmail(address);
    });
  }

  async function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!completingEmail) {
      requestEmail();
      return;
    }
    await run(async () => {
      const idToken =
        link.code && mode === "local-test"
          ? (await portalApi.localIdentity(email.trim(), link.code)).idToken
          : await verifyPortalEmailLink(email.trim(), link.firebaseLink ?? "");
      onSignedIn(
        await portalApi.exchange(idToken, link.invitation, link.verification),
      );
    });
  }

  function enterWithGoogle() {
    if (mode === "local-test") {
      setChoosingGoogleTestAccount(true);
      return;
    }
    void run(async () => {
      const popup = startGooglePopup("portal");
      try {
        const credential = await popup.credential;
        onSignedIn(
          await portalApi.exchange(await credential.user.getIdToken()),
        );
      } finally {
        await popup.clear().catch(() => undefined);
      }
    });
  }

  const firebaseUnavailable = firebase.isError ? (
    <div>
      <p role="status">No pudimos preparar la verificación de identidad.</p>
      <button
        className="button button--quiet"
        type="button"
        onClick={() => void firebase.refetch()}
      >
        Reintentar verificación
      </button>
    </div>
  ) : null;

  const heading =
    invalidLink || emailStatus?.state === "expired"
      ? "El enlace ya no está vigente"
      : completingEmail
        ? "Verificá tu correo"
        : waiting
          ? "Revisá tu correo"
          : recovering
            ? "Confirmá la recuperación"
            : link.invitation
              ? "Confirmá tu acceso"
              : "Ingresá a tu cuenta";

  return (
    <section
      className="portal-card portal-access"
      aria-labelledby="portal-access-heading"
    >
      <h2 id="portal-access-heading" ref={stageHeading} tabIndex={-1}>
        {heading}
      </h2>
      {mode === "local-test" && !invalidLink ? (
        <p className="portal-auth-hint">
          {habitual
            ? "Entorno de prueba. Usá una identidad sintética."
            : "Entorno de prueba. Usá las direcciones sintéticas del buzón."}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="portal-error">
          {error}
        </p>
      ) : null}
      {invalidLink ? (
        <p role="status">{unavailableLink[invalidLink]}</p>
      ) : checkingLink ? (
        <p role="status">Comprobando el enlace…</p>
      ) : invitationStatus.isError ? (
        <div role="alert">
          <p>No pudimos comprobar el enlace.</p>
          <button
            type="button"
            className="button button--quiet"
            onClick={() => void invitationStatus.refetch()}
          >
            Reintentar
          </button>
        </div>
      ) : emailStatus ? (
        emailStatus.state === "expired" ? (
          <p>
            Si todavía necesitás habilitar o recuperar tu acceso, pedí un enlace
            nuevo a Reinventarse.
          </p>
        ) : (
          <div className="portal-waiting">
            <p>
              {habitual
                ? "Si corresponde, vas a recibir un enlace para ingresar. Abrilo desde tu correo y usá la misma dirección."
                : recovering
                  ? "Si corresponde, vas a recibir un segundo mensaje en el mismo correo que recibió el aviso de recuperación. Abrí el enlace para recuperar tu acceso."
                  : "Si corresponde, vas a recibir un segundo mensaje en el mismo correo que recibió la invitación. Abrí el enlace para activar tu acceso al portal."}
            </p>
            <p>
              Si no encontrás el mensaje, revisá también Spam o Correo no
              deseado.
            </p>
            <p role={seconds > 0 ? "timer" : "status"}>
              {invitationLimitReached
                ? "Alcanzaste el límite"
                : seconds > 0
                  ? `Disponible para reenviar en ${resendWait}`
                  : "Ya podés pedir otro enlace"}
              {emailStatus.remaining !== null &&
              (invitationLimitReached ||
                emailStatus.remaining > 0 ||
                seconds > 0) ? (
                <>
                  <span aria-hidden="true" className="portal-waiting-separator">
                    {" · "}
                  </span>{" "}
                  <span className="portal-waiting-count">
                    {3 - emailStatus.remaining} de 3{" "}
                    {habitual ? "envíos utilizados" : "solicitudes utilizadas"}
                  </span>
                </>
              ) : null}
            </p>
            {invitationLimitReached ? (
              <p>
                Usá el último enlace que recibiste o pedí ayuda a Reinventarse.
              </p>
            ) : (
              <button
                className="button"
                type="button"
                disabled={pending || seconds > 0}
                onClick={requestEmail}
              >
                {pending ? "Solicitando enlace…" : "Pedir otro enlace"}
              </button>
            )}
          </div>
        )
      ) : link.invitation && !completingEmail ? (
        <>
          <p id="portal-invitation-help">
            {recovering
              ? "El enlace de verificación llegará al mismo correo que recibió el aviso de recuperación."
              : "El enlace de verificación llegará al mismo correo que recibió la invitación. Esa dirección quedará vinculada al Portal cuando la verifiques."}
          </p>
          <div className="portal-form">
            <button
              className="button"
              type="button"
              aria-describedby="portal-invitation-help"
              disabled={pending}
              onClick={requestEmail}
            >
              {pending
                ? "Solicitando enlace…"
                : "Enviar enlace de verificación"}
            </button>
          </div>
        </>
      ) : (
        <>
          {completingEmail ? (
            <p id="portal-email-step-help">
              {link.invitation
                ? "Escribí el correo que recibió este enlace de verificación. Una vez verificado, será el que uses para ingresar al portal."
                : "Escribí el correo que recibió este enlace para verificarlo e ingresar."}
            </p>
          ) : null}
          {completingEmail ? firebaseUnavailable : null}
          <form
            className={
              habitual ? "portal-form portal-email-method" : "portal-form"
            }
            aria-label={habitual ? "Ingreso por correo" : undefined}
            onSubmit={(event) => void submitEmail(event)}
          >
            <label htmlFor="portal-email">Correo electrónico</label>
            {habitual ? (
              <small id="portal-email-method-help">
                Te enviamos un enlace para ingresar.
              </small>
            ) : null}
            {completingEmail && draft && email === draft.email ? (
              <small>
                Precargamos el correo que escribiste en este navegador. Podés
                corregirlo si corresponde.
              </small>
            ) : null}
            <input
              id="portal-email"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              aria-describedby={
                habitual ? "portal-email-method-help" : "portal-email-step-help"
              }
              disabled={pending}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <button
              className="button"
              type="submit"
              disabled={
                pending ||
                (completingEmail && needsFirebase && !firebase.isSuccess)
              }
            >
              {pending
                ? "Procesando…"
                : completingEmail
                  ? "Verificar correo e ingresar"
                  : "Ingresar con mi correo"}
            </button>
          </form>
          {habitual ? (
            <>
              <div className="portal-method-divider" aria-hidden="true">
                o
              </div>
              <div>
                {firebaseUnavailable}
                <button
                  className="button button--quiet portal-google"
                  type="button"
                  disabled={pending || (needsFirebase && !firebase.isSuccess)}
                  aria-haspopup={mode === "local-test" ? "dialog" : undefined}
                  onClick={enterWithGoogle}
                >
                  <img src={googleIcon} alt="" width="20" height="20" />
                  {needsFirebase
                    ? "Ingresar con Google"
                    : "Ingresar con Google de prueba"}
                </button>
              </div>
              {mode === "local-test" ? (
                <PortalGoogleTestPicker
                  open={choosingGoogleTestAccount}
                  onClose={() => setChoosingGoogleTestAccount(false)}
                  onChoose={(account) => {
                    void run(async () => {
                      const { idToken } =
                        await portalApi.localIdentity(account);
                      onSignedIn(await portalApi.exchange(idToken));
                    });
                  }}
                />
              ) : null}
            </>
          ) : null}
        </>
      )}
      {clearLink || waiting ? (
        <button
          className="button button--quiet portal-back"
          type="button"
          disabled={pending}
          onClick={() => {
            if (clearLink) clearLink();
            else {
              setEmailStatus(undefined);
              stageHeading.current?.focus();
            }
          }}
        >
          Volver al inicio del portal
        </button>
      ) : null}
      {habitual && !waiting ? (
        <p className="portal-support">
          Si todavía no tenés acceso al portal o tenés problemas para ingresar,
          contactá al equipo de Reinventarse.
        </p>
      ) : null}
    </section>
  );
}
