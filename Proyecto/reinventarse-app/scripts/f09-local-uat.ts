import { randomBytes } from "node:crypto";
import { access } from "node:fs/promises";
import path from "node:path";
import { buildApp } from "../apps/api/src/app/build-app.js";
import { parseConfig } from "../apps/api/src/config.js";
import { createDatabase } from "../apps/api/src/database/connection.js";
import {
  runMigrations,
  verifyDatabaseConnection,
} from "../apps/api/src/database/migrate.js";
import {
  allowFixtureAdmin,
  fixtureEmails,
  fixtureIds,
  fixtureIdentity,
  fixtureOrigin,
  fixturePassword,
  fixtureSocia,
  preparePortalFixture,
} from "../apps/api/src/modules/f09/fixture.test-support.js";
import { AdminSessionService } from "../apps/api/src/modules/security/application/admin-session-service.js";
import { SupplierService } from "../apps/api/src/modules/f03/application/supplier-service.js";
import { EconomicService } from "../apps/api/src/modules/f04/application/economic-service.js";
import {
  PortalAccess,
  portalSessionMaxAgeSeconds,
} from "../apps/api/src/modules/f09/access.js";
import { renderPortalMail } from "../apps/api/src/modules/f09/portal-mail-template.js";

const visual = process.argv.includes("--visual");
const accessReview = process.argv.includes("--access-review");
if (process.env.NODE_ENV === "production")
  throw new Error("La autenticación de ensayo solo está disponible en local.");
const database = URL.parse(process.env.F09_UAT_DATABASE_URL ?? "");
if (
  !database ||
  database.protocol !== "postgresql:" ||
  database.hostname !== "127.0.0.1" ||
  database.username !== "reinventarse" ||
  database.search ||
  database.hash ||
  (visual
    ? database.port !== "55942" ||
      database.pathname !== "/reinventarse_f09_visual"
    : !["/reinventarse_f09_uat", "/reinventarse_f09_browser_test"].includes(
        database.pathname,
      ) &&
      !(
        accessReview &&
        /^\/reinventarse_f09_(access_demo|access_browser|followup_browser(_[1-9][0-9]?)?)$/.test(
          database.pathname,
        )
      ))
)
  throw new Error(
    "El ensayo F09 solo admite una base sintética dedicada en 127.0.0.1.",
  );
const port = visual
  ? 43239
  : Number(process.env.F09_UAT_PORT ?? new URL(fixtureOrigin).port);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error("Puerto de ensayo inválido.");
const origin = "http://127.0.0.1:" + port;
const web = path.resolve(
  process.env.F09_UAT_WEB_DIST ??
    (visual ? "../f09/.build-visual-web" : "../f09/.build-web"),
);
await access(path.join(web, "index.html"));
const config = (connection: URL) =>
  parseConfig({
    NODE_ENV: "test",
    DATABASE_URL: connection.href,
    DATABASE_SSL_MODE: "disable",
    LOG_LEVEL: "silent",
  });
const owner = createDatabase(config(database));
const scopedUrl = new URL(database);
scopedUrl.username = "f02_app";
scopedUrl.password = fixturePassword;
const scoped = createDatabase(config(scopedUrl));
const visualScenarios = [
  {
    key: "invite",
    id: "9c000000-0000-4000-8000-000000000003",
    name: "Ensayo · Invitación",
    email: "invitacion@synthetic.invalid",
  },
  {
    key: "recover",
    id: "9d000000-0000-4000-8000-000000000004",
    name: "Ensayo · Recuperación",
    email: "recuperacion@synthetic.invalid",
  },
  {
    key: "revoked",
    id: "9e000000-0000-4000-8000-000000000005",
    name: "Ensayo · Acceso revocado",
    email: "revocada@synthetic.invalid",
  },
] as const;
const recoveryEmail = "nuevo-acceso@synthetic.invalid";
const accessReviewFixtures = {
  noContact: {
    id: "9f0a0000-0000-4000-8000-000000000001",
    name: "Ensayo · Sin correo de contacto",
    email: null,
  },
  linked: {
    id: "9f0a0000-0000-4000-8000-000000000002",
    name: "Ensayo · Acceso vinculado",
    email: "acceso-vigente@synthetic.invalid",
  },
} as const;
const followUpFixtures = [
  {
    id: "9f0b0000-0000-4000-8000-000000000001",
    name: "Ensayo · Alta nueva",
    email: null,
    address: "alta-ronda2@synthetic.invalid",
  },
  {
    id: "9f0b0000-0000-4000-8000-000000000002",
    name: "Ensayo · Reenvíos",
    email: "reenvios-ronda2@synthetic.invalid",
    address: "reenvios-ronda2@synthetic.invalid",
  },
  {
    id: "9f0b0000-0000-4000-8000-000000000003",
    name: "Ensayo · Recuperación",
    email: "recuperacion-anterior@synthetic.invalid",
    address: "recuperacion-nueva@synthetic.invalid",
  },
  {
    id: "9f0b0000-0000-4000-8000-000000000004",
    name: "Ensayo · Revocación",
    email: "revocacion-ronda2@synthetic.invalid",
    address: "revocacion-ronda2@synthetic.invalid",
  },
  {
    id: "9f0b0000-0000-4000-8000-000000000005",
    name: "Ensayo · Inicio y cierre",
    email: "sesion-ronda2@synthetic.invalid",
    address: "sesion-ronda2@synthetic.invalid",
  },
] as const;
const closureFixtures = [
  {
    id: "9f0c0000-0000-4000-8000-000000000001",
    name: "Cierre · Habilitación",
    email: null,
    address: "alta-cierre@synthetic.invalid",
  },
  {
    id: "9f0c0000-0000-4000-8000-000000000002",
    name: "Cierre · Recuperación",
    email: "recuperacion-cierre-anterior@synthetic.invalid",
    address: "recuperacion-cierre-nueva@synthetic.invalid",
  },
  {
    id: "9f0c0000-0000-4000-8000-000000000003",
    name: "Cierre · Acceso revocado",
    email: "revocada-cierre@synthetic.invalid",
    address: "revocada-cierre@synthetic.invalid",
  },
  {
    id: "9f0c0000-0000-4000-8000-000000000004",
    name: "Cierre · Ingreso habitual",
    email: "ingreso-cierre@synthetic.invalid",
    address: "ingreso-cierre@synthetic.invalid",
  },
] as const;
const unlinkedClosureEmail = "sin-vinculo-cierre@synthetic.invalid";
const extraReviewEmails = [
  "alta-alternativa-ronda2@synthetic.invalid",
  "recuperacion-reserva@synthetic.invalid",
];
const accessReviewEmails = [
  "primer-contacto@synthetic.invalid",
  "acceso-alternativo@synthetic.invalid",
  accessReviewFixtures.linked.email,
  recoveryEmail,
  ...[...followUpFixtures, ...closureFixtures].flatMap(({ email, address }) =>
    email ? [email, address] : [address],
  ),
  ...extraReviewEmails,
  unlinkedClosureEmail,
];
const synthetic = fixtureIdentity(
  origin,
  undefined,
  visual
    ? [...visualScenarios.map(({ email }) => email), recoveryEmail]
    : accessReview
      ? accessReviewEmails
      : [],
);
const csrfSecret = randomBytes(40).toString("base64url");
const db = scoped.database;
const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const headings: Record<string, string> = {
  invite: "Invitación al portal",
  recover: "Recuperación de acceso",
  "sign-in": "Verificación por correo",
};
const supplierPage = (id: string) => "/gestion/proveedoras?ficha=" + id;

try {
  await runMigrations(owner);
  await owner.pool.query(
    "GRANT SELECT, INSERT, UPDATE ON admin_sessions, staff_accounts TO f02_app; GRANT SELECT, UPDATE ON system_write_coordinator TO f02_app",
  );
  await preparePortalFixture(
    owner.database,
    new AdminSessionService(owner.database, synthetic.identity, csrfSecret),
    new Date(),
  );
  await verifyDatabaseConnection(scoped.pool);
  const access = new PortalAccess(
    db,
    synthetic.identity,
    origin,
    csrfSecret,
    synthetic.mail,
  );
  async function acceptFixtureInvitation(
    email: string,
    initialLink: string,
    previousToken?: string,
  ) {
    const invitation = new URLSearchParams(
      new URL(initialLink).hash.slice(1),
    ).get("invite");
    if (!invitation) throw new Error("Falta la invitación sintética.");
    await access.requestInvitationEmail(invitation);
    const index = synthetic.messages.findIndex(
      (message) => message.email === email && message.purpose === "sign-in",
    );
    if (index < 0)
      throw new Error("Falta el enlace de verificación sintético.");
    const [message] = synthetic.messages.splice(index, 1);
    const hash = new URLSearchParams(new URL(message!.link).hash.slice(1));
    const code = hash.get("email");
    const verification = hash.get("verification");
    const token = code && synthetic.issue(email, code);
    if (!token || !verification)
      throw new Error("Verificación sintética incompleta.");
    return access.exchange(token, invitation, previousToken, verification);
  }
  if (accessReview) {
    for (const { id, name, email } of [
      ...Object.values(accessReviewFixtures),
      ...followUpFixtures,
      ...closureFixtures,
    ]) {
      await owner.database
        .insertInto("suppliers")
        .values({
          id,
          name,
          email,
          name_normalized: name.toLowerCase(),
          donation_consent: "unknown",
        })
        .onConflict((entry) => entry.column("id").doNothing())
        .execute();
    }
    const recoverySupplierId = followUpFixtures[2].id;
    const seededOpening = await owner.database
      .selectFrom("credit_origins")
      .select("id")
      .where("supplier_id", "=", recoverySupplierId)
      .where("opening_entry_id", "is not", null)
      .executeTakeFirst();
    if (!seededOpening) {
      const now = new Date();
      const {
        session: { actor },
      } = await new AdminSessionService(
        owner.database,
        synthetic.identity,
        csrfSecret,
      ).create(
        {
          uid: fixtureSocia.id,
          email: fixtureSocia.email,
          displayName: null,
          authTime: now,
        },
        now,
      );
      await new EconomicService(
        owner.database,
        () => now,
      ).recordOpeningBalances(actor, "f09-access-followup-opening", {
        sourceKey: "F09-SEGUNDA-RONDA-SINTETICA",
        entries: [
          {
            supplierId: recoverySupplierId,
            amount: "875.00",
            sourceReference: "F09-RECUPERACION-SINTETICA",
          },
        ],
      });
    }
    for (const { id, email } of [
      accessReviewFixtures.linked,
      followUpFixtures[2],
      followUpFixtures[3],
      followUpFixtures[4],
      closureFixtures[1],
      closureFixtures[2],
      closureFixtures[3],
    ]) {
      const state = await access.status(id);
      if (state.access !== "unlinked" || state.pending) continue;
      const staff = await allowFixtureAdmin(db, "staff", synthetic, csrfSecret);
      await access.invite(staff.session.actor, id, {
        email,
        purpose: "invite",
      });
      const seedMessage = synthetic.messages.shift()!;
      await acceptFixtureInvitation(email, seedMessage.link);
      if (id === closureFixtures[2].id)
        await access.disable(staff.session.actor, id);
    }
  }
  if (visual) {
    const staff = await allowFixtureAdmin(db, "staff", synthetic, csrfSecret);
    const historyName = "Ensayo · Historial de ficha";
    const historyFixture = await owner.database
      .selectFrom("suppliers")
      .select("id")
      .where("name_normalized", "=", historyName.toLowerCase())
      .executeTakeFirst();
    if (!historyFixture) {
      const suppliers = new SupplierService(owner.database);
      await suppliers.create(
        {
          name: historyName,
          email: "historial@synthetic.invalid",
          donationConsent: "unknown",
        },
        staff.session.actor.id,
        "9f000000-0000-4000-8000-000000000006",
      );
    }
    for (const scenario of visualScenarios) {
      await owner.database
        .insertInto("suppliers")
        .values({
          id: scenario.id,
          name: scenario.name,
          name_normalized: scenario.name.toLowerCase(),
          email: scenario.email,
          donation_consent: "unknown",
        })
        .onConflict((entry) => entry.column("id").doNothing())
        .execute();
      const status = await access.status(scenario.id);
      if (status.access !== "unlinked" || scenario.key === "invite") continue;
      await access.invite(staff.session.actor, scenario.id, {
        email: scenario.email,
        purpose: "invite",
      });
      await acceptFixtureInvitation(
        scenario.email,
        synthetic.messages[0]!.link,
      );
      if (scenario.key === "revoked")
        await access.disable(staff.session.actor, scenario.id);
    }
  }
  const app = await buildApp({
    config: config(scopedUrl),
    checkDatabase: () => verifyDatabaseConnection(scoped.pool),
    security: {
      database: db,
      identity: synthetic.identity,
      appOrigin: origin,
      csrfSecret,
      production: false,
      firebaseWebApiKey: "",
      firebaseWebAppId: "",
    },
    f03: { database: db, appOrigin: origin, mediaStore: null },
    economics: { database: db, appOrigin: origin },
    sales: { database: db, appOrigin: origin },
    cashOperations: { database: db, appOrigin: origin },
    portal: {
      database: db,
      identity: synthetic.identity,
      appOrigin: origin,
      csrfSecret,
      mail: synthetic.mail,
      authMode: "local-test",
    },
    webDistDir: web,
  });
  app.addHook("onClose", () => scoped.close());
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_req, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(String(body))));
    },
  );
  app.get("/__f09", { config: { isPublic: true } }, async (_request, reply) => {
    const messages = synthetic.messages
      .map(
        ({ email, link, purpose }) =>
          "<li><strong>" +
          escape(email) +
          '</strong> · <a href="' +
          escape(link) +
          '">' +
          escape(headings[purpose]!) +
          "</a></li>",
      )
      .join("");
    return reply
      .header("referrer-policy", "same-origin")
      .type("text/html; charset=utf-8")
      .send(
        '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
          '<title>Ensayo local F09</title><main style="max-width:48rem;margin:2rem auto;padding:0 1rem;font:1.1rem system-ui">' +
          (visual
            ? '<h1>Revisión visual de F09</h1><p>Datos sintéticos · Buzón local</p><form method="post" action="/__f09/profile"><button name="profile" value="a">Entrar como proveedora A</button> <button name="profile" value="b">Entrar como proveedora B</button> <button name="profile" value="guest">Ver ingreso sin sesión</button></form><p><a href="/portal#invite=' +
              "x".repeat(43) +
              '">Probar una invitación no válida</a></p><h2>Plantillas HTML</h2><ul><li><a href="/__f09/mail/invite">Invitación</a></li><li><a href="/__f09/mail/sign-in">Enlace de acceso</a></li><li><a href="/__f09/mail/recover">Recuperación</a></li></ul>'
            : "<h1>Ensayo local del portal</h1><p>Usá únicamente las identidades sintéticas indicadas.</p>") +
          (visual
            ? '<h2>Escenarios de acceso</h2><form method="post" action="/__f09/scenario"><button name="scenario" value="invite">Invitación de ensayo</button> <button name="scenario" value="recover">Recuperación de ensayo</button> <button name="scenario" value="revoked">Probar acceso revocado</button></form><p>Para cada enlace, usá el correo sintético indicado en el buzón. Para el acceso revocado, usá revocada@synthetic.invalid.</p><h2>Gestión</h2>'
            : "") +
          '<form method="post" action="/__f09/staff"><button name="profile" value="staff">Entrar como Asistencia</button> ' +
          '<button name="profile" value="limited">Entrar como Consulta</button>' +
          (visual
            ? '<button name="profile" value="socia">Entrar como Socia</button>'
            : "") +
          "</form>" +
          (accessReview
            ? "<h2>Fichas de prueba</h2><p>Entrá como Asistencia y abrí una de estas fichas en la misma ventana.</p><ul>" +
              '<li><a href="' +
              supplierPage(accessReviewFixtures.noContact.id) +
              '">Sin correo de contacto</a> · primer-contacto@synthetic.invalid</li>' +
              '<li><a href="' +
              supplierPage(fixtureIds.a) +
              '">Con correo de contacto A</a> · ' +
              fixtureEmails.a +
              "</li>" +
              '<li><a href="' +
              supplierPage(fixtureIds.b) +
              '">Con correo de contacto B</a> · como alternativo, acceso-alternativo@synthetic.invalid</li>' +
              '<li><a href="' +
              supplierPage(accessReviewFixtures.linked.id) +
              '">Acceso vinculado</a> · ' +
              accessReviewFixtures.linked.email +
              "</li></ul><h3>Segunda ronda</h3><ul>" +
              followUpFixtures
                .map(
                  ({ id, name, email, address }) =>
                    `<li><a href="${supplierPage(id)}">${escape(name)}</a> · ${escape(email && email !== address ? email + " → " + address : address)}</li>`,
                )
                .join("") +
              "</ul><p>Correos de reserva: " +
              extraReviewEmails.map(escape).join(", ") +
              ".</p><h3>Cierre de autenticación</h3><ul>" +
              closureFixtures
                .map(
                  ({ id, name, email, address }) =>
                    `<li><a href="${supplierPage(id)}">${escape(name)}</a> · ${escape(email && email !== address ? email + " → " + address : address)}</li>`,
                )
                .join("") +
              "</ul><p>Identidad sin vínculo: " +
              escape(unlinkedClosureEmail) +
              ".</p>"
            : "") +
          '<p><a href="/portal">Abrir portal</a></p><h2 id="correo">Correos de prueba</h2>' +
          '<form action="/__f09#correo"><button type="submit">Actualizar buzón</button></form>' +
          (messages
            ? "<ol>" + messages + "</ol>"
            : "<p>Todavía no hay correos.</p>") +
          "</main></html>",
      );
  });
  app.post<{ Body: { profile?: string } }>(
    "/__f09/staff",
    { config: { isPublic: true } },
    async (request, reply) => {
      const profile = request.body?.profile;
      if (
        request.headers.origin !== origin ||
        (profile !== "staff" &&
          profile !== "limited" &&
          !(visual && profile === "socia"))
      )
        return reply.code(403).send();
      const now = new Date();
      const session =
        profile === "socia"
          ? await new AdminSessionService(
              db,
              synthetic.identity,
              csrfSecret,
            ).create(
              {
                uid: fixtureSocia.id,
                email: fixtureSocia.email,
                authTime: now,
                displayName: null,
              },
              now,
            )
          : await allowFixtureAdmin(db, profile, synthetic, csrfSecret);
      return reply
        .setCookie("rv_session", session.token, {
          httpOnly: true,
          path: "/",
          sameSite: "lax",
          maxAge: 8 * 60 * 60,
        })
        .redirect("/gestion/proveedoras", 303);
    },
  );
  if (visual) {
    app.get<{ Params: { purpose: string }; Querystring: { format?: string } }>(
      "/__f09/mail/:purpose",
      { config: { isPublic: true } },
      async ({ params, query }, reply) => {
        const purpose = params.purpose;
        if (
          purpose !== "invite" &&
          purpose !== "sign-in" &&
          purpose !== "recover"
        )
          return reply.code(404).send();
        const message = synthetic.messages.find(
          (item) => item.purpose === purpose,
        );
        const fallback =
          purpose === "sign-in"
            ? "/portal#email=ejemplo-sin-validez"
            : "/portal#invite=" + "x".repeat(43);
        const content = renderPortalMail(
          purpose,
          message?.link ?? new URL(fallback, origin).href,
        );
        return query.format === "text"
          ? reply.type("text/plain; charset=utf-8").send(content.text)
          : reply.type("text/html; charset=utf-8").send(content.html);
      },
    );
    app.post<{ Body: { scenario?: string } }>(
      "/__f09/scenario",
      { config: { isPublic: true } },
      async (request, reply) => {
        if (request.headers.origin !== origin) return reply.code(403).send();
        const scenario = visualScenarios.find(
          ({ key }) => key === request.body?.scenario,
        );
        if (!scenario) return reply.code(400).send();
        const prior = request.cookies.rv_supplier;
        if (prior) await access.logout(prior);
        reply.clearCookie("rv_supplier", { path: "/" });
        const status = await access.status(scenario.id);
        if (status.access === "disabled") return reply.redirect("/portal", 303);
        if (scenario.key === "recover" && status.access !== "linked")
          return reply
            .code(409)
            .type("text/plain")
            .send("La ficha de recuperación debe tener un acceso vinculado.");
        const staff = await allowFixtureAdmin(
          db,
          "staff",
          synthetic,
          csrfSecret,
        );
        await access.invite(
          staff.session.actor,
          scenario.id,
          status.access === "linked"
            ? {
                email:
                  status.linkedEmail === recoveryEmail
                    ? scenario.email
                    : recoveryEmail,
                purpose: "recover",
                identityChecked: true,
              }
            : { email: scenario.email, purpose: "invite" },
        );
        return reply.redirect(synthetic.messages[0]!.link, 303);
      },
    );
    app.post<{ Body: { profile?: string } }>(
      "/__f09/profile",
      { config: { isPublic: true } },
      async (request, reply) => {
        const profile = request.body?.profile;
        if (request.headers.origin !== origin) return reply.code(403).send();
        if (profile === "guest") {
          const prior = request.cookies.rv_supplier;
          if (prior) await access.logout(prior);
          return reply
            .clearCookie("rv_supplier", { path: "/" })
            .redirect("/portal", 303);
        }
        if (profile !== "a" && profile !== "b") return reply.code(400).send();
        const email = fixtureEmails[profile];
        const linked = await access.status(fixtureIds[profile]);
        if (linked.access === "disabled")
          return reply
            .code(409)
            .type("text/plain")
            .send(
              "Este perfil de revisión tiene el acceso revocado. Volvé al selector para usar otro perfil.",
            );
        let invitationLink: string | undefined;
        if (linked.access === "unlinked") {
          const staff = await allowFixtureAdmin(
            db,
            "staff",
            synthetic,
            csrfSecret,
          );
          await access.invite(staff.session.actor, fixtureIds[profile], {
            email,
            purpose: "invite",
          });
          invitationLink = synthetic.messages[0]?.link;
        }
        const session = invitationLink
          ? await acceptFixtureInvitation(
              email,
              invitationLink,
              request.cookies.rv_supplier,
            )
          : await access.exchange(
              synthetic.issue(email)!,
              undefined,
              request.cookies.rv_supplier,
            );
        return reply
          .setCookie("rv_supplier", session.token, {
            httpOnly: true,
            path: "/",
            sameSite: "lax",
            maxAge: portalSessionMaxAgeSeconds,
          })
          .redirect("/portal", 303);
      },
    );
  }
  app.get(
    "/__f09/google-accounts",
    { config: { isPublic: true } },
    async () => ({
      accounts: synthetic.googleAccounts,
    }),
  );
  app.post<{ Body: { email?: string; code?: string } }>(
    "/__f09/identity",
    {
      config: {
        isPublic: true,
        rateLimit: { max: 20, timeWindow: "1 minute" },
      },
    },
    async (request, reply) => {
      if (
        request.headers.origin !== origin ||
        request.headers["x-portal-request"] !== "1" ||
        typeof request.body?.email !== "string" ||
        (request.body.code !== undefined &&
          typeof request.body.code !== "string")
      )
        return reply.code(403).send({
          error: {
            code: "TEST_ORIGIN_INVALID",
            message: "Solicitud local inválida.",
          },
          requestId: request.id,
        });
      const idToken = synthetic.issue(request.body.email, request.body.code);
      if (!idToken)
        return reply.code(403).send({
          error: {
            code: "TEST_IDENTITY_INVALID",
            message: "El perfil sintético o el enlace de correo no es válido.",
          },
          requestId: request.id,
        });
      return { idToken };
    },
  );
  await app.listen({ host: "127.0.0.1", port });
  console.log("F09 listo en " + origin + "/__f09");
  console.log(
    "Perfiles sintéticos " +
      [fixtureEmails.a, fixtureEmails.b, fixtureEmails.replacement].join(", "),
  );
  process.once("SIGINT", () => void app.close());
  process.once("SIGTERM", () => void app.close());
} catch (error) {
  await scoped.close();
  throw error;
} finally {
  await owner.close();
}
