const key = "reinventarse.portal.email-draft";
const lifetime = 15 * 60_000;

export function forgetPortalEmail() {
  try {
    localStorage.removeItem(key);
  } catch {
    /* Storage may be unavailable. */
  }
}

export function rememberPortalEmail(email: string, now = Date.now()) {
  const expiresAt = now + lifetime;
  try {
    localStorage.setItem(key, JSON.stringify({ email, expiresAt }));
  } catch {
    /* Manual confirmation remains available. */
  }
  return expiresAt;
}

export function readPortalEmail(now = Date.now()) {
  try {
    const value = localStorage.getItem(key);
    if (!value) return null;
    const draft = JSON.parse(value) as { email?: unknown; expiresAt?: unknown };
    if (
      typeof draft.email === "string" &&
      /^[^\s@]+@[^\s@]+$/.test(draft.email) &&
      draft.email.length <= 254 &&
      typeof draft.expiresAt === "number" &&
      draft.expiresAt > now &&
      draft.expiresAt <= now + lifetime
    ) {
      return { email: draft.email, expiresAt: draft.expiresAt };
    }
  } catch {
    /* Invalid or unavailable storage falls back to manual entry. */
  }
  forgetPortalEmail();
  return null;
}
