import { InvalidConfigurationError, loadConfig } from "../config.js";
import { createDatabase } from "../database/connection.js";
import { verifyDatabaseConnection } from "../database/migrate.js";
import { processF03MediaOutbox } from "../modules/f03/application/media-cleanup.js";
import { InventoryService } from "../modules/f03/application/inventory-service.js";
import { createF03MediaStore } from "../modules/f03/infrastructure/create-media-store.js";

async function main(): Promise<void> {
  let runtime: ReturnType<typeof createDatabase> | undefined;
  try {
    const config = loadConfig();
    if (!["gcs", "supabase"].includes(config.f03MediaStorageMode)) {
      throw new Error("media_configuration_missing");
    }
    const mediaStore = createF03MediaStore(config);
    if (!mediaStore) throw new Error("media_configuration_missing");
    runtime = createDatabase(config);
    await verifyDatabaseConnection(runtime.pool);
    const outbox = await processF03MediaOutbox(runtime.database, mediaStore);
    const orphanedUploads = await new InventoryService(
      runtime.database,
      mediaStore,
    ).processExpiredUploadIntents();
    process.stdout.write(
      `${JSON.stringify({
        event: "f03_media_recovery_completed",
        deletedObjects: outbox.delivered,
        failedDeletions: outbox.failed,
        cleanedUploadIntents: orphanedUploads,
        checkedAt: new Date().toISOString(),
      })}\n`,
    );
  } catch (error) {
    if (error instanceof InvalidConfigurationError) {
      process.stderr.write(
        `${JSON.stringify({ event: "configuration_invalid", fields: error.invalidFields })}\n`,
      );
    } else {
      process.stderr.write(
        `${JSON.stringify({ event: "f03_media_recovery_failed", message: "No se pudo recuperar la limpieza de fotos privadas." })}\n`,
      );
    }
    process.exitCode = 1;
  } finally {
    await runtime?.close();
  }
}

await main();
