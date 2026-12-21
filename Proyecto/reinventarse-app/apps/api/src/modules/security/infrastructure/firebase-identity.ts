import {
  applicationDefault,
  getApps,
  initializeApp,
  type Credential,
} from "firebase-admin/app";
import { getAuth, type UserRecord } from "firebase-admin/auth";
import type { PortalIdentityProvider } from "../../f09/access.js";
import {
  FirebaseIdentityUnavailableError,
  InvalidFirebaseIdentityError,
  type FirebaseIdentityProvider,
  type GoogleAccountRecord,
  type VerifiedGoogleIdentity,
} from "../application/identity-provider.js";

const appNamePrefix = "reinventarse-f02-auth-";
const invalidTokenCodes = new Set([
  "auth/argument-error",
  "auth/id-token-expired",
  "auth/id-token-revoked",
  "auth/invalid-id-token",
  "auth/user-disabled",
]);

function getFirebaseErrorCode(error: unknown): string | null {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    return error.code;
  }
  return null;
}

function toGoogleAccount(user: UserRecord): GoogleAccountRecord {
  const email = user.email?.trim();
  return {
    uid: user.uid,
    email: email ?? "",
    emailVerified: user.emailVerified,
    displayName: user.displayName?.trim().slice(0, 120) || null,
    disabled: user.disabled,
    isGoogleAccount: user.providerData.some(
      (provider) => provider.providerId === "google.com",
    ),
    tokensValidAfterTime: user.tokensValidAfterTime
      ? new Date(user.tokensValidAfterTime)
      : null,
  };
}

export class FirebaseAdminIdentityProvider
  implements FirebaseIdentityProvider, PortalIdentityProvider
{
  readonly #auth;

  constructor(
    private readonly projectId: string,
    private readonly portalOrigin?: string,
    credential?: Credential,
  ) {
    const appName = `${appNamePrefix}${projectId}`;
    const existing = getApps().find((app) => app.name === appName);
    const app =
      existing ??
      initializeApp(
        { projectId, credential: credential ?? applicationDefault() },
        appName,
      );
    this.#auth = getAuth(app);
  }

  async verifyGoogleIdToken(token: string): Promise<VerifiedGoogleIdentity> {
    return this.verifyIdToken(token, ["google.com"]);
  }

  async verifyPortalIdToken(
    token: string,
    method?: "email",
  ): Promise<VerifiedGoogleIdentity> {
    return this.verifyIdToken(
      token,
      method === "email" ? ["password"] : ["google.com", "password"],
    );
  }

  async createPortalEmailLink(email: string, continuation: string) {
    const link = await this.#auth.generateSignInWithEmailLink(email, {
      url: continuation,
      handleCodeInApp: true,
    });
    if (!this.portalOrigin) return link;
    return wrapPortalEmailLink(
      link,
      continuation,
      this.portalOrigin,
      this.projectId,
    );
  }

  private async verifyIdToken(
    token: string,
    providers: readonly string[],
  ): Promise<VerifiedGoogleIdentity> {
    try {
      const decoded = await this.#auth.verifyIdToken(token, true);
      const provider = decoded.firebase?.sign_in_provider;
      const email = decoded.email?.trim();
      const authTime = new Date(decoded.auth_time * 1_000);
      if (
        !providers.includes(provider) ||
        decoded.email_verified !== true ||
        !email ||
        Number.isNaN(authTime.getTime())
      ) {
        throw new InvalidFirebaseIdentityError();
      }
      return {
        uid: decoded.uid,
        email,
        displayName:
          typeof decoded.name === "string"
            ? decoded.name.trim().slice(0, 120) || null
            : null,
        authTime,
      };
    } catch (error) {
      if (error instanceof InvalidFirebaseIdentityError) throw error;
      const code = getFirebaseErrorCode(error);
      if (code && invalidTokenCodes.has(code)) {
        throw new InvalidFirebaseIdentityError();
      }
      throw new FirebaseIdentityUnavailableError();
    }
  }

  async getUserByUid(uid: string): Promise<GoogleAccountRecord | null> {
    try {
      return toGoogleAccount(await this.#auth.getUser(uid));
    } catch (error) {
      if (getFirebaseErrorCode(error) === "auth/user-not-found") return null;
      throw new FirebaseIdentityUnavailableError();
    }
  }

  async findGoogleUserByVerifiedEmail(
    email: string,
  ): Promise<GoogleAccountRecord | null> {
    try {
      return toGoogleAccount(await this.#auth.getUserByEmail(email));
    } catch (error) {
      if (getFirebaseErrorCode(error) === "auth/user-not-found") return null;
      throw new FirebaseIdentityUnavailableError();
    }
  }
}

export function wrapPortalEmailLink(
  link: string,
  continuation: string,
  origin: string,
  projectId: string,
): string {
  const firebaseLink = URL.parse(link);
  const portal = URL.parse(continuation);
  if (
    !firebaseLink ||
    ![
      `https://${projectId}.firebaseapp.com`,
      `https://${projectId}.web.app`,
    ].includes(firebaseLink.origin) ||
    firebaseLink.username ||
    firebaseLink.password ||
    !portal ||
    portal.origin !== origin ||
    portal.pathname !== "/portal" ||
    portal.search
  ) {
    throw new FirebaseIdentityUnavailableError();
  }
  // The browser SDK consumes the original Firebase link. Keep its code out of HTTP request URLs.
  const fragment = new URLSearchParams(portal.hash.slice(1));
  fragment.set("firebase", firebaseLink.href);
  portal.hash = fragment.toString();
  return portal.href;
}
