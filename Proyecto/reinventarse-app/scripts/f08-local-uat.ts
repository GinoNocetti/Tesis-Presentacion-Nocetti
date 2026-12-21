import { randomBytes } from "node:crypto";
import path from "node:path";
import { access } from "node:fs/promises";
import type { StaffCapability } from "@reinventarse/contracts";
import { buildApp } from "../apps/api/src/app/build-app.js";
import { parseConfig } from "../apps/api/src/config.js";
import { createDatabase } from "../apps/api/src/database/connection.js";
import { AdminSessionService } from "../apps/api/src/modules/security/application/admin-session-service.js";
import type { FirebaseIdentityProvider } from "../apps/api/src/modules/security/application/identity-provider.js";

const port = Number(process.env.F08_UAT_PORT ?? 43208);
const origin = `http://127.0.0.1:${port}`;
const profiles = {
  socia: {
    id: "1dd717dd-b980-4976-bb74-6624e266d351",
    label: "Socia de ensayo",
    role: "socia",
    capabilities: [],
  },
  empleada: {
    id: "53f8f550-fdc8-4d1c-83d7-46c13f572d4e",
    label: "Empleada habilitada",
    role: "empleada",
    capabilities: ["cash.read", "inventory.manage", "sales.manage"],
  },
  limitada: {
    id: "5716ca89-c701-4504-8b7b-48954b804a24",
    label: "Empleada sin permiso de reportes",
    role: "empleada",
    capabilities: [],
  },
} as const;

type ProfileName = keyof typeof profiles;
const email = (key: string) => `f08-${key}@synthetic.invalid`;
const uid = (key: string) => `f08-uat-${key}`;
const identity: FirebaseIdentityProvider = {
  verifyGoogleIdToken: async () => {
    throw new Error("Este ensayo usa identidades sintéticas locales.");
  },
  getUserByUid: async (value) => {
    const key = (Object.keys(profiles) as ProfileName[]).find(
      (key) => uid(key) === value,
    );
    return key
      ? {
          uid: value,
          email: email(key),
          displayName: profiles[key].label,
          emailVerified: true,
          disabled: false,
          isGoogleAccount: true,
          tokensValidAfterTime: null,
        }
      : null;
  },
  findGoogleUserByVerifiedEmail: async () => null,
};

async function main() {
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error("F08_UAT_PORT debe ser un puerto local válido.");
  const url = URL.parse(process.env.F08_UAT_DATABASE_URL ?? "");
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hostname !== "127.0.0.1" ||
    (url.pathname !== "/reinventarse_f08_test" &&
      url.pathname !== "/reinventarse_f08_visual") ||
    url.username !== "reinventarse" ||
    url.search ||
    url.hash
  )
    throw new Error("El ensayo requiere la base de Reportes F08 en loopback.");
  const web = path.resolve(process.env.F08_UAT_WEB_DIST ?? "../f08/.build-web");
  await access(path.join(web, "index.html"));
  const connection = (value: URL) =>
    createDatabase(
      parseConfig({
        NODE_ENV: "test",
        DATABASE_URL: value.href,
        DATABASE_SSL_MODE: "disable",
      }),
    );
  const owner = connection(url);
  const scopedUrl = new URL(url);
  scopedUrl.username = "f02_app";
  scopedUrl.password = "f08-restricted-test";
  const scoped = connection(scopedUrl);
  const db = scoped.database;
  const csrfSecret = randomBytes(40).toString("base64url");
  try {
    const data = await owner.database
      .selectFrom("economic_sales")
      .select("id")
      .limit(1)
      .executeTakeFirst();
    if (!data)
      throw new Error(
        "Primero prepará los datos sintéticos mediante las integraciones de Reportes.",
      );
    for (const [key, profile] of Object.entries(profiles)) {
      await owner.database
        .insertInto("staff_accounts")
        .values({
          id: profile.id,
          firebase_uid: uid(key),
          email: email(key),
          email_normalized: email(key),
          display_name: profile.label,
          role: profile.role,
          capabilities: [...profile.capabilities] as StaffCapability[],
          is_enabled: true,
        })
        .onConflict((conflict) => conflict.column("id").doNothing())
        .execute();
    }
    const sessions = new AdminSessionService(
      owner.database,
      identity,
      csrfSecret,
    );
    const app = await buildApp({
      config: { logLevel: "warn" },
      loggerEnabled: false,
      checkDatabase: async () => {
        await scoped.pool.query("SELECT 1");
      },
      security: {
        database: db,
        identity,
        appOrigin: origin,
        csrfSecret,
        production: false,
        firebaseWebApiKey: "synthetic",
        firebaseWebAppId: "synthetic",
      },
      f03: { database: db, appOrigin: origin, mediaStore: null },
      sales: { database: db, appOrigin: origin },
      cashOperations: { database: db, appOrigin: origin },
      webDistDir: web,
    });
    app.get("/__f08", { config: { isPublic: true } }, (_request, reply) =>
      reply.type("text/html; charset=utf-8").send(
        `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Validación F08</title></head>
      <body><main><h1>Validación local F08</h1><p>Elegí un perfil de ensayo.</p>
      ${Object.entries(profiles)
        .map(
          ([key, profile]) =>
            `<form method="post" enctype="text/plain" action="/__f08/${key}"><button>${profile.label}</button></form>`,
        )
        .join("")}
      </main></body></html>`,
      ),
    );
    app.post<{ Params: { profile: string } }>(
      "/__f08/:profile",
      { config: { isPublic: true } },
      async (request, reply) => {
        const key = request.params.profile as ProfileName;
        const local =
          request.headers.origin === origin ||
          request.headers["sec-fetch-site"] === "same-origin";
        if (!local || !Object.hasOwn(profiles, key))
          return reply.code(403).send();
        const now = new Date();
        const session = await sessions.create(
          {
            uid: uid(key),
            email: email(key),
            displayName: profiles[key].label,
            authTime: now,
          },
          now,
        );
        return reply
          .header(
            "Set-Cookie",
            `rv_session=${session.token}; Path=/; HttpOnly; SameSite=Lax`,
          )
          .code(303)
          .header("Location", "/gestion/reportes")
          .send();
      },
    );
    app.addHook("onClose", async () => {
      await Promise.all([owner.close(), scoped.close()]);
    });
    await app.listen({ host: "127.0.0.1", port });
    process.once("SIGINT", () => void app.close());
    process.once("SIGTERM", () => void app.close());
    console.log(origin + "/__f08");
  } catch {
    await Promise.all([owner.close(), scoped.close()]);
    throw new Error("No se pudo iniciar la validación local F08.");
  }
}

await main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
