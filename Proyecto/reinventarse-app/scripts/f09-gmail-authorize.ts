import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { F09_TEST_PROJECT_ID } from "@reinventarse/contracts";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import {
  InvalidConfigurationError,
  loadConfig,
  loadF09GmailAuthorization,
} from "../apps/api/src/config.js";
import { GMAIL_SEND_SCOPE } from "../apps/api/src/mail/gmail.js";

const origin = "http://127.0.0.1:43230";
const redirectUri = `${origin}/oauth/callback`;

class ConsentSetupError extends Error {}

async function authorize() {
  const config = loadConfig();
  const gmail = loadF09GmailAuthorization(config);
  const clientFile = process.argv[2];
  if (!clientFile)
    throw new ConsentSetupError(
      "Indicá el archivo JSON del cliente OAuth web.",
    );
  const contents = await readFile(clientFile, "utf8").catch(() => {
    throw new ConsentSetupError(
      "No se pudo leer el archivo del cliente OAuth.",
    );
  });
  let client: null | {
    web?: {
      project_id?: string;
      client_id?: string;
      client_secret?: string;
      redirect_uris?: string[];
    };
  };
  try {
    client = JSON.parse(contents) as typeof client;
  } catch {
    throw new ConsentSetupError(
      "El archivo del cliente OAuth debe contener JSON válido.",
    );
  }
  const web = client?.web;
  if (
    typeof web?.project_id !== "string" ||
    !F09_TEST_PROJECT_ID.test(web.project_id) ||
    web.project_id === config.firebaseProjectId
  ) {
    throw new ConsentSetupError(
      "Usá el JSON del proyecto Gmail separado para el ensayo de F09.",
    );
  }
  if (
    typeof web.client_id !== "string" ||
    !web.client_id.endsWith(".apps.googleusercontent.com") ||
    typeof web.client_secret !== "string" ||
    !web.client_secret
  ) {
    throw new ConsentSetupError(
      "El JSON no incluye el identificador y el secreto de un cliente OAuth web.",
    );
  }
  if (
    !Array.isArray(web.redirect_uris) ||
    !web.redirect_uris.includes(redirectUri)
  ) {
    throw new ConsentSetupError(
      `La URI de retorno del cliente OAuth debe incluir ${redirectUri}.`,
    );
  }
  const clientId = web.client_id;
  const clientSecret = web.client_secret;
  const oauth = new OAuth2Client({
    clientId,
    clientSecret,
    redirectUri,
    transporterOptions: { timeout: 8_000, retry: false },
  });
  const { codeVerifier, codeChallenge } =
    await oauth.generateCodeVerifierAsync();
  if (!codeChallenge) throw new Error();
  const state = randomBytes(32).toString("base64url");
  const consent = oauth.generateAuthUrl({
    scope: GMAIL_SEND_SCOPE,
    access_type: "offline",
    prompt: "select_account consent",
    login_hint: gmail.sender,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
  });
  let used = false;
  const server = createServer((request, response) => {
    const url = URL.parse(request.url ?? "/", origin);
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    if (
      !url ||
      url.origin !== origin ||
      request.method !== "GET" ||
      request.headers.host !== new URL(origin).host
    ) {
      response.writeHead(400).end("Solicitud inválida.");
      return;
    }
    if (url.pathname === "/oauth/start" && !used) {
      response.writeHead(302, { Location: consent }).end();
      return;
    }
    const code = url.searchParams.get("code");
    if (
      used ||
      url.pathname !== "/oauth/callback" ||
      url.searchParams.get("state") !== state ||
      !code
    ) {
      response
        .writeHead(400)
        .end(
          "La autorización no se completó. Volvé a iniciar el consentimiento.",
        );
      return;
    }
    used = true;
    void (async () => {
      try {
        const { tokens } = await oauth.getToken({ code, codeVerifier });
        if (!tokens.refresh_token || tokens.scope !== GMAIL_SEND_SCOPE)
          throw new Error();
        await writeFile(
          gmail.credentialsFile,
          JSON.stringify({
            clientId,
            clientSecret,
            refreshToken: tokens.refresh_token,
            sender: gmail.sender,
            scope: GMAIL_SEND_SCOPE,
          }),
          { flag: "wx", mode: 0o600 },
        );
        response.end(
          "Autorización guardada localmente. Podés cerrar esta ventana.",
        );
        console.info("Autorización de ensayo guardada.");
      } catch {
        response
          .writeHead(502)
          .end(
            "La autorización no se pudo guardar. Revisá la configuración local.",
          );
        process.exitCode = 1;
      } finally {
        clearTimeout(timeout);
        server.close();
      }
    })();
  });
  const timeout = setTimeout(() => {
    console.error("Venció el tiempo para autorizar Gmail.");
    process.exitCode = 1;
    server.close();
  }, 300_000);
  server.once("error", () => {
    clearTimeout(timeout);
    console.error("El puerto local de autorización no está disponible.");
    process.exitCode = 1;
  });
  server.listen(43230, "127.0.0.1", () =>
    console.info(
      `Abrí ${origin}/oauth/start e ingresá con la casilla remitente de ensayo.`,
    ),
  );
}

try {
  await authorize();
} catch (error) {
  if (error instanceof InvalidConfigurationError) {
    console.error(
      `Revisá estos campos del perfil local: ${error.invalidFields.join(", ")}.`,
    );
  } else if (error instanceof ConsentSetupError) {
    console.error(error.message);
  } else {
    console.error("No se pudo preparar el consentimiento OAuth local.");
  }
  process.exitCode = 1;
}
