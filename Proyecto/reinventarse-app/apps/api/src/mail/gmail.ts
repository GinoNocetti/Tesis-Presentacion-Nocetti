import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { OAuth2Client } from "google-auth-library";

export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

export async function loadGmailCredentials(file: string) {
  try {
    const data: unknown = JSON.parse(await readFile(file, "utf8"));
    if (
      !data ||
      typeof data !== "object" ||
      !("clientId" in data) ||
      typeof data.clientId !== "string" ||
      !data.clientId.endsWith(".apps.googleusercontent.com") ||
      !("clientSecret" in data) ||
      typeof data.clientSecret !== "string" ||
      !data.clientSecret ||
      !("refreshToken" in data) ||
      typeof data.refreshToken !== "string" ||
      !data.refreshToken ||
      !("sender" in data) ||
      typeof data.sender !== "string" ||
      !("scope" in data) ||
      data.scope !== GMAIL_SEND_SCOPE
    )
      throw new Error();
    return {
      clientId: data.clientId,
      clientSecret: data.clientSecret,
      refreshToken: data.refreshToken,
      sender: data.sender,
    };
  } catch {
    throw new Error("GMAIL_CREDENTIALS_INVALID");
  }
}

type MailMessage = { to: string; subject: string; text: string; html?: string };

export class GmailTransport {
  constructor(
    private readonly sender: string,
    private readonly accessToken: () => Promise<string | null | undefined>,
    private readonly request: typeof fetch = fetch,
  ) {}

  async send({ to, subject, text, html }: MailMessage): Promise<void> {
    const address = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
    if (
      !address.test(to) ||
      !address.test(this.sender) ||
      !subject.trim() ||
      /[\r\n]/.test(subject) ||
      subject.length > 250
    ) {
      throw new Error("GMAIL_MESSAGE_INVALID");
    }
    const part = (kind: "plain" | "html", value: string) => [
      `Content-Type: text/${kind}; charset=UTF-8`,
      "Content-Transfer-Encoding: base64",
      "",
      ...(Buffer.from(value)
        .toString("base64")
        .match(/.{1,76}/g) ?? []),
    ];
    const boundary = "reinventarse-" + randomUUID();
    const encodedSubject = subject
      .match(/.{1,10}/gsu)!
      .map((part) => `=?UTF-8?B?${Buffer.from(part).toString("base64")}?=`)
      .join("\r\n ");
    const raw = [
      `From: Reinventarse <${this.sender}>`,
      `To: <${to}>`,
      `Subject: ${encodedSubject}`,
      "MIME-Version: 1.0",
      ...(html
        ? [
            `Content-Type: multipart/alternative; boundary="${boundary}"`,
            "",
            `--${boundary}`,
            ...part("plain", text),
            `--${boundary}`,
            ...part("html", html),
            `--${boundary}--`,
          ]
        : part("plain", text)),
      "",
    ].join("\r\n");
    let token: string | null | undefined;
    try {
      token = await this.accessToken();
    } catch (error) {
      const data = (
        error as { response?: { data?: { error?: unknown } } } | null
      )?.response?.data;
      // The provider error may contain authorization headers or request data.
      // eslint-disable-next-line preserve-caught-error
      throw new Error(
        data?.error === "invalid_grant"
          ? "GMAIL_REAUTH_REQUIRED"
          : "GMAIL_TOKEN_UNAVAILABLE",
      );
    }
    if (!token) throw new Error("GMAIL_TOKEN_UNAVAILABLE");
    const response = await this.request(
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
      {
        method: "POST",
        redirect: "error",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ raw: Buffer.from(raw).toString("base64url") }),
        signal: AbortSignal.timeout(10_000),
      },
    ).catch(() => {
      throw new Error("GMAIL_DELIVERY_UNCERTAIN");
    });
    await response.body?.cancel().catch(() => undefined);
    if (!response.ok) throw new Error(`GMAIL_SEND_HTTP_${response.status}`);
  }
}

export async function createGmailTransport(
  sender: string,
  credentialsFile: string,
) {
  const credentials = await loadGmailCredentials(credentialsFile);
  if (credentials.sender !== sender) throw new Error("GMAIL_SENDER_MISMATCH");
  const oauth = new OAuth2Client({
    clientId: credentials.clientId,
    clientSecret: credentials.clientSecret,
    transporterOptions: { timeout: 6_000, retry: false },
  });
  oauth.setCredentials({ refresh_token: credentials.refreshToken });
  return new GmailTransport(
    sender,
    async () => (await oauth.getAccessToken()).token,
  );
}
