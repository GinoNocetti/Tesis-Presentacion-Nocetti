import { randomUUID, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "kysely";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseConfig } from "../../config.js";
import { createDatabase } from "../../database/connection.js";
import { runMigrations } from "../../database/migrate.js";
import { aggregateCash, aggregateObligations } from "./finance-reports.js";
import { EconomicService } from "../f04/application/economic-service.js";
import { SalesService } from "../f05/application/sales-service.js";
import { reportPeriod } from "./report-snapshot.js";
import {
  AdminSessionService,
  type StaffActor,
} from "../security/application/admin-session-service.js";
import {
  parseTransitionManifest,
  type TransitionManifest,
} from "./transition-manifest.js";
import {
  preflightTransition,
  publishTransitionLot,
  reconcileTransition,
} from "./transition.js";

const dbName = "reinventarse_f08_transition_test";
const restoredName = "reinventarse_f08_transition_restore";
const configured = process.env.F08_TEST_TRANSITION_DATABASE_URL;
const dockerName = process.env.F08_TEST_POSTGRES_CONTAINER;
const manifest = JSON.parse(
  readFileSync(
    new URL(
      "../../../../../scripts/fixtures/f08-transition.synthetic.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as TransitionManifest;

describe.skipIf(!configured)("F08 traslado y recuperación sintética", () => {
  const url = new URL(
    configured ?? `postgresql://reinventarse@127.0.0.1/${dbName}`,
  );
  if (
    url.hostname !== "127.0.0.1" ||
    url.pathname !== "/" + dbName ||
    url.username !== "reinventarse" ||
    url.search ||
    url.hash
  )
    throw new Error("El ensayo requiere la base local descartable indicada.");
  const connect = (value: URL) =>
    createDatabase(
      parseConfig({
        NODE_ENV: "test",
        DATABASE_URL: value.href,
        DATABASE_SSL_MODE: "disable",
      }),
    );
  const origin = connect(url);
  const db = origin.database;
  const plan = parseTransitionManifest(manifest);
  const identity = {
    verifyGoogleIdToken: async () => {
      throw new Error("Synthetic sessions only");
    },
    getUserByUid: async () => null,
    findGoogleUserByVerifiedEmail: async () => null,
  };
  const sessions = new AdminSessionService(
    db,
    identity,
    "transition-synthetic-session",
  );
  let operator: StaffActor;
  let limited: StaffActor;

  async function staff(role: "socia" | "empleada") {
    const id = randomUUID();
    const email = id + "@synthetic.invalid";
    await db
      .insertInto("staff_accounts")
      .values({
        id,
        firebase_uid: id,
        email,
        email_normalized: email,
        display_name: "Ensayo",
        role,
        capabilities: [],
        is_enabled: true,
      })
      .execute();
    const auth = await sessions.create(
      { uid: id, email, displayName: null, authTime: new Date() },
      new Date(),
    );
    return auth.session.actor;
  }

  beforeAll(async () => {
    const {
      rows: [state],
    } = await sql<{
      existing: boolean;
    }>`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS existing`.execute(
      db,
    );
    if (state?.existing) throw new Error("Usá una base nueva para el ensayo.");
    await runMigrations(origin);
    operator = await staff("socia");
    limited = await staff("empleada");
    await db
      .insertInto("price_tariffs")
      .values({
        label: "Ensayo",
        label_normalized: "ensayo",
        price_cents: 2400,
      })
      .execute();
  });
  afterAll(() => origin.close());

  it("valida la fuente, correspondencias, códigos y permisos sin publicar", async () => {
    const preview = await preflightTransition(db, plan);
    expect(preview).toMatchObject({
      batches: { completed: 0, total: 2 },
      inventory: 2,
      suppliers: 3,
      pendingBalances: 1,
      knownObligations: "8000.00",
      openingMoney: "12000.00",
    });
    const duplicate = structuredClone(manifest);
    duplicate.lots[1]!.garments[0]!.code = "100";
    expect(() => parseTransitionManifest(duplicate)).toThrow(
      /Referencia repetida/,
    );
    const ambiguous = structuredClone(manifest);
    ambiguous.lots[0]!.garments[0]!.supplierReference = "X";
    expect(() => parseTransitionManifest(ambiguous)).toThrow(/titular/);
    const missingTariff = structuredClone(manifest);
    missingTariff.lots[0]!.garments[0]!.tariffLabel = "Desconocido";
    await expect(
      preflightTransition(db, parseTransitionManifest(missingTariff)),
    ).rejects.toMatchObject({ code: "TRANSITION_TARIFF_MISSING" });
    await expect(
      publishTransitionLot(db, limited, plan, 1),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      publishTransitionLot(db, operator, plan, 2),
    ).rejects.toMatchObject({ code: "TRANSITION_LOT_OUT_OF_ORDER" });
    expect(
      await db.selectFrom("suppliers").select("id").execute(),
    ).toHaveLength(0);
    expect(
      await db.selectFrom("opening_fund").select("singleton_id").execute(),
    ).toHaveLength(0);
  });

  it("recupera una interrupción, deja pendientes explícitos y conserva próxima secuencia", async () => {
    expect(await publishTransitionLot(db, operator, plan, 1)).toEqual({
      lotNumber: 1,
      replayed: false,
    });
    expect(await reconcileTransition(db, plan)).toMatchObject({
      complete: false,
      suppliers: 1,
      garments: 1,
    });
    expect((await preflightTransition(db, plan)).batches).toEqual({
      completed: 1,
      total: 2,
    });
    const changed = structuredClone(manifest);
    changed.lots[1]!.suppliers[0]!.opening = "0.00";
    await expect(
      preflightTransition(db, parseTransitionManifest(changed)),
    ).rejects.toMatchObject({ code: "TRANSITION_SOURCE_CHANGED" });
    const retry = await Promise.all([
      publishTransitionLot(db, operator, plan, 2),
      publishTransitionLot(db, operator, plan, 2),
    ]);
    expect(retry.map((result) => result.replayed).sort()).toEqual([
      false,
      true,
    ]);
    const reconciled = await reconcileTransition(db, plan);
    expect(reconciled).toEqual({
      complete: true,
      suppliers: 3,
      garments: 2,
      knownObligations: "8000.00",
      pendingBalances: 1,
      pendingOperations: manifest.pendingOperations,
    });
    const stock = await db
      .selectFrom("inventory_items")
      .select(["code", "supplier_id", "received_on"])
      .orderBy("code")
      .execute();
    expect(stock.map(({ code }) => code)).toEqual(["100", "102"]);
    expect(stock[0]?.supplier_id).not.toBe(stock[1]?.supplier_id);
    expect(stock[0]?.received_on).toBeNull();
    expect(
      await db.selectFrom("economic_sales").select("id").execute(),
    ).toHaveLength(0);
    expect(
      await db.selectFrom("economic_cash_movements").select("id").execute(),
    ).toHaveLength(0);
    await expect(
      sql<{
        code: string;
      }>`SELECT nextval('inventory_item_code_seq')::text AS code`.execute(db),
    ).resolves.toMatchObject({ rows: [{ code: "103" }] });
    const first = reportPeriod({ unit: "month", date: "2026-11-01" });
    const cash = await aggregateCash(db, new Date(), { first }, {});
    expect(cash.position).toMatchObject({
      registered: "12000.00",
      knownObligations: "8000.00",
      eligible: "8000.00",
      waiting: "0.00",
      pendingAccounts: 1,
      afterObligations: null,
    });
  });

  it.skipIf(!dockerName)(
    "restaura base, objeto y bitácora sin reanudar tareas externas",
    async () => {
      if (!/^reinventarse-f08-synthetic(?:-[a-z0-9]+)?$/.test(dockerName!))
        throw new Error("Nombre de contenedor de ensayo inválido.");
      const reportedPort = execFileSync(
        "docker",
        ["port", dockerName!, "5432/tcp"],
        { encoding: "utf8" },
      ).trim();
      if (reportedPort !== "127.0.0.1:" + url.port)
        throw new Error("El respaldo requiere el contenedor local dedicado.");
      const fixture = await mkdtemp(
        join(tmpdir(), "reinventarse-f08-fixture-"),
      );
      const beforeObject = join(fixture, "original.jpg");
      const restoredObject = join(fixture, "restaurado.jpg");
      const jpeg = await sharp({
        create: { width: 4, height: 4, channels: 3, background: "#305c48" },
      })
        .jpeg()
        .toBuffer();
      await writeFile(beforeObject, jpeg, { flag: "wx" });
      const garment = await db
        .selectFrom("inventory_items")
        .select("id")
        .where("code", "=", "100")
        .executeTakeFirstOrThrow();
      await db
        .insertInto("inventory_photos")
        .values({
          id: randomUUID(),
          inventory_item_id: garment.id,
          object_key: `inventory/${garment.id}/fixture.jpg`,
          position: 1,
          content_type: "image/jpeg",
          byte_size: jpeg.byteLength,
          width: 4,
          height: 4,
          generation: null,
          created_at: new Date(),
        })
        .execute();
      const task = randomUUID();
      await db
        .insertInto("outbox_messages")
        .values({
          id: task,
          message_type: "inventory.media.cleanup.v1",
          payload: { synthetic: true },
          status: "pending",
          available_at: new Date(),
          lease_until: null,
          last_error_code: null,
          created_at: new Date(),
          delivered_at: null,
        })
        .execute();
      const backup = "/tmp/f08-transition-proof.dump";
      execFileSync("docker", [
        "exec",
        dockerName!,
        "pg_dump",
        "-U",
        "reinventarse",
        "-Fc",
        "-f",
        backup,
        dbName,
      ]);
      execFileSync("docker", [
        "exec",
        dockerName!,
        "createdb",
        "-U",
        "reinventarse",
        restoredName,
      ]);
      execFileSync("docker", [
        "exec",
        dockerName!,
        "pg_restore",
        "--exit-on-error",
        "-U",
        "reinventarse",
        "-d",
        restoredName,
        backup,
      ]);
      await copyFile(beforeObject, restoredObject);
      const restoredUrl = new URL(url);
      restoredUrl.pathname = "/" + restoredName;
      const restored = connect(restoredUrl);
      try {
        const tx = restored.database;
        expect(await reconcileTransition(tx, plan)).toMatchObject({
          complete: true,
          suppliers: 3,
          garments: 2,
        });
        expect(await publishTransitionLot(tx, operator, plan, 2)).toEqual({
          lotNumber: 2,
          replayed: true,
        });
        const photo = await tx
          .selectFrom("inventory_photos")
          .select(["inventory_item_id", "byte_size", "object_key"])
          .executeTakeFirstOrThrow();
        expect(photo).toEqual({
          inventory_item_id: garment.id,
          byte_size: jpeg.byteLength,
          object_key: `inventory/${garment.id}/fixture.jpg`,
        });
        const digest = (value: Buffer) =>
          createHash("sha256").update(value).digest("hex");
        expect(digest(await readFile(restoredObject))).toBe(
          digest(await readFile(beforeObject)),
        );
        expect(
          await tx
            .selectFrom("outbox_messages")
            .select(["status", "attempt_count"])
            .where("id", "=", task)
            .executeTakeFirst(),
        ).toEqual({ status: "pending", attempt_count: 0 });

        const pending = await tx
          .selectFrom("opening_balance_entries")
          .select("supplier_id")
          .where("amount", "is", null)
          .executeTakeFirstOrThrow();
        await new EconomicService(tx).recordOpeningBalances(
          operator,
          randomUUID(),
          {
            sourceKey: "f08-confirmacion-pendiente-ensayo",
            entries: [
              {
                supplierId: pending.supplier_id,
                sourceReference: "B-confirmado",
                amount: "0.00",
              },
            ],
          },
        );
        const at = new Date();
        const first = reportPeriod({ unit: "month", date: "2026-11-01" });
        expect(
          (await aggregateCash(tx, at, { first }, {})).position,
        ).toMatchObject({
          registered: "12000.00",
          knownObligations: "8000.00",
          eligible: "8000.00",
          afterObligations: "4000.00",
        });
        expect((await aggregateObligations(tx, at)).total.buyingPower).toBe(
          "8000.00",
        );

        expect(manifest.pendingOperations).toContainEqual({
          reference: "P-01",
          kind: "sale",
        });
        const saleService = new SalesService(tx);
        const key = randomUUID();
        await expect(saleService.attempt(operator, key)).rejects.toMatchObject({
          statusCode: 404,
        });
        const request = {
          codes: ["100"],
          funding: { kind: "external" as const },
        };
        const quote = await saleService.quote(operator, request);
        const command = {
          ...request,
          revision: quote.revision,
          external: { amount: quote.external, method: "cash" as const },
        };
        const registered = await saleService.confirm(operator, key, command);
        expect(await saleService.confirm(operator, key, command)).toEqual(
          registered,
        );
        expect(
          new Date(registered.registeredAt).getTime(),
        ).toBeGreaterThanOrEqual(at.getTime());
        expect(new Date(registered.registeredAt).getTime()).toBeGreaterThan(
          plan.cutoff.getTime(),
        );
        expect(
          await tx.selectFrom("economic_sales").select("id").execute(),
        ).toHaveLength(1);
        expect(
          await tx.selectFrom("economic_cash_movements").select("id").execute(),
        ).toHaveLength(1);
        expect(
          await tx
            .selectFrom("outbox_messages")
            .select(["status", "attempt_count"])
            .where("message_type", "=", "analytics.sale-confirmed.v1")
            .execute(),
        ).toEqual([{ status: "pending", attempt_count: 0 }]);
      } finally {
        await restored.close();
      }
    },
  );
});
