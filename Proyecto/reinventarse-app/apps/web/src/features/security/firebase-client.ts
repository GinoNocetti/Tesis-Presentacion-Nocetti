import {
  F09_EXTERNAL_ORIGINS,
  F09_PRESENTATION_ORIGIN,
  F09_TEST_PROJECT_ID,
  type PublicFirebaseConfig,
} from "@reinventarse/contracts";

const PROJECT_ID = "reinventarse---demo";
const APP_ID = "1:492980167220:web:fd3aa5f57f92297965a061";
const SDK_BASE = "https://www.gstatic.com/firebasejs/13.2.0";
const APP_SDK_URL = `${SDK_BASE}/firebase-app.js`;
const AUTH_SDK_URL = `${SDK_BASE}/firebase-auth.js`;

interface FirebaseApp {
  readonly name: string;
  readonly options: {
    readonly projectId?: string;
    readonly appId?: string;
    readonly apiKey?: string;
  };
}

interface FirebaseAuth {
  readonly app: FirebaseApp;
}

interface GoogleAuthProvider {
  setCustomParameters(parameters: { prompt: "select_account" }): void;
}

interface FirebaseUserCredential {
  readonly user: {
    getIdToken(): Promise<string>;
  };
}

interface FirebaseAppSdk {
  getApps(): FirebaseApp[];
  initializeApp(options: PublicFirebaseConfig, name: string): FirebaseApp;
}

interface FirebaseAuthSdk {
  getAuth(app: FirebaseApp): FirebaseAuth;
  initializeAuth(
    app: FirebaseApp,
    options: { persistence: unknown },
  ): FirebaseAuth;
  readonly inMemoryPersistence: unknown;
  readonly browserPopupRedirectResolver: unknown;
  readonly GoogleAuthProvider: new () => GoogleAuthProvider;
  signInWithPopup(
    auth: FirebaseAuth,
    provider: GoogleAuthProvider,
    resolver: unknown,
  ): Promise<FirebaseUserCredential>;
  signOut(auth: FirebaseAuth): Promise<void>;
  isSignInWithEmailLink(auth: FirebaseAuth, link: string): boolean;
  signInWithEmailLink(
    auth: FirebaseAuth,
    email: string,
    link: string,
  ): Promise<FirebaseUserCredential>;
}

interface FirebaseSdk {
  readonly app: FirebaseAppSdk;
  readonly auth: FirebaseAuthSdk;
}

let sdkPromise: Promise<FirebaseSdk> | undefined;
let sdk: FirebaseSdk | undefined;
type AuthSurface = "management" | "portal";
const authInstances: Partial<Record<AuthSurface, FirebaseAuth>> = {};

async function loadFirebaseSdk(): Promise<FirebaseSdk> {
  if (!sdkPromise) {
    sdkPromise = Promise.all([
      import(/* @vite-ignore */ APP_SDK_URL),
      import(/* @vite-ignore */ AUTH_SDK_URL),
    ])
      .then(([appModule, authModule]) => {
        const loaded = {
          app: appModule as unknown as FirebaseAppSdk,
          auth: authModule as unknown as FirebaseAuthSdk,
        };
        sdk = loaded;
        return loaded;
      })
      .catch((error: unknown) => {
        sdkPromise = undefined;
        throw error;
      });
  }
  return sdkPromise;
}

function validateConfiguration(configuration: PublicFirebaseConfig, surface: AuthSurface): void {
  const demo =
    configuration.projectId === PROJECT_ID && configuration.appId === APP_ID;
  const externalTest =
    (F09_EXTERNAL_ORIGINS.includes(window.location.origin) ||
      (surface === "portal" && window.location.origin === F09_PRESENTATION_ORIGIN)) &&
    F09_TEST_PROJECT_ID.test(configuration.projectId) &&
    /^1:\d+:web:[a-f0-9]+$/.test(configuration.appId);
  if (
    !(demo || externalTest) ||
    !configuration.apiKey ||
    configuration.authDomain !== `${configuration.projectId}.firebaseapp.com`
  ) {
    throw new Error(
      "La configuración de Firebase no coincide con una app aprobada.",
    );
  }
}

export async function initializeProjectGoogleAuth(
  configuration: PublicFirebaseConfig,
  surface: AuthSurface = "management",
): Promise<void> {
  validateConfiguration(configuration, surface);
  if (authInstances[surface]) return;

  const modules = await loadFirebaseSdk();
  const appName = `reinventarse-web-${configuration.projectId}-${surface}`;
  const existing = modules.app.getApps().find((app) => app.name === appName);
  const app = existing ?? modules.app.initializeApp(configuration, appName);
  if (
    app.options.projectId !== configuration.projectId ||
    app.options.appId !== configuration.appId ||
    app.options.apiKey !== configuration.apiKey
  ) {
    throw new Error("La instancia Firebase no coincide con el proyecto configurado.");
  }
  try {
    authInstances[surface] = modules.auth.initializeAuth(app, {
      persistence: modules.auth.inMemoryPersistence,
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "auth/already-initialized"
    ) {
      // Vite hot reload reuses the already initialized in-memory Auth instance.
      authInstances[surface] = modules.auth.getAuth(app);
    } else {
      throw error;
    }
  }
}

export function startGooglePopupWithSdk(
  auth: FirebaseAuth,
  authSdk: FirebaseAuthSdk,
): Promise<FirebaseUserCredential> {
  const provider = new authSdk.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  // Call synchronously from the click handler to preserve the browser gesture.
  return authSdk.signInWithPopup(
    auth,
    provider,
    authSdk.browserPopupRedirectResolver,
  );
}

export function startGooglePopup(surface: AuthSurface = "management"): {
  readonly credential: Promise<FirebaseUserCredential>;
  clear(): Promise<void>;
} {
  const auth = authInstances[surface];
  if (!sdk || !auth) {
    throw new Error("La configuración Firebase todavía no está lista.");
  }
  const authSdk = sdk.auth;
  const credential = startGooglePopupWithSdk(auth, authSdk);
  return {
    credential,
    clear: () => authSdk.signOut(auth),
  };
}

export async function verifyPortalEmailLink(
  email: string,
  link: string,
): Promise<string> {
  const auth = authInstances.portal;
  if (
    !sdk ||
    !auth ||
    !sdk.auth.isSignInWithEmailLink(auth, link)
  )
    throw new Error("El enlace de correo no es válido.");
  try {
    const credential = await sdk.auth.signInWithEmailLink(
      auth,
      email,
      link,
    );
    return await credential.user.getIdToken();
  } finally {
    await sdk.auth.signOut(auth).catch(() => undefined);
  }
}
