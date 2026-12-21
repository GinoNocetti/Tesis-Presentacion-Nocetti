import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type {
  AccountBalance,
  AccountMovements,
  AccountStatement,
  PortalApplications,
  PortalBalance,
  PortalCredit,
  PortalMovements,
  PortalOperation,
  PortalPurchaseReceipt,
  PortalRevisions,
  PortalSession,
  PortalStatement,
} from "@reinventarse/contracts";
import { buildApp } from "../../app/build-app.js";
import { parseConfig } from "../../config.js";
import { createDatabase } from "../../database/connection.js";
import { requireLocalIntegrationDatabaseUrl } from "../../database/integration-url.js";
import { runMigrations } from "../../database/migrate.js";
import { AdminSessionService } from "../security/application/admin-session-service.js";
import { CashOperations } from "../f06/application/operations.js";
import { CorrectionsService } from "../f07/application/corrections.js";
import { PortalQueries } from "./queries.js";
import {
  allowFixtureAdmin,
  fixtureEmails,
  fixtureIds,
  fixtureIdentity,
  fixtureOrigin,
  fixturePassword,
  fixtureSocia,
  preparePortalFixture,
} from "./fixture.test-support.js";

const input = process.env.TEST_DATABASE_URL;
const dedicated = input
  ? URL.parse(input)?.pathname === "/reinventarse_f09_test"
  : false;
const config = (databaseUrl: string) =>
  parseConfig({
    NODE_ENV: "test",
    DATABASE_URL: databaseUrl,
    DATABASE_SSL_MODE: "disable",
    LOG_LEVEL: "silent",
  });
const base = "/api/v1/portal";
const manage = (id: string) => "/api/v1/suppliers/" + id + "/portal-access";
const secret = "f09-synthetic-secret-used-only-by-integration";
const freshEmail = "acceso-nuevo@synthetic.invalid";
const separateEmail = "acceso-distinto@synthetic.invalid";
const contactEmail = "contacto@synthetic.invalid";
const uncertainEmail = "envio-incierto@synthetic.invalid";
const resendEmail = "reenvio-controlado@synthetic.invalid";
const lifetimeEmail = "duracion-portal@synthetic.invalid";
const sessionOriginalEmail = "sesion-original@synthetic.invalid";
const sessionRecoveryEmail = "sesion-recuperada@synthetic.invalid";
const ordinaryEmail = "ingreso-vigente@synthetic.invalid";
const revokedEmail = "ingreso-revocado@synthetic.invalid";

describe.skipIf(!dedicated)(
  "F09 real PostgreSQL, restricted runtime and test mail",
  () => {
    const url = requireLocalIntegrationDatabaseUrl(input);
    const restricted = new URL(url);
    restricted.username = "f02_app";
    restricted.password = fixturePassword;
    const owner = createDatabase(config(url));
    const scoped = createDatabase(config(restricted.href));
    const db = scoped.database;
    let now = new Date();
    const clock = () => now;
    const additionalEmails = [
      freshEmail,
      separateEmail,
      contactEmail,
      uncertainEmail,
      resendEmail,
      lifetimeEmail,
      sessionOriginalEmail,
      sessionRecoveryEmail,
      ordinaryEmail,
      revokedEmail,
    ];
    const synthetic = fixtureIdentity(fixtureOrigin, clock, additionalEmails);
    const exchangeEmails = [...Object.values(fixtureEmails), ...additionalEmails];
    let app: Awaited<ReturnType<typeof buildApp>>;
    let staff: Awaited<ReturnType<typeof allowFixtureAdmin>>;
    let limited: typeof staff;
    const portalHeaders = { origin: fixtureOrigin, "x-portal-request": "1" };
    const staffHeaders = (session = staff) => ({
      origin: fixtureOrigin,
      cookie: "rv_session=" + session.token,
      "x-csrf-token": session.session.csrfToken,
    });

    const adminRead = async <T>(path: string) => {
      const result = await app.inject({
        url: "/api/v1" + path,
        headers: staffHeaders(),
      });
      expect(result.statusCode, result.body).toBe(200);
      return result.json<T>();
    };
    const issue = (id: string, payload: object, who = staff) =>
      app.inject({
        method: "POST",
        url: manage(id) + "/invitations",
        remoteAddress:
          "127.0." +
          parseInt(id.slice(-4, -2), 16) +
          "." +
          parseInt(id.slice(-2), 16),
        headers: staffHeaders(who),
        payload,
      });
    const managePending = (
      id: string,
      action: "resend" | "cancel",
      revision: string,
      who = staff,
    ) =>
      app.inject({
        method: "POST",
        url: manage(id) + "/invitations/" + action,
        headers: staffHeaders(who),
        payload: { revision },
      });
    const exchangeToken = (
      email: string,
      idToken: string,
      invitation?: string,
      verification?: string,
    ) =>
      app.inject({
        method: "POST",
        url: base + "/session",
        remoteAddress:
          "127.0.0." +
          (2 + exchangeEmails.indexOf(email)),
        headers: portalHeaders,
        payload: {
          idToken,
          invitation,
          verification,
        },
      });
    const exchange = (
      email: string,
      invitation?: string,
      code?: string,
      verification?: string,
    ) =>
      exchangeToken(
        email,
        synthetic.issue(email, code) ?? "invalid",
        invitation,
        verification,
      );
    function session(response: Awaited<ReturnType<typeof exchange>>) {
      expect(response.statusCode, response.body).toBe(200);
      const cookie = response.cookies.find(
        (entry) => entry.name === "rv_supplier",
      );
      expect(cookie?.httpOnly).toBe(true);
      expect(cookie?.sameSite).toBe("Lax");
      const { session } = response.json<PortalSession>();
      expect(session).not.toBeNull();
      return {
        ...portalHeaders,
        cookie: "rv_supplier=" + cookie!.value,
        "x-csrf-token": session!.csrfToken,
      };
    }
    function message(email: string) {
      const value = synthetic.messages.find((item) => item.email === email);
      expect(value).toBeDefined();
      return new URLSearchParams(new URL(value!.link).hash.slice(1));
    }
    const requestEmail = (
      email: string | undefined,
      invitation?: string,
      remoteAddress = "127.0.0.1",
    ) =>
      app.inject({
        method: "POST",
        url: base + "/email",
        remoteAddress,
        headers: portalHeaders,
        payload: { email, invitation },
      });
    const linkStatus = async (invitation: string, verification?: string) => {
      const response = await app.inject({
        method: "POST",
        url: base + "/invitation-status",
        headers: portalHeaders,
        payload: { invitation, verification },
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json();
    };
    async function verificationFor(email: string, invitation: string) {
      expect(
        (await requestEmail(undefined, invitation, "127.0.0.11")).statusCode,
      ).toBe(202);
      await vi.waitFor(() =>
        expect(message(email).has("verification")).toBe(true),
      );
      return message(email);
    }
    const read = async <T>(path: string, headers: Record<string, string>) => {
      const result = await app.inject({ url: base + path, headers });
      expect(result.statusCode, result.body).toBe(200);
      expect(result.headers["cache-control"]).toBe("no-store");
      return result.json<T>();
    };

    beforeAll(async () => {
      await runMigrations(owner);
      await owner.pool.query(
        "GRANT SELECT, INSERT, UPDATE ON admin_sessions, staff_accounts TO f02_app; GRANT SELECT, UPDATE ON system_write_coordinator TO f02_app",
      );
      // The integration database is dedicated. Preserve economic fixtures across reruns.
      await owner.database.deleteFrom("supplier_portal_sessions").execute();
      await owner.database.deleteFrom("supplier_portal_invitations").execute();
      await owner.database.deleteFrom("supplier_portal_links").execute();
      await preparePortalFixture(
        owner.database,
        new AdminSessionService(owner.database, synthetic.identity, secret),
        new Date(now),
      );
      staff = await allowFixtureAdmin(db, "staff", synthetic, secret, now);
      limited = await allowFixtureAdmin(db, "limited", synthetic, secret, now);
      app = await buildApp({
        config: config(restricted.href),
        checkDatabase: async () => {},
        loggerEnabled: false,
        security: {
          database: db,
          identity: synthetic.identity,
          appOrigin: fixtureOrigin,
          csrfSecret: secret,
          production: false,
          firebaseWebApiKey: "",
          firebaseWebAppId: "",
        },
        sales: { database: db, appOrigin: fixtureOrigin },
        portal: {
          database: db,
          identity: synthetic.identity,
          appOrigin: fixtureOrigin,
          csrfSecret: secret,
          mail: {
            ...synthetic.mail,
            async deliver(message) {
              if (message.email === uncertainEmail)
                throw new Error("Synthetic delivery failure");
              await synthetic.mail.deliver(message);
            },
          },
          authMode: "local-test",
          clock,
        },
      });
    });
    afterAll(async () => {
      await app?.close();
      await scoped.close();
      await owner.close();
    });

    async function createAccessFixture(email: string | null) {
      const id = randomUUID();
      return owner.database
        .insertInto("suppliers")
        .values({
          id,
          name: "Ensayo de acceso al portal",
          name_normalized: "ensayo de acceso al portal",
          email,
          donation_consent: "unknown",
        })
        .returning(["id", "version"])
        .executeTakeFirstOrThrow();
    }

    async function createLinkedAccessFixture(email: string) {
      const fixture = await createAccessFixture(email);
      await owner.database
        .insertInto("supplier_portal_links")
        .values({
          supplier_id: fixture.id,
          firebase_uid: synthetic.uid(email),
          email_normalized: email,
          linked_at: now,
        })
        .execute();
      return fixture.id;
    }

    it("validates single-use invitations, both identity methods, own accounts, recovery and revocation", async () => {
      expect((await app.inject({ url: base + "/balance" })).statusCode).toBe(
        401,
      );
      expect(
        (await app.inject({ url: base + "/balance", headers: staffHeaders() }))
          .statusCode,
      ).toBe(401);
      const unknownIdentity = await exchange(fixtureEmails.unlinked);
      expect(unknownIdentity.statusCode).toBe(403);
      expect(unknownIdentity.json().error.code).toBe("PORTAL_ACCESS_DENIED");
      expect((await exchange(fixtureEmails.a)).statusCode).toBe(403);
      const invitationA = { email: fixtureEmails.a, purpose: "invite" };
      expect((await issue(fixtureIds.a, invitationA, limited)).statusCode).toBe(
        403,
      );
      expect(synthetic.messages).toHaveLength(0);
      const first = await issue(fixtureIds.a, invitationA);
      expect(first.statusCode, first.body).toBe(202);
      const expired = message(fixtureEmails.a).get("invite")!;
      await owner.database
        .updateTable("supplier_portal_invitations")
        .set({
          issued_at: new Date(+now - 20_000),
          expires_at: new Date(+now - 10_000),
        })
        .where("supplier_id", "=", fixtureIds.a)
        .execute();
      expect((await exchange(fixtureEmails.a, expired)).statusCode).toBe(403);
      expect(await linkStatus(expired)).toEqual({ state: "expired" });
      const replacement = await issue(fixtureIds.a, invitationA);
      expect(replacement.statusCode).toBe(202);
      const replaced = message(fixtureEmails.a).get("invite")!;
      expect((await issue(fixtureIds.a, invitationA)).statusCode).toBe(409);
      const revision = replacement.json().pendingRevision as string;
      expect(
        (await managePending(fixtureIds.a, "resend", revision)).statusCode,
      ).toBe(429);
      now = new Date(+now + 60_000);
      expect(
        (await managePending(fixtureIds.a, "resend", revision)).statusCode,
      ).toBe(200);
      const aToken = message(fixtureEmails.a).get("invite")!;
      expect((await exchange(fixtureEmails.a, replaced)).statusCode).toBe(403);
      expect((await exchange(fixtureEmails.b, aToken)).statusCode).toBe(403);

      const aVerification = await verificationFor(fixtureEmails.a, aToken);
      const aProof = aVerification.get("verification")!;
      expect(
        (await exchange(fixtureEmails.a, aToken, undefined, aProof)).statusCode,
      ).toBe(401);
      const aIdToken = synthetic.issue(
        fixtureEmails.a,
        aVerification.get("email")!,
      )!;
      const race = await Promise.all([
        exchangeToken(fixtureEmails.a, aIdToken, aToken, aProof),
        exchangeToken(fixtureEmails.a, aIdToken, aToken, aProof),
      ]);
      expect(race.map((result) => result.statusCode).sort()).toEqual([
        200, 403,
      ]);
      const a = session(race.find((result) => result.statusCode === 200)!);
      expect(await linkStatus(aToken)).toEqual({ state: "used" });
      expect((await exchange(fixtureEmails.a, aToken)).statusCode).toBe(403);
      expect(
        (
          await issue(fixtureIds.b, {
            email: fixtureEmails.b,
            purpose: "invite",
          })
        ).statusCode,
      ).toBe(202);
      const bToken = message(fixtureEmails.b).get("invite")!;
      expect((await requestEmail(fixtureEmails.b, bToken)).statusCode).toBe(
        202,
      );
      await vi.waitFor(() =>
        expect(synthetic.messages[0]?.purpose).toBe("sign-in"),
      );
      const emailLink = message(fixtureEmails.b);
      expect(emailLink.get("invite")).toBe(bToken);
      const code = emailLink.get("email")!;
      const proof = emailLink.get("verification")!;
      expect(
        (await exchange(fixtureEmails.a, bToken, code, proof)).statusCode,
      ).toBe(401);
      const b = session(await exchange(fixtureEmails.b, bToken, code, proof));
      expect(
        (await exchange(fixtureEmails.b, bToken, code, proof)).statusCode,
      ).toBe(401);
      const bFromGoogle = session(await exchange(fixtureEmails.b));

      const aBefore = await read<PortalBalance>("/balance", a);
      const bBefore = await read<PortalBalance>("/balance", b);
      expect(aBefore).toMatchObject({
        balance: "4250.00",
        eligible: "0.00",
        waiting: "4250.00",
        power: "5100.00",
      });
      expect(bBefore).toMatchObject({
        balance: "2300.00",
        eligible: "250.00",
        waiting: "2050.00",
        power: "2710.00",
      });
      expect(await read("/balance", bFromGoogle)).toEqual(bBefore);
      const exportUrl = base + "/movements/export";
      expect((await app.inject({ url: exportUrl })).statusCode).toBe(401);
      const workbooks = await Promise.all(
        [a, b].map(async (headers) => {
          const response = await app.inject({ url: exportUrl, headers });
          expect(response.statusCode).toBe(200);
          expect(response.headers["cache-control"]).toBe("no-store");
          expect(response.headers["content-type"]).toBe(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          );
          expect(response.headers["content-disposition"]).toBe(
            'attachment; filename="reinventarse-movimientos.xlsx"',
          );
          expect(response.rawPayload.readUInt32LE(0)).toBe(0x04034b50);
          return response.rawPayload;
        }),
      );
      expect(workbooks[0]).not.toEqual(workbooks[1]);
      expect(
        (
          await app.inject({
            url: base + "/balance?supplierId=" + fixtureIds.b,
            headers: a,
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await app.inject({
            url: "/api/v1/supplier-accounts/" + fixtureIds.b + "/balance",
            headers: a,
          })
        ).statusCode,
      ).toBe(401);
      for (const [subject, supplierId, balance] of [
        [a, fixtureIds.a, aBefore],
        [b, fixtureIds.b, bBefore],
      ] as const) {
        const path = "/supplier-accounts/" + supplierId;
        expect(
          await adminRead<AccountBalance>(path + "/balance"),
        ).toMatchObject({
          balance: balance.balance,
          eligible: balance.eligible,
          waiting: balance.waiting,
          power: balance.power,
        });
        const statement = await read<PortalStatement>("/statement", subject);
        const ledger = await adminRead<AccountStatement>(path + "/statement");
        expect(statement.reconciled).toBe(true);
        expect(
          statement.origins.map(
            ({ id, initial, remaining, purchased, withdrawn, benefit }) => ({
              id,
              initial,
              remaining,
              purchased,
              withdrawn,
              benefit,
            }),
          ),
        ).toEqual(
          ledger.origins.map(
            ({ id, initial, remaining, purchased, withdrawn, benefit }) => ({
              id,
              initial,
              remaining,
              purchased,
              withdrawn,
              benefit,
            }),
          ),
        );
        const movements = await read<PortalMovements>("/movements", subject);
        const operations = await adminRead<AccountMovements>(
          path + "/movements",
        );
        const credits = operations.items.filter(
          ({ kind }) => kind === "credit" || kind === "opening",
        );
        expect(
          movements.items
            .filter(({ kind }) => kind === "credit" || kind === "opening")
            .map(({ id, amount }) => ({ id, amount })),
        ).toEqual(credits.map(({ id, amount }) => ({ id, amount })));
        expect(JSON.stringify({ statement, movements, balance })).not.toMatch(
          /supplier(Id|Name)|saleId|withdrawalId|sourceReference|corrections/,
        );
      }
      const own = await read<PortalStatement>("/statement", a);
      const opening = own.origins.find((item) => item.code === null)!;
      const pending = await read<PortalStatement>(
        "/statement?view=pending&pageSize=10",
        a,
      );
      const spent = await read<PortalStatement>(
        "/statement?view=spent&pageSize=25",
        a,
      );
      const all = await read<PortalStatement>(
        "/statement?view=all&pageSize=50&page=2",
        a,
      );
      expect(pending).toMatchObject({
        page: 1,
        total: 1,
        origins: [own.origins.find((item) => item.code !== null)!],
      });
      expect(spent).toMatchObject({ page: 1, total: 1, origins: [opening] });
      expect(all).toMatchObject({ page: 1, total: 2, origins: own.origins });
      expect(
        await read<PortalStatement>("/statement?view=spent&pageSize=10", b),
      ).toMatchObject({ total: 0, origins: [] });
      expect(
        (
          await app.inject({
            url: base + "/statement?view=all&pageSize=100",
            headers: a,
          })
        ).statusCode,
      ).toBe(400);
      expect(
        await read<PortalCredit>(`/statement/${opening.id}/credit`, a),
      ).toEqual(opening);
      expect(opening).toMatchObject({
        initial: "1100.00",
        remaining: "0.00",
        purchased: "800.00",
        withdrawn: "300.00",
        corrected: true,
      });
      const openingApplications = await read<PortalApplications>(
        "/statement/" + opening.id,
        a,
      );
      expect(openingApplications).toMatchObject({
        reconciled: true,
        items: expect.arrayContaining([
          expect.objectContaining({ debit: "800.00", kind: "purchase" }),
          expect.objectContaining({ debit: "300.00", kind: "withdrawal" }),
        ]),
      });
      const purchase = openingApplications.items.find(
        (item) => item.kind === "purchase",
      )!;
      const withdrawal = openingApplications.items.find(
        (item) => item.kind === "withdrawal",
      )!;
      const operation = await read<PortalOperation>(
        "/operations/" + purchase.id,
        a,
      );
      expect(operation).toMatchObject({
        kind: "purchase",
        purchasedProducts: ["Pantalón de ensayo B"],
        debit: "1550.00",
        benefit: "150.00",
        items: [
          { id: opening.id, debit: "800.00", benefit: "0.00" },
          { id: aBefore.origins[0]!.id, debit: "750.00", benefit: "150.00" },
        ],
      });
      const receiptPath = "/operations/" + purchase.id + "/receipt";
      const receipt = await read<PortalPurchaseReceipt>(receiptPath, a);
      expect(receipt).toEqual({
        reference: operation.reference,
        registeredAt: operation.at,
        method: null,
        total: "1700.00",
        debit: "1550.00",
        benefit: "150.00",
        external: "0.00",
        items: [
          {
            code: expect.any(String),
            product: "Pantalón de ensayo B",
            price: "1700.00",
          },
        ],
      });
      for (const headers of [{}, staffHeaders()]) {
        expect(
          (await app.inject({ url: base + receiptPath, headers })).statusCode,
        ).toBe(401);
      }
      expect(
        (
          await app.inject({
            url: base + "/operations/" + withdrawal.id + "/receipt",
            headers: a,
          })
        ).statusCode,
      ).toBe(404);
      expect(await read("/operations/" + withdrawal.id, a)).toMatchObject({
        kind: "withdrawal",
        purchasedProducts: [],
        debit: "300.00",
        items: [{ id: opening.id, debit: "300.00" }],
      });
      const revisions = await read<PortalRevisions>(
        "/statement/" + opening.id + "/revisions",
        a,
      );
      expect(revisions.items).toMatchObject([
        { before: "1000.00", after: "1100.00" },
      ]);
      expect(JSON.stringify({ operation, revisions })).not.toMatch(
        /supplier|saleId|withdrawalId|actor|reason|Camisa/,
      );
      for (const path of [
        "/operations/" + purchase.id,
        receiptPath,
        "/statement/" + opening.id + "/credit",
        "/statement/" + opening.id + "/revisions",
      ]) {
        expect(
          (await app.inject({ url: base + path, headers: b })).statusCode,
        ).toBe(404);
      }
      expect(
        (
          await app.inject({
            url: base + "/statement/" + opening.id,
            headers: b,
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await app.inject({
            url: base + "/statement/" + bBefore.origins[0]!.id,
            headers: a,
          })
        ).statusCode,
      ).toBe(404);
      const simulation = await app.inject({
        url: base + "/simulations",
        method: "POST",
        headers: a,
        payload: { mode: "price", amount: "6000.00" },
      });
      expect(simulation.statusCode, simulation.body).toBe(200);
      expect(simulation.json()).toMatchObject({
        debit: "4250.00",
        benefit: "850.00",
        external: "900.00",
      });
      const budget = await app.inject({
        url: base + "/simulations",
        method: "POST",
        headers: b,
        payload: { mode: "balance", amount: "350.00" },
      });
      expect(budget.json()).toMatchObject({
        total: "370.00",
        debit: "350.00",
        benefit: "20.00",
        external: "0.00",
      });
      expect(await read("/balance", a)).toEqual(aBefore);
      expect(await read("/balance", b)).toEqual(bBefore);

      await owner.database
        .updateTable("suppliers")
        .set({ email: fixtureEmails.replacement })
        .where("id", "=", fixtureIds.a)
        .execute();
      expect((await exchange(fixtureEmails.replacement)).statusCode).toBe(403);
      const aOtherDevice = session(await exchange(fixtureEmails.a));
      expect(aOtherDevice.cookie).not.toBe(a.cookie);
      const recovery = {
        email: fixtureEmails.replacement,
        purpose: "recover",
        identityChecked: true,
      };
      expect(
        (await issue(fixtureIds.a, { ...recovery, identityChecked: false }))
          .statusCode,
      ).toBe(400);
      now = new Date(+now + 6 * 60_000);
      expect((await issue(fixtureIds.a, recovery)).statusCode).toBe(403);
      // Keep the F02 runtime clock and the test clock aligned for staff tickets.
      now = new Date();
      staff = await allowFixtureAdmin(db, "staff", synthetic, secret, now);
      expect((await issue(fixtureIds.a, recovery)).statusCode).toBe(202);
      expect(await read("/balance", a)).toEqual(aBefore);
      expect(await read("/balance", aOtherDevice)).toEqual(aBefore);
      const countSessions = () =>
        owner.database
          .selectFrom("supplier_portal_sessions")
          .select(({ fn }) => fn.countAll<number>().as("total"))
          .where("firebase_uid", "=", synthetic.uid(fixtureEmails.a))
          .executeTakeFirstOrThrow()
          .then(({ total }) => Number(total));
      expect(await countSessions()).toBe(2);
      const recoveryToken = message(fixtureEmails.replacement).get("invite")!;
      expect(await linkStatus(recoveryToken)).toEqual({
        state: "valid",
        purpose: "recover",
      });
      const recoveryVerification = await verificationFor(
        fixtureEmails.replacement,
        recoveryToken,
      );
      const recovered = session(
        await exchange(
          fixtureEmails.replacement,
          recoveryToken,
          recoveryVerification.get("email")!,
          recoveryVerification.get("verification")!,
        ),
      );
      expect(await read("/balance", recovered)).toEqual(aBefore);
      expect(await read("/statement", recovered)).toEqual(own);
      expect(await countSessions()).toBe(0);
      for (const old of [a, aOtherDevice])
        expect(
          (await app.inject({ url: base + "/balance", headers: old }))
            .statusCode,
        ).toBe(401);
      expect((await exchange(fixtureEmails.a)).statusCode).toBe(403);
      const audit = await owner.database
        .selectFrom("supplier_portal_invitations")
        .selectAll()
        .where("supplier_id", "=", fixtureIds.a)
        .where("purpose", "=", "recover")
        .executeTakeFirstOrThrow();
      expect(audit).toMatchObject({
        issued_by: fixtureIds.staff,
        previous_uid: synthetic.uid(fixtureEmails.a),
        accepted_uid: synthetic.uid(fixtureEmails.replacement),
      });
      expect(audit.token_hash).toMatch(/^[a-f0-9]{64}$/);
      expect(audit.token_hash).not.toBe(recoveryToken);

      expect(
        (
          await app.inject({
            method: "DELETE",
            url: base + "/session",
            headers: b,
          })
        ).statusCode,
      ).toBe(204);
      expect(
        (await app.inject({ url: base + "/balance", headers: b })).statusCode,
      ).toBe(401);
      expect(await read("/balance", bFromGoogle)).toEqual(bBefore);
      expect(
        (
          await app.inject({
            method: "DELETE",
            url: manage(fixtureIds.a),
            headers: staffHeaders(),
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (await app.inject({ url: base + "/balance", headers: recovered }))
          .statusCode,
      ).toBe(401);
      const revoked = await exchange(fixtureEmails.replacement);
      expect(revoked.statusCode).toBe(403);
      expect(revoked.json().error.code).toBe("PORTAL_ACCESS_REVOKED");
      expect(
        (
          await issue(fixtureIds.a, {
            ...recovery,
            email: fixtureEmails.unlinked,
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await adminRead<AccountBalance>(
            "/supplier-accounts/" + fixtureIds.a + "/balance",
          )
        ).balance,
      ).toBe(aBefore.balance);
    });

    it("requires staff initiation and registers the first contact with its invitation", async () => {
      const fixture = await createAccessFixture(null);
      const second = await createAccessFixture(null);
      const input = { email: freshEmail, purpose: "invite" };
      const emailCount = synthetic.messages.length;
      const readInvitations = () =>
        owner.database
          .selectFrom("supplier_portal_invitations")
          .select("purpose")
          .where("supplier_id", "=", fixture.id)
          .execute();

      expect(
        (
          await app.inject({
            method: "POST",
            url: manage(fixture.id) + "/invitations",
            headers: portalHeaders,
            payload: input,
          })
        ).statusCode,
      ).toBe(401);
      expect((await requestEmail(freshEmail)).statusCode).toBe(202);
      expect((await exchange(freshEmail)).statusCode).toBe(403);
      expect(await readInvitations()).toEqual([]);
      expect(synthetic.messages).toHaveLength(emailCount);

      const issued = await issue(fixture.id, input);
      expect(issued.statusCode, issued.body).toBe(202);
      expect(issued.json()).toMatchObject({
        contactEmail: freshEmail,
        access: "unlinked",
        pending: "invite",
        pendingEmail: freshEmail,
      });
      expect(await readInvitations()).toEqual([{ purpose: "invite" }]);
      expect(synthetic.messages[0]).toMatchObject({
        email: freshEmail,
        purpose: "invite",
      });
      const invitation = message(freshEmail).get("invite")!;
      const pendingConflict = await issue(second.id, input);
      expect(pendingConflict.statusCode).toBe(409);
      expect(pendingConflict.json().error.code).toBe("PORTAL_EMAIL_PENDING");
      expect((await exchange(freshEmail)).statusCode).toBe(403);

      const contact = await owner.database
        .selectFrom("suppliers")
        .select(["email", "version"])
        .where("id", "=", fixture.id)
        .executeTakeFirstOrThrow();
      expect(contact).toEqual({
        email: freshEmail,
        version: fixture.version + 1,
      });
      const audit = await owner.database
        .selectFrom("supplier_history")
        .select(["actor_staff_id", "action", "before_state", "after_state"])
        .where("supplier_id", "=", fixture.id)
        .executeTakeFirstOrThrow();
      expect(audit).toMatchObject({
        actor_staff_id: fixtureIds.staff,
        action: "updated",
        before_state: { email: null },
        after_state: { email: freshEmail },
      });

      expect((await requestEmail(freshEmail, invitation)).statusCode).toBe(202);
      await vi.waitFor(() =>
        expect(synthetic.messages[0]).toMatchObject({
          email: freshEmail,
          purpose: "sign-in",
        }),
      );
      const verification = message(freshEmail);
      expect(verification.get("invite")).toBe(invitation);
      session(
        await exchange(
          freshEmail,
          invitation,
          verification.get("email")!,
          verification.get("verification")!,
        ),
      );
      session(await exchange(freshEmail));
      const linkedConflict = await issue(second.id, input);
      expect(linkedConflict.statusCode).toBe(409);
      expect(linkedConflict.json().error.code).toBe("PORTAL_EMAIL_IN_USE");
    });

    it("validates the contact choice, accepts a separate address and keeps the contact on uncertain delivery", async () => {
      const fixture = await createAccessFixture(contactEmail);
      const missing = await createAccessFixture(null);
      const stale = await issue(fixture.id, {
        email: separateEmail,
        purpose: "invite",
        useContactEmail: true,
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().error.code).toBe("PORTAL_CONTACT_CHANGED");
      const useContact = await issue(fixture.id, {
        email: contactEmail,
        purpose: "invite",
        useContactEmail: true,
      });
      expect(useContact.statusCode, useContact.body).toBe(202);
      expect(useContact.json()).toMatchObject({
        contactEmail,
        pendingEmail: contactEmail,
      });
      const firstLink = message(contactEmail).get("invite")!;
      expect(
        (
          await managePending(
            fixture.id,
            "cancel",
            useContact.json().pendingRevision,
            limited,
          )
        ).statusCode,
      ).toBe(403);
      const cancelled = await managePending(
        fixture.id,
        "cancel",
        useContact.json().pendingRevision,
      );
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json()).toMatchObject({ pending: null, contactEmail });
      const useSeparate = await issue(fixture.id, {
        email: separateEmail,
        purpose: "invite",
      });
      expect(useSeparate.statusCode, useSeparate.body).toBe(202);
      expect(useSeparate.json()).toMatchObject({
        contactEmail,
        pendingEmail: separateEmail,
      });
      expect((await exchange(contactEmail, firstLink)).statusCode).toBe(403);
      expect(await linkStatus(firstLink)).toEqual({ state: "cancelled" });
      const separateToken = message(separateEmail).get("invite")!;
      const messagesBeforeVerification = synthetic.messages.length;
      const attemptedChange = await requestEmail(contactEmail, separateToken);
      expect(attemptedChange.statusCode).toBe(202);
      expect(attemptedChange.json()).toEqual({
        state: "waiting",
        remaining: 2,
        retryAfterSeconds: 60,
      });
      expect(synthetic.messages).toHaveLength(messagesBeforeVerification);
      now = new Date(+now + 60_000);
      const separateVerification = await verificationFor(
        separateEmail,
        separateToken,
      );
      expect(synthetic.messages[0]).toMatchObject({
        email: separateEmail,
        purpose: "sign-in",
      });
      session(
        await exchange(
          separateEmail,
          separateToken,
          separateVerification.get("email")!,
          separateVerification.get("verification")!,
        ),
      );
      expect(
        await adminRead("/suppliers/" + fixture.id + "/portal-access"),
      ).toMatchObject({
        contactEmail,
        linkedEmail: separateEmail,
        access: "linked",
        pending: null,
      });
      const differentSupplier = await createAccessFixture(contactEmail);
      const secondInvitation = await issue(differentSupplier.id, {
        email: contactEmail,
        purpose: "invite",
        useContactEmail: true,
      });
      expect(secondInvitation.statusCode, secondInvitation.body).toBe(202);
      const duplicateToken = message(contactEmail).get("invite")!;
      const duplicateVerification = await verificationFor(
        contactEmail,
        duplicateToken,
      );
      const verifyNormally = synthetic.identity.verifyPortalIdToken;
      const verifyChangedEmail = vi
        .spyOn(synthetic.identity, "verifyPortalIdToken")
        .mockImplementationOnce(async (token, method) => ({
          ...(await verifyNormally(token, method)),
          uid: synthetic.uid(separateEmail),
        }));
      const conflictingIdentity = await exchange(
        contactEmail,
        duplicateToken,
        duplicateVerification.get("email")!,
        duplicateVerification.get("verification")!,
      );
      verifyChangedEmail.mockRestore();
      expect(conflictingIdentity.statusCode).toBe(403);
      expect(conflictingIdentity.json().error.code).toBe(
        "PORTAL_INVITATION_INVALID",
      );
      expect(
        await adminRead(
          "/suppliers/" + differentSupplier.id + "/portal-access",
        ),
      ).toMatchObject({ access: "unlinked", pending: "invite" });

      const notAllowed = await issue(missing.id, {
        email: "destino-fuera-del-ensayo@example.invalid",
        purpose: "invite",
      });
      expect(notAllowed.statusCode).toBe(422);
      expect(
        await adminRead("/suppliers/" + missing.id + "/portal-access"),
      ).toMatchObject({
        contactEmail: null,
        pending: null,
      });
      const uncertain = await issue(missing.id, {
        email: uncertainEmail,
        purpose: "invite",
      });
      expect(uncertain.statusCode).toBe(503);
      expect(uncertain.json().error.code).toBe("PORTAL_DELIVERY_UNCERTAIN");
      expect(
        await adminRead("/suppliers/" + missing.id + "/portal-access"),
      ).toMatchObject({
        contactEmail: uncertainEmail,
        pendingEmail: uncertainEmail,
        access: "unlinked",
      });
    });

    it("enforces the verification allowance across browsers and reminders without disclosing the recipient", async () => {
      const fixture = await createAccessFixture(resendEmail);
      const invitation = await issue(fixture.id, {
        email: resendEmail,
        purpose: "invite",
        useContactEmail: true,
      });
      expect(invitation.statusCode, invitation.body).toBe(202);
      const { pendingIssuedAt, pendingExpiresAt, pendingRevision } =
        invitation.json();
      const firstToken = message(resendEmail).get("invite")!;
      const startingMessages = synthetic.messages.length;

      const result = await Promise.all(
        ["127.0.0.17", "127.0.0.18"].map((ip) =>
          requestEmail(resendEmail, firstToken, ip),
        ),
      );
      for (const response of result)
        expect(response.json()).toEqual({
          state: "waiting",
          remaining: 2,
          retryAfterSeconds: 60,
        });
      await vi.waitFor(() =>
        expect(synthetic.messages).toHaveLength(startingMessages + 1),
      );
      const firstProof = message(resendEmail);
      const firstId = synthetic.issue(resendEmail, firstProof.get("email")!)!;
      expect(
        await linkStatus(firstToken, firstProof.get("verification")!),
      ).toMatchObject({ state: "valid" });
      const premature = await requestEmail(
        fixtureEmails.unlinked,
        firstToken,
        "127.0.0.18",
      );
      expect(premature.json()).toEqual(result[0]!.json());
      now = new Date(+now + 59_000);
      expect(
        (await requestEmail(resendEmail, firstToken, "127.0.0.17")).json(),
      ).toMatchObject({
        remaining: 2,
        retryAfterSeconds: 1,
      });
      now = new Date(+now + 1_000);
      const resent = await managePending(fixture.id, "resend", pendingRevision);
      expect(resent.statusCode, resent.body).toBe(200);
      expect(resent.json()).toMatchObject({
        pendingIssuedAt,
        pendingExpiresAt,
      });
      const refreshed = message(resendEmail).get("invite")!;
      expect(refreshed).not.toBe(firstToken);
      expect(
        await linkStatus(firstToken, firstProof.get("verification")!),
      ).toEqual({ state: "unavailable" });
      expect(
        (
          await exchangeToken(
            resendEmail,
            firstId,
            refreshed,
            firstProof.get("verification")!,
          )
        ).statusCode,
      ).toBe(403);
      expect(
        (await requestEmail(resendEmail, firstToken, "127.0.0.17")).json()
          .state,
      ).toBe("expired");
      expect(
        (await requestEmail(resendEmail, refreshed, "127.0.0.17")).json(),
      ).toMatchObject({
        remaining: 1,
        retryAfterSeconds: 60,
      });
      await vi.waitFor(() =>
        expect(synthetic.messages).toHaveLength(startingMessages + 3),
      );
      const secondProof = message(resendEmail);
      now = new Date(+now + 60_000);
      expect(
        (await requestEmail(resendEmail, refreshed, "127.0.0.17")).json(),
      ).toMatchObject({
        remaining: 0,
        retryAfterSeconds: 0,
      });
      await vi.waitFor(() =>
        expect(synthetic.messages).toHaveLength(startingMessages + 4),
      );
      expect(
        await linkStatus(refreshed, secondProof.get("verification")!),
      ).toEqual({ state: "superseded" });
      expect(
        (
          await exchange(
            resendEmail,
            refreshed,
            secondProof.get("email")!,
            secondProof.get("verification")!,
          )
        ).statusCode,
      ).toBe(403);
      now = new Date(+now + 60_000);
      expect(
        (await requestEmail(resendEmail, refreshed, "127.0.0.18")).json(),
      ).toMatchObject({
        remaining: 0,
        retryAfterSeconds: 0,
      });
      const link = message(resendEmail);
      session(
        await exchange(
          resendEmail,
          refreshed,
          link.get("email")!,
          link.get("verification")!,
        ),
      );
      expect(synthetic.messages).toHaveLength(startingMessages + 4);
    });

    it("limits ordinary email across addresses and browsers without revealing link status", async () => {
      now = new Date();
      await createLinkedAccessFixture(ordinaryEmail);
      const revokedId = await createLinkedAccessFixture(revokedEmail);
      await owner.database
        .updateTable("supplier_portal_links")
        .set({ disabled_at: now, disabled_by: fixtureIds.staff })
        .where("supplier_id", "=", revokedId)
        .execute();
      const addresses = [
        ordinaryEmail,
        fixtureEmails.unlinked,
        revokedEmail,
        "fuera-del-ensayo@example.invalid",
      ];
      const startingMessages = synthetic.messages.length;
      const expectAllowance = async (
        remaining: number,
        retryAfterSeconds: number,
        browser: number,
        duplicates = false,
      ) => {
        const requests = addresses.flatMap((address, index) => {
          const send = (email: string, offset: number) =>
            requestEmail(
              email,
              undefined,
              `127.1.${browser}.${index + offset}`,
            );
          return duplicates
            ? [send(address, 1), send(address.toUpperCase(), 5)]
            : [send(address, 1)];
        });
        for (const response of await Promise.all(requests)) {
          expect(response.statusCode, response.body).toBe(202);
          expect(response.json()).toEqual({
            state: "waiting",
            remaining,
            retryAfterSeconds,
          });
        }
      };
      const start = +now;
      await expectAllowance(2, 60, 1, true);
      now = new Date(start + 59_000);
      await expectAllowance(2, 1, 2);
      now = new Date(start + 60_000);
      await expectAllowance(1, 60, 3);
      now = new Date(start + 120_000);
      await expectAllowance(0, 3480, 4, true);
      now = new Date(start + 3_599_000);
      await expectAllowance(0, 1, 5);
      await vi.waitFor(() =>
        expect(synthetic.messages).toHaveLength(startingMessages + 3),
      );
      now = new Date(start + 3_600_000);
      await expectAllowance(0, 60, 6);
      await vi.waitFor(() =>
        expect(synthetic.messages).toHaveLength(startingMessages + 4),
      );
      expect(synthetic.messages.slice(0, 4).map(({ email }) => email)).toEqual(
        Array(4).fill(ordinaryEmail),
      );

      const lateEmail = "ultimo-turno-tardio@example.invalid";
      const lateStart = +now;
      await requestEmail(lateEmail, undefined, "127.1.7.1");
      now = new Date(lateStart + 60_000);
      await requestEmail(lateEmail, undefined, "127.1.7.1");
      now = new Date(lateStart + 3_590_000);
      expect(
        (await requestEmail(lateEmail, undefined, "127.1.7.1")).json(),
      ).toMatchObject({ remaining: 0, retryAfterSeconds: 60 });
      now = new Date(lateStart + 3_600_000);
      expect(
        (await requestEmail(lateEmail, undefined, "127.1.7.1")).json(),
      ).toMatchObject({ remaining: 1, retryAfterSeconds: 50 });
    });

    it("groups each commercial operation across credits and preserves corrections and credit ownership", async () => {
      const queries = new PortalQueries(db);
      const [movements, statement] = await Promise.all([
        queries.movements(fixtureIds.a),
        queries.statement(fixtureIds.a),
      ]);
      const opening = statement.origins.find(({ code }) => code === null)!;
      expect(await queries.credit(fixtureIds.a, opening.id)).toEqual(opening);
      expect(opening.corrected).toBe(true);
      await expect(
        queries.credit(fixtureIds.b, opening.id),
      ).rejects.toMatchObject({ statusCode: 404 });
      const purchases = movements.items.filter(
        ({ kind }) => kind === "purchase",
      );
      expect(purchases).toMatchObject([
        { amount: "-1550.00", benefit: "150.00", resultingBalance: "4250.00" },
      ]);
      const purchase = await owner.database
        .selectFrom("credit_applications")
        .select("sale_id")
        .where("id", "=", purchases[0]!.id)
        .executeTakeFirstOrThrow();
      const at = new Date(now.getTime() + 60_000);
      const {
        session: { actor },
      } = await new AdminSessionService(
        owner.database,
        synthetic.identity,
        secret,
      ).create(
        {
          uid: fixtureSocia.id,
          email: fixtureSocia.email,
          displayName: null,
          authTime: at,
        },
        at,
      );
      const corrections = new CorrectionsService(owner.database, () => at);
      const voidInput = {
        kind: "void",
        saleId: purchase.sale_id!,
        reason: "Anulación en base de pruebas F09",
      } as const;
      const preview = await corrections.preview(actor, voidInput);
      await corrections.confirm(actor, "f09-void-grouped-movement", {
        input: voidInput,
        revision: preview.revision,
      });
      expect(
        (await queries.movements(fixtureIds.a)).items.some(
          ({ kind }) => kind === "purchase",
        ),
      ).toBe(false);

      await owner.database
        .updateTable("credit_origins")
        .set({ withdrawal_at: at })
        .where("supplier_id", "=", fixtureIds.b)
        .where("sale_line_id", "is not", null)
        .execute();
      const beforeWithdrawal = await queries.balance(fixtureIds.b);
      const cash = new CashOperations(
        owner.database,
        () => new Date(at.getTime() + 1_000),
      );
      const withdrawal = await cash.prepare(
        actor,
        fixtureIds.b,
        "f09-prepare-grouped-withdrawal",
        { amount: "300.00", method: "cash" },
      );
      await cash.resolve(
        actor,
        withdrawal.id,
        "f09-confirm-grouped-withdrawal",
        { decision: "delivered" },
      );
      const applications = await owner.database
        .selectFrom("credit_applications")
        .select("id")
        .where("withdrawal_id", "=", withdrawal.id)
        .where("active", "=", true)
        .execute();
      expect(applications).toHaveLength(2);
      const withdrawn = (await queries.movements(fixtureIds.b)).items.filter(
        ({ kind }) => kind === "withdrawal",
      );
      const expectedBalance = (Number(beforeWithdrawal.balance) - 300).toFixed(
        2,
      );
      expect(withdrawn).toMatchObject([
        {
          amount: "-300.00",
          benefit: "0.00",
          resultingBalance: expectedBalance,
        },
      ]);
    });

    it("enforces the portal session lifetime, inactivity and cookie without changing the management session", async () => {
      const initialTime = now;
      const day = 24 * 60 * 60 * 1000;
      const status = (headers: Record<string, string>) =>
        app.inject({ url: base + "/session", headers });
      await createLinkedAccessFixture(lifetimeEmail);
      try {
        const first = await exchange(lifetimeEmail);
        const idle = session(first);
        expect(
          first.cookies.find(({ name }) => name === "rv_supplier")?.maxAge,
        ).toBe(30 * 24 * 60 * 60);
        now = new Date(+initialTime + 7 * day - 1);
        expect((await status(idle)).json().session).not.toBeNull();
        now = new Date(+initialTime + 7 * day);
        expect((await status(idle)).json().session).toBeNull();
        expect(
          (await app.inject({ url: base + "/balance", headers: idle }))
            .statusCode,
        ).toBe(401);

        const nextLogin = now;
        const active = session(await exchange(lifetimeEmail));
        for (const days of [6, 12, 18, 24, 29]) {
          now = new Date(+nextLogin + days * day);
          await read("/balance", active);
        }
        now = new Date(+nextLogin + 30 * day - 1);
        expect((await status(active)).json().session).not.toBeNull();
        now = new Date(+nextLogin + 30 * day);
        expect((await status(active)).json().session).toBeNull();
        expect(await adminRead("/auth/session")).toMatchObject({
          session: expect.objectContaining({
            csrfToken: staff.session.csrfToken,
          }),
        });
      } finally {
        now = initialTime;
      }
    });

    it("keeps portal session invalidation immediate on logout, recovery and revocation", async () => {
      now = new Date();
      staff = await allowFixtureAdmin(db, "staff", synthetic, secret, now);
      const supplierId = await createLinkedAccessFixture(sessionOriginalEmail);
      const first = session(await exchange(sessionOriginalEmail));
      const second = session(await exchange(sessionOriginalEmail));
      const balanceStatus = (headers: Record<string, string>) =>
        app.inject({ url: base + "/balance", headers });
      expect(
        (
          await app.inject({
            method: "DELETE",
            url: base + "/session",
            headers: first,
          })
        ).statusCode,
      ).toBe(204);
      expect((await balanceStatus(first)).statusCode).toBe(401);
      expect((await balanceStatus(second)).statusCode).toBe(200);

      const issued = await issue(supplierId, {
        email: sessionRecoveryEmail,
        purpose: "recover",
        identityChecked: true,
      });
      expect(issued.statusCode, issued.body).toBe(202);
      const invitation = message(sessionRecoveryEmail).get("invite")!;
      const verification = await verificationFor(
        sessionRecoveryEmail,
        invitation,
      );
      const recovered = session(
        await exchange(
          sessionRecoveryEmail,
          invitation,
          verification.get("email")!,
          verification.get("verification")!,
        ),
      );
      expect((await balanceStatus(second)).statusCode).toBe(401);
      expect((await balanceStatus(recovered)).statusCode).toBe(200);
      expect(
        (
          await app.inject({
            method: "DELETE",
            url: manage(supplierId),
            headers: staffHeaders(),
          })
        ).statusCode,
      ).toBe(200);
      expect((await balanceStatus(recovered)).statusCode).toBe(401);
      expect((await exchange(sessionRecoveryEmail)).json().error.code).toBe(
        "PORTAL_ACCESS_REVOKED",
      );
    });
  },
);
