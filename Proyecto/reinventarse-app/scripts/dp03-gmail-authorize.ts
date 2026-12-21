import { randomBytes } from "node:crypto";
import { lstat, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, isAbsolute, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import { GMAIL_SEND_SCOPE } from "../apps/api/src/mail/gmail.js";

const projectId = "reinventarse-correo";
const localHost = "127.0.0.1:43232";
const flowMs = 300_000;

function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function authorize() {
  const {
    DP03_GMAIL_PROJECT: project,
    DP03_GMAIL_CLIENT_FILE: clientFile,
    DP03_GMAIL_CREDENTIALS_FILE: output,
    DP03_GMAIL_SENDER: sender,
    DP03_GMAIL_RECEIVER: origin,
    DP03_GMAIL_RECEIVER_KEY: key,
  } = process.env;
  requireValue(
    project === projectId &&
      clientFile &&
      output &&
      sender &&
      /^[a-z0-9.]+@gmail\.com$/.test(sender) &&
      origin &&
      /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.onrender\.com$/.test(
        origin,
      ) &&
      key &&
      /^[A-Za-z0-9_-]{43}$/.test(key),
    "DP03_PROFILE_INVALID",
  );
  const privateDir = await realpath("../configuracion-local/dp03");
  const [clientPath, outputDir] = await Promise.all([
    realpath(clientFile),
    realpath(dirname(output)),
  ]);
  const clientRelativePath = relative(privateDir, clientPath);
  requireValue(
    clientRelativePath &&
      !isAbsolute(clientRelativePath) &&
      !clientRelativePath.startsWith(`..${sep}`) &&
      clientRelativePath !== ".." &&
      outputDir === privateDir,
    "DP03_PRIVATE_PATHS_REQUIRED",
  );
  const outputExists = await lstat(output).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return false;
    },
  );
  requireValue(!outputExists, "DP03_OUTPUT_ALREADY_EXISTS");

  const redirectUri = `${origin}/oauth/gmail/callback`;
  const client = JSON.parse(await readFile(clientPath, "utf8")) as {
    web?: {
      project_id?: unknown;
      client_id?: unknown;
      client_secret?: unknown;
      redirect_uris?: unknown;
    };
  } | null;
  const web = client?.web;
  requireValue(
    web?.project_id === projectId &&
      typeof web.client_id === "string" &&
      web.client_id.endsWith(".apps.googleusercontent.com") &&
      typeof web.client_secret === "string" &&
      web.client_secret &&
      Array.isArray(web.redirect_uris) &&
      web.redirect_uris.length === 1 &&
      web.redirect_uris[0] === redirectUri,
    "DP03_CLIENT_OR_RETURN_MISMATCH",
  );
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
  const state = randomBytes(32).toString("base64url");
  const consent = oauth.generateAuthUrl({
    scope: GMAIL_SEND_SCOPE,
    access_type: "offline",
    prompt: "select_account consent",
    login_hint: sender,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
  });

  const interruption = new AbortController();
  const stop = () => interruption.abort();
  const request = (action: "start" | "claim" | "cancel") =>
    fetch(`${origin}/oauth/gmail/${action}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "text/plain" },
      body: state,
      redirect: "error",
      signal:
        action === "cancel"
          ? AbortSignal.timeout(8_000)
          : AbortSignal.any([AbortSignal.timeout(8_000), interruption.signal]),
    });

  // Warm a sleeping Free instance before opening the short consent window.
  const health = await fetch(`${origin}/healthz`, {
    redirect: "error",
    signal: AbortSignal.timeout(90_000),
  });
  requireValue(
    health.ok && (await health.text()) === "ok",
    "DP03_RECEIVER_UNAVAILABLE",
  );
  let redirected = false;
  let ready = false;
  const launcher = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (
      !ready ||
      redirected ||
      req.method !== "GET" ||
      req.headers.host !== localHost ||
      req.url !== "/oauth/start"
    ) {
      res.writeHead(404).end();
      return;
    }
    redirected = true;
    res.writeHead(303, { Location: consent }).end();
  });
  await new Promise<void>((resolve, reject) => {
    launcher.once("error", reject);
    launcher.listen(43232, "127.0.0.1", resolve);
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      throw new Error("DP03_LOCAL_LAUNCHER_IN_USE", { cause: error });
    }
    throw error;
  });
  process.once("SIGINT", stop);
  let pending = true;
  try {
    const waitUntil = Date.now() + flowMs;
    let start = await request("start");
    if (start.status === 409) {
      console.info(
        "Hay un intento anterior pendiente. Esperando a que se libere la ventana de consentimiento (hasta cinco minutos).",
      );
      while (start.status === 409 && Date.now() < waitUntil) {
        await delay(2_000, undefined, { signal: interruption.signal });
        start = await request("start");
      }
    }
    requireValue(start.status !== 409, "DP03_RECEIVER_WINDOW_BUSY");
    requireValue(start.status !== 401, "DP03_RECEIVER_KEY_REJECTED");
    requireValue(start.status === 201, "DP03_RECEIVER_START_REFUSED");
    const deadline = Date.now() + flowMs;
    ready = true;
    console.info(
      `Abrí http://${localHost}/oauth/start y elegí la cuenta institucional remitente.`,
    );
    while (Date.now() < deadline) {
      await delay(2_000, undefined, { signal: interruption.signal });
      const reply = await request("claim");
      if (reply.status === 202) continue;
      if (reply.status === 404 && Date.now() >= deadline) break;
      requireValue(reply.ok, "DP03_CONSENT_WINDOW_LOST");
      pending = false;
      const result = (await reply.json()) as {
        code?: string;
        denied?: boolean;
      };
      requireValue(
        result.code,
        result.denied ? "DP03_CONSENT_DENIED" : "DP03_CODE_MISSING",
      );
      const { tokens } = await oauth.getToken({
        code: result.code,
        codeVerifier,
      });
      requireValue(
        tokens.refresh_token && tokens.scope === GMAIL_SEND_SCOPE,
        "DP03_OFFLINE_OR_SCOPE_INVALID",
      );
      await writeFile(
        output,
        JSON.stringify({
          clientId,
          clientSecret,
          refreshToken: tokens.refresh_token,
          sender,
          scope: GMAIL_SEND_SCOPE,
        }),
        { flag: "wx", mode: 0o600 },
      );
      console.info(
        "DP-03 · autorización guardada localmente. Podés cerrar la ventana.",
      );
      return;
    }
    throw new Error("DP03_CONSENT_TIMED_OUT");
  } catch (error) {
    if (interruption.signal.aborted) {
      throw new Error("DP03_CONSENT_INTERRUPTED", { cause: error });
    }
    throw error;
  } finally {
    launcher.close();
    launcher.closeAllConnections();
    if (pending) await request("cancel").catch(() => undefined);
    process.removeListener("SIGINT", stop);
  }
}

try {
  await authorize();
} catch (error) {
  console.error(
    error instanceof Error && /^DP03_[A-Z_]+$/.test(error.message)
      ? error.message
      : "DP03_AUTHORIZATION_FAILED",
  );
  process.exitCode = 1;
}
