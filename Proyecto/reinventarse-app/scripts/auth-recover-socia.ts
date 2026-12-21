import { loadConfig } from "../apps/api/src/config.js";
import { createDatabase } from "../apps/api/src/database/connection.js";
import { verifyDatabaseConnection } from "../apps/api/src/database/migrate.js";
import { recoverDisabledSociaAccess } from "../apps/api/src/modules/security/application/recover-socia-access.js";
import { FirebaseAdminIdentityProvider } from "../apps/api/src/modules/security/infrastructure/firebase-identity.js";

const projectId = "reinventarse---demo";
const approvalPhrase = "I_HAVE_VERIFIED_IDENTITY_AND_OWNER_APPROVAL";

async function main(): Promise<void> {
  if (process.env.F02_RECOVERY_CONFIRM_PROJECT_ID !== projectId) {
    throw new Error(
      "F02_RECOVERY_CONFIRM_PROJECT_ID must match the demo project.",
    );
  }
  if (process.env.F02_RECOVERY_APPROVAL !== approvalPhrase) {
    throw new Error(
      "F02_RECOVERY_APPROVAL is required for this offline operation.",
    );
  }
  const email = process.env.F02_RECOVERY_EMAIL?.trim();
  if (!email || email.length > 320 || !email.includes("@")) {
    throw new Error(
      "Provide F02_RECOVERY_EMAIL for the previously linked Socia.",
    );
  }
  const config = loadConfig();
  if (config.firebaseProjectId !== projectId) {
    throw new Error("The Firebase project is not the F02 demo project.");
  }

  const database = createDatabase(config);
  try {
    await verifyDatabaseConnection(database.pool);
    await recoverDisabledSociaAccess({
      database: database.database,
      identity: new FirebaseAdminIdentityProvider(projectId),
      email,
    });
    process.stdout.write(
      "La cuenta Socia vinculada fue rehabilitada y sus sesiones anteriores revocadas.\n",
    );
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error &&
    [
      "F02_RECOVERY_CONFIRM_PROJECT_ID must match the demo project.",
      "F02_RECOVERY_APPROVAL is required for this offline operation.",
      "Provide F02_RECOVERY_EMAIL for the previously linked Socia.",
      "The Firebase project is not the F02 demo project.",
    ].includes(error.message)
      ? error.message
      : "No se pudo recuperar el acceso. Verificá identidad, aprobación del responsable y conexión sin compartir credenciales.";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
