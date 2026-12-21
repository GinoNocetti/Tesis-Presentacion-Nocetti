import {
  F09_FULL_REVIEW_ORIGIN,
  F09_GOOGLE_REVIEW_ORIGIN,
} from "@reinventarse/contracts";
import { loadConfig, loadF09Gmail } from "../apps/api/src/config.js";
import { createDatabase } from "../apps/api/src/database/connection.js";
import { runMigrations } from "../apps/api/src/database/migrate.js";
import { HttpError } from "../apps/api/src/http/errors.js";
import { preparePortalFixture } from "../apps/api/src/modules/f09/fixture.test-support.js";
import { AdminSessionService } from "../apps/api/src/modules/security/application/admin-session-service.js";
import { bootstrapFirstSocia } from "../apps/api/src/modules/security/application/bootstrap-first-socia.js";
import { FirebaseAdminIdentityProvider } from "../apps/api/src/modules/security/infrastructure/firebase-identity.js";
import { f09LocalFirebaseCredential } from "../apps/api/src/modules/security/infrastructure/f09-local-credential.js";

async function prepare() {
  const config = loadConfig();
  if (!config.f09ExternalTest) throw new Error("F09_EXTERNAL_TEST_REQUIRED");
  if (
    config.appOrigin === F09_FULL_REVIEW_ORIGIN &&
    process.argv.includes("--seed")
  )
    throw new Error("F09_FULL_REVIEW_NO_FIXTURES");
  const googleReview = config.appOrigin === F09_GOOGLE_REVIEW_ORIGIN;
  const seedGoogleReview = process.argv.includes("--google-review");
  if (
    seedGoogleReview !== googleReview ||
    (googleReview &&
      (process.argv.includes("--bootstrap") || process.argv.includes("--seed")))
  )
    throw new Error("F09_GOOGLE_REVIEW_ENV_REQUIRED");
  const owner = new URL(config.databaseUrl);
  owner.username = "reinventarse";
  owner.password = "f09-external-owner-local";
  const runtime = createDatabase({ ...config, databaseUrl: owner.href });
  try {
    const applied = await runMigrations(runtime);
    await runtime.pool.query(
      "GRANT SELECT, INSERT, UPDATE ON admin_sessions, staff_accounts TO f02_app; GRANT SELECT, UPDATE ON system_write_coordinator TO f02_app",
    );
    console.info(
      JSON.stringify({
        event: "f09_external_schema_ready",
        applied: applied.length,
      }),
    );
    if (googleReview) {
      const recipients = loadF09Gmail(config)?.recipients;
      if (!recipients) throw new Error("F09_GOOGLE_REVIEW_ACCOUNTS_REQUIRED");
      const identity = new FirebaseAdminIdentityProvider(
        config.firebaseProjectId,
        config.appOrigin,
        f09LocalFirebaseCredential(config.firebaseProjectId),
      );
      const linked = await identity.findGoogleUserByVerifiedEmail(recipients[0]!);
      if (!linked?.isGoogleAccount || !linked.emailVerified || linked.disabled)
        throw new Error("F09_GOOGLE_REVIEW_ACCOUNT_UNAVAILABLE");
      const supplierId = "9a060000-0000-4000-8000-000000000001";
      await runtime.database.transaction().execute(async (tx) => {
        await tx
          .insertInto("suppliers")
          .values({
            id: supplierId,
            name: "Ensayo de Google",
            name_normalized: "ensayo de google",
            donation_consent: "unknown",
          })
          .onConflict((conflict) => conflict.column("id").doNothing())
          .execute();
        await tx
          .insertInto("supplier_portal_links")
          .values({
            supplier_id: supplierId,
            email_normalized: recipients[0]!,
            firebase_uid: linked.uid,
            linked_at: new Date(),
          })
          .onConflict((conflict) => conflict.column("supplier_id").doNothing())
          .execute();
      });
      console.info(JSON.stringify({ event: "f09_google_review_fixture_ready" }));
    }
    if (process.argv.includes("--bootstrap")) {
      const email = process.env.F09_TEST_ADMIN_EMAIL?.trim();
      if (!email) throw new Error("F09_TEST_ADMIN_EMAIL_REQUIRED");
      await bootstrapFirstSocia({
        database: runtime.database,
        identity: new FirebaseAdminIdentityProvider(
          config.firebaseProjectId,
          undefined,
          f09LocalFirebaseCredential(config.firebaseProjectId),
        ),
        email,
      });
      console.info(JSON.stringify({ event: "f09_external_admin_ready" }));
    }
    if (process.argv.includes("--seed")) {
      const internalOperator = await runtime.database
        .selectFrom("staff_accounts")
        .select("id")
        .where("role", "=", "socia")
        .where("is_enabled", "=", true)
        .where("email_normalized", "not like", "%@synthetic.invalid")
        .executeTakeFirst();
      if (!internalOperator) throw new Error("F09_EXTERNAL_ADMIN_REQUIRED");
      await preparePortalFixture(
        runtime.database,
        new AdminSessionService(
          runtime.database,
          new FirebaseAdminIdentityProvider(config.firebaseProjectId),
          config.sessionCsrfSecret,
        ),
        new Date(),
      );
      console.info(JSON.stringify({ event: "f09_external_fixtures_ready" }));
    }
  } finally {
    await runtime.close();
  }
}

try {
  await prepare();
} catch (error) {
  const known = [
    "F09_EXTERNAL_TEST_REQUIRED",
    "F09_TEST_ADMIN_EMAIL_REQUIRED",
    "F09_EXTERNAL_ADMIN_REQUIRED",
    "F09_FULL_REVIEW_NO_FIXTURES",
    "F09_GOOGLE_REVIEW_ENV_REQUIRED",
    "F09_GOOGLE_REVIEW_ACCOUNTS_REQUIRED",
    "F09_GOOGLE_REVIEW_ACCOUNT_UNAVAILABLE",
  ];
  const reason =
    error instanceof HttpError
      ? error.code
      : error instanceof Error && known.includes(error.message)
        ? error.message
        : "F09_EXTERNAL_PREPARATION_FAILED";
  const code = (error as { code?: unknown } | null)?.code;
  console.error(
    JSON.stringify({
      event: reason,
      ...(typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code)
        ? { code }
        : {}),
    }),
  );
  process.exitCode = 1;
}
