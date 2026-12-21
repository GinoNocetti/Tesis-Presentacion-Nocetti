import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  ActionSucceeded,
  AdminSessionResponse,
  CurrentSession,
  LoginChallenge,
  PublicFirebaseConfig,
} from "@reinventarse/contracts";
import { ApiClientError, requestJson } from "../../shared/api-client.js";
import {
  initializeProjectGoogleAuth,
  startGooglePopup,
} from "./firebase-client.js";

const SESSION_ENDED_EVENT = "reinventarse:session-invalid";
const CHANNEL_NAME = "reinventarse-admin-session-v1";
const HEARTBEAT_INTERVAL_MS = 60_000;
const GOOGLE_PREPARATION_TIMEOUT_MS = 15_000;
type GoogleStatus = "preparing" | "ready" | "unavailable";

interface SessionContextValue {
  readonly session: AdminSessionResponse | null;
  readonly isLoading: boolean;
  readonly googleStatus: GoogleStatus;
  readonly message: string | null;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

function friendlyError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.code === "ADMIN_ACCESS_DENIED") {
      return "Google verificó tu identidad, pero todavía no está vinculada a una cuenta de personal habilitada.";
    }
    if (error.code === "RECENT_GOOGLE_AUTHENTICATION_REQUIRED") {
      return "Volvé a elegir tu cuenta de Google para iniciar una sesión reciente.";
    }
    if (error.code === "IDENTITY_PROVIDER_UNAVAILABLE") {
      return "Firebase no está disponible ahora. Intentá nuevamente en unos minutos.";
    }
    if (error.code === "RECENT_AUTHENTICATION_REQUIRED") {
      return "Volvé a iniciar sesión para confirmar la administración de accesos.";
    }
    return error.message;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    if (error.code === "auth/popup-closed-by-user") {
      return "Se cerró la ventana de Google antes de completar el acceso.";
    }
    if (error.code === "auth/unauthorized-domain") {
      return "Este dominio todavía no está habilitado en Firebase Authentication.";
    }
    if (error.code === "auth/popup-blocked") {
      return "El navegador bloqueó la ventana de Google. Permití la ventana emergente e intentá nuevamente.";
    }
    if (/^auth\/[a-z0-9-]+$/i.test(error.code)) {
      return `No se pudo iniciar sesión. Código de autenticación: ${error.code}.`;
    }
  }
  return "No se pudo iniciar sesión. Revisá la conexión e intentá nuevamente.";
}

export function SessionProvider({ children }: PropsWithChildren) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<AdminSessionResponse | null>(null);
  const [googleStatus, setGoogleStatus] = useState<GoogleStatus>("preparing");
  const [isLoading, setIsLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const lastHeartbeat = useRef(0);
  const preparation = useRef<Promise<void> | null>(null);
  const signingIn = useRef(false);

  const clearLocalSession = useCallback(() => {
    setSession(null);
    lastHeartbeat.current = 0;
    queryClient.clear();
  }, [queryClient]);

  const prepareGoogle = useCallback(() => {
    if (preparation.current) return preparation.current;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("Google sign-in preparation timed out"));
      }, GOOGLE_PREPARATION_TIMEOUT_MS);
    });
    preparation.current = Promise.race([
      requestJson<PublicFirebaseConfig>("/api/v1/public-config", {
        signal: controller.signal,
      }).then(initializeProjectGoogleAuth),
      deadline,
    ])
      .then(() => setGoogleStatus("ready"))
      .catch((error: unknown) => {
        setGoogleStatus("unavailable");
        throw error;
      })
      .finally(() => {
        clearTimeout(timer);
        preparation.current = null;
      });
    return preparation.current;
  }, []);

  useEffect(() => {
    void prepareGoogle().catch(() => undefined);
  }, [prepareGoogle]);

  useEffect(() => {
    let cancelled = false;
    const loadInitialSession = async () => {
      try {
        const result = await requestJson<CurrentSession>(
          "/api/v1/auth/session",
          { signal: AbortSignal.timeout(GOOGLE_PREPARATION_TIMEOUT_MS) },
        );
        if (cancelled) return;
        if (result.session) setSession(result.session);
        else clearLocalSession();
      } catch (error) {
        if (!cancelled) setMessage(friendlyError(error));
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void loadInitialSession();
    return () => {
      cancelled = true;
    };
  }, [clearLocalSession]);

  useEffect(() => {
    const onInvalid = () => {
      clearLocalSession();
      setMessage("Tu sesión venció o fue revocada. Iniciá sesión nuevamente.");
    };
    window.addEventListener(SESSION_ENDED_EVENT, onInvalid);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, onInvalid);
  }, [clearLocalSession]);

  useEffect(() => {
    if (!session) return;
    let channel: BroadcastChannel | undefined;
    if ("BroadcastChannel" in window) {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent<unknown>) => {
        if (
          typeof event.data === "object" &&
          event.data !== null &&
          "type" in event.data &&
          event.data.type === "session-ended"
        ) {
          clearLocalSession();
          setMessage("La sesión se cerró en otra pestaña.");
        }
      };
    }
    return () => channel?.close();
  }, [session, clearLocalSession]);

  useEffect(() => {
    if (!session) return;
    let inFlight = false;
    const sendActivity = () => {
      if (document.visibilityState !== "visible" || inFlight) return;
      const now = Date.now();
      if (now - lastHeartbeat.current < HEARTBEAT_INTERVAL_MS) return;
      lastHeartbeat.current = now;
      inFlight = true;
      void requestJson<ActionSucceeded>("/api/v1/auth/activity", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": session.csrfToken,
        },
        body: "{}",
      })
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    };
    window.addEventListener("pointerdown", sendActivity, { passive: true });
    window.addEventListener("keydown", sendActivity);
    return () => {
      window.removeEventListener("pointerdown", sendActivity);
      window.removeEventListener("keydown", sendActivity);
    };
  }, [session]);

  const signIn = useCallback(async () => {
    if (signingIn.current) return;
    signingIn.current = true;

    let clearFirebaseAuth: (() => Promise<void>) | undefined;
    try {
      setMessage(null);
      if (googleStatus !== "ready") {
        // Loading the SDK needs no user gesture. Opening a popup does.
        setGoogleStatus("preparing");
        await prepareGoogle();
        return;
      }
      const popup = startGooglePopup();
      clearFirebaseAuth = popup.clear;
      const credential = await popup.credential;
      const idToken = await credential.user.getIdToken();
      const exchange = async () => {
        const challenge = await requestJson<LoginChallenge>(
          "/api/v1/auth/challenge",
          {
            cache: "no-store",
            signal: AbortSignal.timeout(GOOGLE_PREPARATION_TIMEOUT_MS),
          },
        );
        return requestJson<CurrentSession>("/api/v1/auth/session", {
          method: "POST",
          signal: AbortSignal.timeout(GOOGLE_PREPARATION_TIMEOUT_MS),
          headers: {
            "content-type": "application/json",
            "x-csrf-token": challenge.csrfToken,
          },
          body: JSON.stringify({ idToken }),
        });
      };
      // The challenge cookie is shared across tabs. Serialize exchanges when
      // Web Locks are available and retry one rejected challenge elsewhere.
      const exchangeWithRetry = () =>
        exchange().catch((error: unknown) => {
          if (
            error instanceof ApiClientError &&
            error.code === "LOGIN_CHALLENGE_INVALID"
          ) {
            return exchange();
          }
          throw error;
        });
      const result = navigator.locks
        ? await navigator.locks.request(
            "reinventarse-google-session",
            { signal: AbortSignal.timeout(GOOGLE_PREPARATION_TIMEOUT_MS) },
            exchangeWithRetry,
          )
        : await exchangeWithRetry();
      if (!result.session) {
        throw new Error("El servidor no creó la sesión administrativa.");
      }
      queryClient.clear();
      setSession(result.session);
      setMessage(null);
    } catch (error) {
      setMessage(friendlyError(error));
    } finally {
      if (clearFirebaseAuth) {
        try {
          await clearFirebaseAuth();
        } catch {
          // The server session remains authoritative and no Firebase auth state
          // is persisted outside this tab's memory.
        }
      }
      signingIn.current = false;
    }
  }, [googleStatus, prepareGoogle, queryClient]);

  const signOutSession = useCallback(async () => {
    if (!session) return;
    try {
      await requestJson<ActionSucceeded>("/api/v1/auth/logout", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": session.csrfToken,
        },
        body: "{}",
      });
      clearLocalSession();
      setMessage(null);
      if ("BroadcastChannel" in window) {
        const channel = new BroadcastChannel(CHANNEL_NAME);
        channel.postMessage({ type: "session-ended" });
        channel.close();
      }
    } catch (error) {
      setMessage(friendlyError(error));
    }
  }, [session, clearLocalSession]);

  const value = useMemo<SessionContextValue>(
    () => ({
      session,
      isLoading,
      googleStatus,
      message,
      signIn,
      signOut: signOutSession,
    }),
    [session, isLoading, googleStatus, message, signIn, signOutSession],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error("SessionProvider no está disponible.");
  return context;
}
