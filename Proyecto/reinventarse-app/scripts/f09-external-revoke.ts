import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout } from "node:timers/promises";
import { initializeApp, type Credential } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { loadConfig, loadF09Gmail } from "../apps/api/src/config.js";
import { createDatabase } from "../apps/api/src/database/connection.js";
import { fixtureIds } from "../apps/api/src/modules/f09/fixture.test-support.js";
import { f09LocalFirebaseCredential } from "../apps/api/src/modules/security/infrastructure/f09-local-credential.js";
import { signInExistingF09Email } from "./f09-external-email-sign-in.js";

const projectId = "reinventarse-f09-ensayo";
const run = promisify(execFile);
let phase = "eligibility";

const operatorCredential: Credential = {
  async getAccessToken() {
    const args = [
      "auth",
      "print-access-token",
      `--project=${projectId}`,
      "--quiet",
    ];
    const options = { windowsHide: true, timeout: 12_000, maxBuffer: 8_192 };
    const token = await (
      process.platform === "win32"
        ? run("cmd.exe", ["/d", "/c", "gcloud.cmd", ...args], options)
        : run("gcloud", args, options)
    ).then(
      ({ stdout }) => stdout.trim(),
      () => "",
    );
    if (!/^[\w.-]+$/.test(token))
      throw new Error("F09_OPERATOR_CREDENTIAL_UNAVAILABLE");
    return { access_token: token, expires_in: 60 };
  },
};

async function revoke() {
  const config = loadConfig();
  const mail = loadF09Gmail(config);
  const mode = process.argv[2];
  if (
    !mail ||
    config.firebaseProjectId !== projectId ||
    new URL(config.databaseUrl).pathname !==
      "/reinventarse_f09_external_recovery" ||
    process.argv.length !== 3 ||
    (mode !== "--check" && mode !== "--apply")
  )
    throw new Error();
  const runtime = createDatabase(config);
  const firstDatabaseUrl = new URL(config.databaseUrl);
  firstDatabaseUrl.pathname = "/reinventarse_f09_external";
  const firstTrial = createDatabase({
    ...config,
    databaseUrl: firstDatabaseUrl.href,
  });
  try {
    const recovery = await runtime.database
      .selectFrom("supplier_portal_invitations as invitation")
      .innerJoin(
        "supplier_portal_links as link",
        "link.supplier_id",
        "invitation.supplier_id",
      )
      .select([
        "invitation.previous_uid",
        "invitation.accepted_at",
        "link.firebase_uid",
        "link.email_normalized",
        "link.disabled_at",
      ])
      .where("invitation.supplier_id", "=", fixtureIds.a)
      .where("invitation.purpose", "=", "recover")
      .whereRef("invitation.email_normalized", "=", "link.email_normalized")
      .whereRef("invitation.accepted_uid", "=", "link.firebase_uid")
      .where("invitation.accepted_at", "is not", null)
      .orderBy("invitation.accepted_at", "desc")
      .executeTakeFirst();
    const uid = recovery?.previous_uid;
    if (
      !uid ||
      !recovery.accepted_at ||
      uid === recovery.firebase_uid ||
      recovery.email_normalized !== mail.recipients[1] ||
      (recovery.disabled_at && recovery.disabled_at < recovery.accepted_at)
    ) {
      console.info(
        JSON.stringify({
          recoveryAccepted: false,
          eligible: false,
          revoked: false,
        }),
      );
      process.exitCode = 1;
      return;
    }
    const checks = await Promise.all(
      [runtime, firstTrial].map(async ({ database }) => {
        const [staff, activeLink] = await Promise.all([
          database
            .selectFrom("staff_accounts")
            .select("id")
            .where("firebase_uid", "=", uid)
            .executeTakeFirst(),
          database
            .selectFrom("supplier_portal_links")
            .select("supplier_id")
            .where("firebase_uid", "=", uid)
            .where("disabled_at", "is", null)
            .executeTakeFirst(),
        ]);
        return { staff, activeLink };
      }),
    );
    const staff = checks.some((entry) => entry.staff);
    const activeLink = checks.some((entry) => entry.activeLink);
    if (staff || activeLink) {
      console.info(
        JSON.stringify({
          recoveryAccepted: true,
          previousUidIsStaff: !!staff,
          previousUidHasActiveLink: !!activeLink,
          eligible: false,
          revoked: false,
        }),
      );
      process.exitCode = 1;
      return;
    }
    const auth = getAuth(
      initializeApp(
        {
          projectId: config.firebaseProjectId,
          credential: f09LocalFirebaseCredential(projectId),
        },
        "reinventarse-f09-test-revocation",
      ),
    );
    const before = await auth.getUser(uid);
    const oldEmail = before.email?.toLowerCase();
    if (oldEmail !== mail.recipients[0]) throw new Error();
    const replacement = await auth.getUser(recovery.firebase_uid);
    const initialA = await firstTrial.database
      .selectFrom("supplier_portal_links")
      .select(["firebase_uid", "email_normalized", "disabled_at"])
      .where("supplier_id", "=", fixtureIds.a)
      .executeTakeFirst();
    if (
      replacement.email?.toLowerCase() !== mail.recipients[1] ||
      initialA?.firebase_uid !== uid ||
      initialA.email_normalized !== oldEmail ||
      !initialA.disabled_at
    )
      throw new Error();
    if (mode === "--check") {
      console.info(
        JSON.stringify({
          recoveryAccepted: true,
          previousUidIsStaff: false,
          previousUidHasActiveLink: false,
          matchesOriginalFixtureA: true,
          replacementIsDistinctB: true,
          replacementLinkDisabledLocally: !!recovery.disabled_at,
          eligible: true,
          revoked: false,
        }),
      );
      return;
    }
    phase = "control_identities";
    const staffEmail = process.env.F09_TEST_ADMIN_EMAIL?.trim().toLowerCase();
    if (!staffEmail || mail.recipients.includes(staffEmail)) throw new Error();
    const assistance = await auth.getUserByEmail(staffEmail);
    if (assistance.uid === uid || assistance.uid === replacement.uid)
      throw new Error();
    const controlIds = [replacement, assistance];

    phase = "previous_token";
    const previous = await signInExistingF09Email(auth, config, oldEmail);
    if (previous.decoded.uid !== uid) throw new Error();
    // Firebase stores auth_time and the revocation threshold with second precision.
    await setTimeout(
      Math.max(0, (previous.decoded.auth_time + 1) * 1000 - Date.now()) + 1_000,
    );
    const operator = getAuth(
      initializeApp(
        { projectId, credential: operatorCredential },
        "f09-external-operator",
      ),
    );
    phase = "firebase_revocation";
    const priorQuotaProject = process.env.GOOGLE_CLOUD_QUOTA_PROJECT;
    try {
      // The operator's user credential needs the authorized trial as its quota project.
      process.env.GOOGLE_CLOUD_QUOTA_PROJECT = projectId;
      await operator.revokeRefreshTokens(uid);
    } finally {
      if (priorQuotaProject === undefined)
        delete process.env.GOOGLE_CLOUD_QUOTA_PROJECT;
      else process.env.GOOGLE_CLOUD_QUOTA_PROJECT = priorQuotaProject;
    }
    console.info(JSON.stringify({ event: "f09_external_revocation_accepted" }));
    phase = "revocation_threshold";
    const after = await auth.getUser(uid);
    const validAfter = Date.parse(after.tokensValidAfterTime ?? "");
    if (
      !Number.isFinite(validAfter) ||
      validAfter < Math.floor(+recovery.accepted_at / 1000) * 1000 ||
      validAfter <= (Date.parse(before.tokensValidAfterTime ?? "") || 0)
    )
      throw new Error();
    phase = "previous_token_rejection";
    const previousTokenRejected = await auth
      .verifyIdToken(previous.idToken, true)
      .then(
        () => false,
        (error: unknown) =>
          (error as { code?: string } | null)?.code === "auth/id-token-revoked",
      );
    if (!previousTokenRejected) throw new Error();

    phase = "new_authentication_without_commercial_access";
    const fresh = await signInExistingF09Email(auth, config, oldEmail);
    if (fresh.decoded.uid !== uid) throw new Error();
    for (const origin of [config.appOrigin, "http://localhost:43229"]) {
      const localHost = new URL(origin);
      localHost.hostname = "127.0.0.1";
      const response = await fetch(
        new URL("/api/v1/portal/session", localHost),
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
          headers: {
            Origin: origin,
            "Content-Type": "application/json",
            "x-portal-request": "1",
          },
          body: JSON.stringify({ idToken: fresh.idToken }),
        },
      );
      if (response.status !== 403) {
        await response.body?.cancel();
        throw new Error();
      }
      const body = (await response.json()) as { error?: { code?: string } };
      if (body.error?.code !== "PORTAL_ACCESS_DENIED") throw new Error();
    }
    phase = "control_identities_unchanged";
    const controlsAfter = await Promise.all(
      controlIds.map((record) => auth.getUser(record.uid)),
    );
    if (
      controlsAfter.some(
        (record, i) =>
          record.tokensValidAfterTime !== controlIds[i]?.tokensValidAfterTime ||
          record.disabled !== controlIds[i]?.disabled,
      )
    )
      throw new Error();
    console.info(
      JSON.stringify({
        event: "f09_external_previous_refresh_tokens_revoked",
        validAfter: new Date(validAfter).toISOString(),
        validAfterAdvanced: true,
        previousTokenRejected: true,
        verifiedNewAuthenticationCommerciallyDeniedInBothScenarios: true,
        controlIdentitiesUnchanged: true,
      }),
    );
  } finally {
    await Promise.all([runtime.close(), firstTrial.close()]);
  }
}

try {
  await revoke();
} catch {
  console.error(
    JSON.stringify({
      event: "f09_external_revocation_verification_incomplete",
      phase,
    }),
  );
  process.exitCode = 1;
}
