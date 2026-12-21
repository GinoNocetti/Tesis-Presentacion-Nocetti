import type { GmailTransport } from "../../mail/gmail.js";
import type { OrderMailTransport } from "./mail.js";

export function gmailOrderTransport(gmail: GmailTransport): OrderMailTransport {
  return async (message) => {
    try {
      await gmail.send(message);
      return "accepted";
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (["GMAIL_TOKEN_UNAVAILABLE", "GMAIL_SEND_HTTP_429"].includes(code))
        return "retry";
      if (
        ["GMAIL_REAUTH_REQUIRED", "GMAIL_MESSAGE_INVALID"].includes(code) ||
        (/^GMAIL_SEND_HTTP_4[0-9]{2}$/u.test(code) &&
          !["GMAIL_SEND_HTTP_408", "GMAIL_SEND_HTTP_409"].includes(code))
      )
        return "rejected";
      return "uncertain";
    }
  };
}
