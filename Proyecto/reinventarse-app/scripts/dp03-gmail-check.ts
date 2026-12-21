import { readFile, realpath } from "node:fs/promises";
import { OAuth2Client } from "google-auth-library";
import {
  createGmailTransport,
  GMAIL_SEND_SCOPE,
  loadGmailCredentials,
} from "../apps/api/src/mail/gmail.js";
import { createPortalMail } from "../apps/api/src/modules/f09/gmail-portal-mail.js";

const purposes = ["invite", "sign-in", "recover"] as const;
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const projectPattern = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

function abort(reason: string): never {
  throw new Error(reason);
}

async function main() {
  const [action, purpose, ...extra] = process.argv.slice(2);
  if (
    extra.length ||
    (action !== "--check" && action !== "--renew" && action !== "--send") ||
    (action !== "--send" && purpose !== undefined) ||
    (action === "--send" &&
      purpose !== "all" &&
      !purposes.some((item) => item === purpose))
  ) {
    abort("DP03_USAGE");
  }
  const {
    DP03_GMAIL_PROJECT: project,
    DP03_GMAIL_CLIENT_FILE: clientFile,
    DP03_GMAIL_CREDENTIALS_FILE: credentialsFile,
    DP03_GMAIL_SENDER: sender,
    DP03_GMAIL_RECIPIENTS: list,
  } = process.env;
  const recipients = (list ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase());
  if (
    !project ||
    !projectPattern.test(project) ||
    project.startsWith("reinventarse-f09-") ||
    !clientFile ||
    !credentialsFile ||
    !sender ||
    !/^[a-z0-9.]+@gmail\.com$/.test(sender) ||
    recipients.length !== 2 ||
    new Set(recipients).size !== 2 ||
    recipients.includes(sender) ||
    recipients.some((item) => item.length > 254 || !emailPattern.test(item))
  ) {
    abort("DP03_PROFILE_INVALID");
  }
  const paths = await Promise.all([
    realpath(clientFile),
    realpath(credentialsFile),
  ]);
  if (
    paths[0].toLowerCase() === paths[1].toLowerCase() ||
    paths.some((file) =>
      /(^|[\\/])credentials-f09-gmail(?:-client)?\.local\.json$/i.test(file),
    )
  ) {
    abort("DP03_TEST_FILES_REFUSED");
  }
  const client = JSON.parse(await readFile(clientFile, "utf8")) as {
    web?: {
      project_id?: unknown;
      client_id?: unknown;
      client_secret?: unknown;
    };
  } | null;
  const credentials = await loadGmailCredentials(credentialsFile);
  if (
    client?.web?.project_id !== project ||
    client.web.client_id !== credentials.clientId ||
    client.web.client_secret !== credentials.clientSecret ||
    sender !== credentials.sender
  ) {
    abort("DP03_CREDENTIALS_MISMATCH");
  }
  if (action === "--check") {
    console.log("DP-03 · perfil y credenciales coinciden localmente.");
    return;
  }
  if (action === "--renew") {
    const oauth = new OAuth2Client({
      clientId: credentials.clientId,
      clientSecret: credentials.clientSecret,
      transporterOptions: { timeout: 8_000, retry: false },
    });
    oauth.setCredentials({ refresh_token: credentials.refreshToken });
    const { token } = await oauth.getAccessToken();
    if (!token) abort("DP03_RENEWAL_FAILED");
    const { scopes } = await oauth.getTokenInfo(token);
    if (scopes.length !== 1 || scopes[0] !== GMAIL_SEND_SCOPE) {
      abort("DP03_RENEWED_SCOPE_INVALID");
    }
    console.log(
      "DP-03 · Gmail renovó el acceso con el único permiso gmail.send.",
    );
    return;
  }
  const selected = purposes.filter(
    (item) => purpose === "all" || item === purpose,
  );
  const transport = await createGmailTransport(sender, credentialsFile);
  const mail = createPortalMail(
    {
      send: (message) =>
        transport.send({
          ...message,
          subject: `[DP-03 · Prueba] ${message.subject}`,
        }),
    },
    recipients,
    () => {},
  );
  for (const item of selected) {
    await mail.deliver({
      email: recipients[0]!,
      purpose: item,
      link: "https://reinventarse-f09-ensayo.web.app/#comprobacion-de-correo",
    });
    console.log(
      `DP-03 · Gmail aceptó ${item}. Recepción pendiente de confirmar.`,
    );
  }
}

try {
  await main();
} catch (error) {
  const reason =
    error instanceof Error && /^(DP03|GMAIL)_[A-Z0-9_]+$/.test(error.message)
      ? error.message
      : "DP03_CHECK_FAILED";
  console.error(reason);
  process.exitCode = 1;
}
