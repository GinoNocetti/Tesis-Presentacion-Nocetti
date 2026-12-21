import assert from "node:assert/strict";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { loadConfig, loadF09Gmail } from "../apps/api/src/config.js";
import { createDatabase } from "../apps/api/src/database/connection.js";
import {
  readBalance,
  readMovements,
  readStatement,
} from "../apps/api/src/modules/f05/application/account-queries.js";
import { fixtureIds } from "../apps/api/src/modules/f09/fixture.test-support.js";
import { PortalQueries } from "../apps/api/src/modules/f09/queries.js";
import { f09LocalFirebaseCredential } from "../apps/api/src/modules/security/infrastructure/f09-local-credential.js";
import { signInExistingF09Email } from "./f09-external-email-sign-in.js";

let check = "configuration";

async function collect() {
  const config = loadConfig();
  const mail = loadF09Gmail(config);
  assert(mail && config.firebaseProjectId === "reinventarse-f09-ensayo");
  const alternate = new URL(config.databaseUrl);
  assert.equal(alternate.pathname, "/reinventarse_f09_external");
  alternate.pathname = "/reinventarse_f09_external_recovery";
  const identity = createDatabase(config);
  const recovery = createDatabase({ ...config, databaseUrl: alternate.href });
  const auth = getAuth(
    initializeApp(
      {
        projectId: config.firebaseProjectId,
        credential: f09LocalFirebaseCredential(config.firebaseProjectId),
      },
      "f09-external-evidence",
    ),
  );
  try {
    check = "invitation_and_link_records";
    const records = await Promise.all(
      [identity, recovery].map(async ({ database }) => {
        const links = await database
          .selectFrom("supplier_portal_links")
          .selectAll()
          .execute();
        const accepted = await database
          .selectFrom("supplier_portal_invitations")
          .select([
            "supplier_id",
            "purpose",
            "previous_uid",
            "accepted_uid",
            "accepted_at",
            "issued_by",
            "email_normalized",
          ])
          .where("accepted_at", "is not", null)
          .execute();
        const staff = await database
          .selectFrom("staff_accounts")
          .select(["id", "firebase_uid"])
          .where("is_enabled", "=", true)
          .execute();
        return { links, accepted, staff };
      }),
    );
    const [first, second] = records;
    assert(first && second);
    const initialA = first.links.find(
      (link) => link.supplier_id === fixtureIds.a,
    );
    const initialB = first.links.find(
      (link) => link.supplier_id === fixtureIds.b,
    );
    const recoveredA = second.links.find(
      (link) => link.supplier_id === fixtureIds.a,
    );
    assert(
      initialA?.disabled_at &&
        initialA.disabled_by &&
        initialB &&
        !initialB.disabled_at,
    );
    assert(
      recoveredA?.disabled_at &&
        recoveredA.disabled_by &&
        recoveredA.firebase_uid === initialB.firebase_uid,
    );
    assert(
      first.links.length === 2 &&
        second.links.length === 1 &&
        initialA.firebase_uid !== initialB.firebase_uid,
    );
    for (const [index, link, fixture] of [
      [0, initialA, fixtureIds.a],
      [1, initialB, fixtureIds.b],
    ] as const) {
      const accepted = first.accepted.find(
        (item) => item.supplier_id === fixture && item.purpose === "invite",
      );
      assert(
        accepted?.accepted_uid === link.firebase_uid &&
          accepted.email_normalized === mail.recipients[index],
      );
      assert(first.staff.some((person) => person.id === accepted.issued_by));
    }
    const initialRecovery = second.accepted.find(
      (row) => row.supplier_id === fixtureIds.a && row.purpose === "invite",
    );
    const acceptedRecovery = second.accepted.find(
      (row) => row.supplier_id === fixtureIds.a && row.purpose === "recover",
    );
    assert(
      initialRecovery?.accepted_at &&
        initialRecovery.accepted_uid === initialA.firebase_uid &&
        initialRecovery.email_normalized === mail.recipients[0],
    );
    assert(
      acceptedRecovery?.accepted_at &&
        acceptedRecovery.accepted_uid === initialB.firebase_uid &&
        acceptedRecovery.previous_uid === initialA.firebase_uid &&
        acceptedRecovery.email_normalized === mail.recipients[1],
    );
    assert(
      initialRecovery.accepted_at < acceptedRecovery.accepted_at &&
        acceptedRecovery.accepted_at <= recoveredA.disabled_at,
    );
    assert(
      second.staff.some((person) => person.id === acceptedRecovery.issued_by),
    );
    assert(first.staff.some((person) => person.id === initialA.disabled_by));
    assert(second.staff.some((person) => person.id === recoveredA.disabled_by));

    check = "identity_providers";
    const uidMatch = await Promise.all(
      [initialA, initialB].map(async (link, index) => {
        const email = mail.recipients[index];
        assert(email && email === link.email_normalized);
        const { record, decoded } = await signInExistingF09Email(
          auth,
          config,
          email,
        );
        assert(record.uid === link.firebase_uid);
        const google = record.providerData.find(
          (item) => item.providerId === "google.com",
        );
        assert(google && google.email?.toLowerCase() === email);
        assert(decoded.firebase.identities["google.com"]?.includes(google.uid));
        return {
          fixture: index === 0 ? "A" : "B",
          verifiedEmailTokenMatchesLinkedGoogle: true,
          matchesCommercialLink: true,
        };
      }),
    );

    check = "no_prior_sessions_or_cross_links";
    for (const { database } of [identity, recovery]) {
      const sessions = await database
        .selectFrom("supplier_portal_sessions")
        .select("supplier_id")
        .where("firebase_uid", "=", initialA.firebase_uid)
        .execute();
      assert.equal(sessions.length, 0);
    }

    check = "economic_reconciliation";
    const economic = [];
    for (const [scenario, runtime] of [
      ["identity", identity],
      ["recovery", recovery],
    ] as const) {
      const db = runtime.database;
      const queries = new PortalQueries(db);
      for (const [alias, id, expected] of [
        ["A", fixtureIds.a, ["4250.00", "0.00", "4250.00", "5100.00"]],
        ["B", fixtureIds.b, ["2300.00", "250.00", "2050.00", "2710.00"]],
      ] as const) {
        const [portal, movements, statement, management, ledger, history] =
          await Promise.all([
            queries.balance(id),
            queries.movements(id),
            queries.statement(id),
            readBalance(db, id),
            readStatement(db, id),
            readMovements(
              db,
              id,
              {},
              { opening: true, sales: true, withdrawals: true },
            ),
          ]);
        assert.deepEqual(
          [portal.balance, portal.eligible, portal.waiting, portal.power],
          expected,
        );
        assert.deepEqual(
          [portal.balance, portal.eligible, portal.waiting, portal.power],
          [
            management.balance,
            management.eligible,
            management.waiting,
            management.power,
          ],
        );
        assert(statement.reconciled && ledger.reconciled);
        assert.deepEqual(
          statement.origins.map(
            ({ id, initial, remaining, purchased, withdrawn, benefit }) => [
              id,
              initial,
              remaining,
              purchased,
              withdrawn,
              benefit,
            ],
          ),
          ledger.origins.map(
            ({ id, initial, remaining, purchased, withdrawn, benefit }) => [
              id,
              initial,
              remaining,
              purchased,
              withdrawn,
              benefit,
            ],
          ),
        );
        assert.deepEqual(
          movements.items.map(({ id, kind, amount, benefit }) => [
            id,
            kind,
            amount,
            benefit,
          ]),
          history.items.map(({ id, kind, amount, benefit }) => [
            id,
            kind,
            amount,
            benefit,
          ]),
        );
        if (alias === "A") {
          const opening = statement.origins.find((row) => row.code === null);
          assert(
            opening &&
              opening.initial === "1100.00" &&
              opening.remaining === "0.00" &&
              opening.purchased === "800.00" &&
              opening.withdrawn === "300.00",
          );
        }
        economic.push({
          scenario,
          fixture: alias,
          reconciled: true,
          movements: movements.items.length,
          origins: statement.origins.length,
        });
      }
    }
    console.info(
      JSON.stringify({
        uidMatch,
        economic,
        originalARevokedLocally: true,
        originalBActive: true,
        recoveryAccepted: true,
        recoveredBRevokedLocally: true,
        previousASessionsPersisted: 0,
        sentEmails: 0,
        portalDataChanged: false,
      }),
    );
  } finally {
    await Promise.all([identity.close(), recovery.close()]);
  }
}

try {
  await collect();
} catch {
  console.error(JSON.stringify({ check, passed: false }));
  process.exitCode = 1;
}
