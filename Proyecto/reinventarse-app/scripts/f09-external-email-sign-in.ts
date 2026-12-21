import type { Auth } from "firebase-admin/auth";
import type { AppConfig } from "../apps/api/src/config.js";

export async function signInExistingF09Email(
  auth: Auth,
  config: AppConfig,
  email: string,
) {
  if (
    !config.f09ExternalTest ||
    config.firebaseProjectId !== "reinventarse-f09-ensayo"
  ) {
    throw new Error("F09_EMAIL_PROBE_PROJECT_INVALID");
  }
  const record = await auth.getUserByEmail(email);
  if (
    record.disabled ||
    !record.emailVerified ||
    record.email?.toLowerCase() !== email
  ) {
    throw new Error("F09_EMAIL_PROBE_ACCOUNT_INVALID");
  }
  const action = new URL(
    await auth.generateSignInWithEmailLink(email, {
      url: new URL("/portal", config.appOrigin).href,
      handleCodeInApp: true,
    }),
  );
  if (
    ![
      "https://reinventarse-f09-ensayo.firebaseapp.com",
      "https://reinventarse-f09-ensayo.web.app",
    ].includes(action.origin)
  ) {
    throw new Error("F09_EMAIL_PROBE_LINK_INVALID");
  }
  const oobCode =
    action.searchParams.get("oobCode") ??
    URL.parse(action.searchParams.get("link") ?? "")?.searchParams.get(
      "oobCode",
    );
  if (!oobCode) throw new Error("F09_EMAIL_PROBE_LINK_INVALID");
  const result = await fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:signInWithEmailLink",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": config.firebaseWebApiKey,
      },
      body: JSON.stringify({ email, oobCode }),
    },
  );
  if (!result.ok) throw new Error(`F09_EMAIL_PROBE_HTTP_${result.status}`);
  const { idToken } = (await result.json()) as { idToken?: unknown };
  if (typeof idToken !== "string")
    throw new Error("F09_EMAIL_PROBE_TOKEN_MISSING");
  const decoded = await auth.verifyIdToken(idToken, true);
  if (
    decoded.uid !== record.uid ||
    decoded.firebase.sign_in_provider !== "password" ||
    !decoded.email_verified
  ) {
    throw new Error("F09_EMAIL_PROBE_IDENTITY_MISMATCH");
  }
  return { record, idToken, decoded };
}
