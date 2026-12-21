import { InvalidConfigurationError, loadConfig } from "../config.js";
import { createDatabase } from "../database/connection.js";
import { recoverExpiredOutboxLeases } from "../database/outbox/recovery.js";
import { verifyDatabaseConnection } from "../database/migrate.js";

async function main(): Promise<void> {
  let runtime: ReturnType<typeof createDatabase> | undefined;
  try {
    const config = loadConfig();
    runtime = createDatabase(config);
    await verifyDatabaseConnection(runtime.pool);
    const recoveredCount = await recoverExpiredOutboxLeases(runtime.database);
    process.stdout.write(
      `${JSON.stringify({
        event: "outbox_expired_leases_recovered",
        recoveredCount,
        checkedAt: new Date().toISOString(),
      })}\n`,
    );
  } catch (error) {
    if (error instanceof InvalidConfigurationError) {
      process.stderr.write(
        `${JSON.stringify({
          event: "configuration_invalid",
          fields: error.invalidFields,
        })}\n`,
      );
    } else {
      process.stderr.write(
        `${JSON.stringify({
          event: "outbox_recovery_failed",
          message: "No se pudo recuperar el outbox técnico.",
        })}\n`,
      );
    }
    process.exitCode = 1;
  } finally {
    await runtime?.close();
  }
}

await main();
