import { loadConfig } from "../apps/api/src/config.js";
import { createDatabase } from "../apps/api/src/database/connection.js";
import { verifyDatabaseConnection } from "../apps/api/src/database/migrate.js";
import { bootstrapFirstSocia } from "../apps/api/src/modules/security/application/bootstrap-first-socia.js";
import { FirebaseAdminIdentityProvider } from "../apps/api/src/modules/security/infrastructure/firebase-identity.js";

const projectId = "reinventarse---demo";

async function main(): Promise<void> {
  if (process.env.F02_BOOTSTRAP_CONFIRM_PROJECT_ID !== projectId) {
    throw new Error(
      "F02_BOOTSTRAP_CONFIRM_PROJECT_ID must match the demo project.",
    );
  }
  const email = process.env.F02_BOOTSTRAP_EMAIL?.trim();
  if (!email || email.length > 320 || !email.includes("@")) {
    throw new Error("Provide F02_BOOTSTRAP_EMAIL for the designated Socia.");
  }
  const config = loadConfig();
  if (config.firebaseProjectId !== projectId) {
    throw new Error("The Firebase project is not the F02 demo project.");
  }
  const database = createDatabase(config);
  try {
    await verifyDatabaseConnection(database.pool);
    await bootstrapFirstSocia({
      database: database.database,
      identity: new FirebaseAdminIdentityProvider(projectId),
      email,
    });
    process.stdout.write(
      "La primera cuenta Socia quedó configurada en la demo.\n",
    );
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error &&
    [
      "F02_BOOTSTRAP_CONFIRM_PROJECT_ID must match the demo project.",
      "Provide F02_BOOTSTRAP_EMAIL for the designated Socia.",
      "The Firebase project is not the F02 demo project.",
    ].includes(error.message)
      ? error.message
      : "No se pudo configurar el acceso inicial. Verificá la conexión y los permisos sin compartir credenciales.";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
