import { readFile, stat } from "node:fs/promises";
import { createDatabase } from "../database/connection.js";
import { loadF08TransitionConfig, parseConfig } from "../config.js";
import { HttpError } from "../http/errors.js";
import { parseTransitionManifest } from "../modules/f08/transition-manifest.js";
import {
  preflightTransition,
  publishTransitionLot,
  reconcileTransition,
} from "../modules/f08/transition.js";
import { OPENING_BALANCES_CAPABILITY } from "@reinventarse/contracts";
import { revalidateStaff } from "../modules/f04/application/economic-service.js";
import { hashOpaqueToken } from "../modules/security/domain/session.js";

async function main() {
  const [action, manifestFile, approvedFingerprint, through, ...extra] =
    process.argv.slice(2);
  if (
    !manifestFile ||
    extra.length ||
    !["dry-run", "apply", "verify"].includes(action ?? "") ||
    (action === "apply"
      ? !approvedFingerprint
      : approvedFingerprint !== undefined)
  )
    throw new Error(
      "Uso: f08-transition.ts dry-run|verify MANIFIESTO, o apply MANIFIESTO HUELLA [HASTA_LOTE].",
    );
  if ((await stat(manifestFile)).size > 8 * 1024 * 1024)
    throw new Error("El manifiesto supera el tamaño permitido.");
  const plan = parseTransitionManifest(
    JSON.parse(await readFile(manifestFile, "utf8")),
  );
  const config = loadF08TransitionConfig();
  if ((await stat(config.sessionFile)).size > 512)
    throw new Error("Archivo de sesión inválido.");
  const token = (await readFile(config.sessionFile, "utf8")).trim();
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(token))
    throw new Error("Archivo de sesión inválido.");
  const signature = hashOpaqueToken(token);
  const runtime = createDatabase(
    parseConfig({
      NODE_ENV: "test",
      DATABASE_URL: config.url,
      DATABASE_SSL_MODE: "disable",
    }),
  );
  try {
    const db = runtime.database;
    const actor = await db.transaction().execute(async (transaction) => {
      const found = await transaction
        .selectFrom("admin_sessions")
        .select("staff_id")
        .where("session_token_hash", "=", signature)
        .executeTakeFirst();
      if (!found)
        throw new HttpError(
          401,
          "TRANSITION_SESSION_REQUIRED",
          "Se requiere una sesión sintética vigente.",
        );
      const authenticated = { id: found.staff_id, sessionTokenHash: signature };
      await revalidateStaff(
        transaction,
        authenticated,
        OPENING_BALANCES_CAPABILITY,
        new Date(),
      );
      return authenticated;
    });
    if (action === "verify") {
      console.log(JSON.stringify(await reconcileTransition(db, plan), null, 2));
      return;
    }
    const preview = await preflightTransition(db, plan);
    if (action === "dry-run") {
      console.log(JSON.stringify(preview, null, 2));
      return;
    }
    if (plan.fingerprint !== approvedFingerprint)
      throw new HttpError(
        409,
        "TRANSITION_FINGERPRINT",
        "La huella no coincide con la simulación.",
      );
    const limit =
      through === undefined ? preview.batches.total : Number(through);
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > preview.batches.total
    )
      throw new HttpError(
        400,
        "TRANSITION_LOT",
        "El límite de lote es inválido.",
      );
    for (let index = preview.batches.completed + 1; index <= limit; index++)
      await publishTransitionLot(db, actor, plan, index);
    console.log(JSON.stringify(await reconcileTransition(db, plan), null, 2));
  } finally {
    await runtime.close();
  }
}

await main().catch((error: unknown) => {
  console.error(
    error instanceof HttpError
      ? error.message
      : "La operación no se completó. Revisá el manifiesto y el entorno sintético.",
  );
  process.exitCode = 1;
});
