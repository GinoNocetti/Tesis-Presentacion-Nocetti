import type { GmailTransport } from "../../mail/gmail.js";
import type { PortalMail } from "./access.js";
import { renderPortalMail } from "./portal-mail-template.js";

export function createPortalMail(
  transport: Pick<GmailTransport, "send">,
  recipients: readonly string[] | null,
  reportFailure: (reason: string) => void,
): PortalMail {
  const allowed = recipients === null ? null : new Set(recipients);
  const allows = (email: string) => allowed === null || allowed.has(email);
  return {
    real: true,
    allows,
    async deliver({ email, link, purpose }) {
      if (!allows(email)) throw new Error("F09_RECIPIENT_NOT_ALLOWED");
      try {
        await transport.send({ to: email, ...renderPortalMail(purpose, link) });
      } catch (error) {
        const reason =
          error instanceof Error && /^GMAIL_[A-Z_0-9]+$/.test(error.message)
            ? error.message
            : "GMAIL_DELIVERY_UNCERTAIN";
        reportFailure(reason);
        // Forward only the sanitized failure code, without the provider response.
        // eslint-disable-next-line preserve-caught-error
        throw new Error(reason);
      }
    },
  };
}
