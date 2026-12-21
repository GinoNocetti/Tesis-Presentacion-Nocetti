import { InvalidConfigurationError, loadConfig } from "./config.js";
import { createDatabase } from "./database/connection.js";
import { listPendingMigrations, runMigrations } from "./database/migrate.js";

async function main(): Promise<void> {
  let runtime: ReturnType<typeof createDatabase> | undefined;
  const checking = process.argv.includes("--check");
  try {
    const config = loadConfig();
    runtime = createDatabase(config);
    if (checking) {
      const pending = await listPendingMigrations(runtime);
      if (pending.length) {
        console.error(
          JSON.stringify({
            event: "migrations_pending",
            pending,
            message:
              "Aplicá las migraciones de la base UAT con npm run f03:uat:migrate antes de iniciar la API.",
          }),
        );
        process.exitCode = 1;
      } else {
        console.info(JSON.stringify({ event: "migrations_current" }));
      }
      return;
    }
    const applied = await runMigrations(runtime);
    console.info(
      JSON.stringify({
        event: "migrations_complete",
        appliedCount: applied.length,
        applied,
      }),
    );
  } catch (error) {
    if (error instanceof InvalidConfigurationError) {
      console.error(
        JSON.stringify({
          event: "configuration_invalid",
          fields: error.invalidFields,
        }),
      );
    } else {
      console.error(
        JSON.stringify({
          event: checking ? "migration_check_failed" : "migrations_failed",
          message: checking
            ? "No se pudo verificar el esquema de la base."
            : "No se pudo aplicar la migración.",
        }),
      );
    }
    process.exitCode = 1;
  } finally {
    await runtime?.close();
  }
}

await main();
