import { describe, expect, it, vi } from "vitest";
import { startGooglePopupWithSdk } from "./firebase-client.js";

describe("Firebase Google popup setup", () => {
  it("passes the browser popup resolver with the Google provider", async () => {
    const auth = {} as Parameters<typeof startGooglePopupWithSdk>[0];
    const resolver = { type: "browser-popup-redirect-resolver" };
    const credential = {
      user: { getIdToken: async () => "synthetic-id-token" },
    };
    const setCustomParameters = vi.fn();
    class GoogleAuthProvider {
      setCustomParameters = setCustomParameters;
    }
    const signInWithPopup = vi.fn().mockResolvedValue(credential);
    const authSdk = {
      GoogleAuthProvider,
      browserPopupRedirectResolver: resolver,
      signInWithPopup,
    } as unknown as Parameters<typeof startGooglePopupWithSdk>[1];

    await expect(startGooglePopupWithSdk(auth, authSdk)).resolves.toBe(
      credential,
    );

    expect(setCustomParameters).toHaveBeenCalledWith({
      prompt: "select_account",
    });
    expect(signInWithPopup).toHaveBeenCalledWith(
      auth,
      expect.any(GoogleAuthProvider),
      resolver,
    );
  });
});
