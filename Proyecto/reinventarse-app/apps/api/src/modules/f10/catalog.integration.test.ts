import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import type {
  CatalogDetail,
  CatalogFacets,
  CatalogFavorites,
  CatalogHome,
  CatalogPage,
  InventoryItem,
} from "@reinventarse/contracts";
import { buildApp } from "../../app/build-app.js";
import { parseConfig } from "../../config.js";
import { createDatabase } from "../../database/connection.js";
import { requireLocalIntegrationDatabaseUrl } from "../../database/integration-url.js";
import { runMigrations } from "../../database/migrate.js";
import { InventoryService } from "../f03/application/inventory-service.js";
import { PricingService } from "../f03/application/pricing-service.js";
import { SupplierService } from "../f03/application/supplier-service.js";
import { DevelopmentMemoryMediaStore } from "../f03/infrastructure/development-memory-media-store.js";
import { AdminSessionService } from "../security/application/admin-session-service.js";
import type { FirebaseIdentityProvider } from "../security/application/identity-provider.js";
import type { NavigationEvent } from "./navigation.js";
import { CatalogService } from "./catalog-service.js";

const runtime = createDatabase(
  parseConfig({
    NODE_ENV: "test",
    DATABASE_URL: requireLocalIntegrationDatabaseUrl(
      process.env.TEST_DATABASE_URL,
    ),
    DATABASE_SSL_MODE: "disable",
  }),
);
const db = runtime.database;
const at = new Date("2026-12-07T15:00:00.000Z");
const origin = "http://127.0.0.1:5173";
const secret = "f10-test-synthetic-session-secret-no-external-provider";
const suffix = randomUUID().slice(0, 12);
const label = `Etiqueta interna ${suffix}`;
const segmentName = `Unisex ${suffix}`;
const box = new DevelopmentMemoryMediaStore();
const inv = new InventoryService(db, box);
const pricing = new PricingService(db);
const sent: NavigationEvent[] = [];
const actorIds: string[] = [];
const items: InventoryItem[] = [];
const campaignIds: string[] = [];
const identity: FirebaseIdentityProvider = {
  async verifyGoogleIdToken() {
    throw new Error("Synthetic only");
  },
  async getUserByUid() {
    return null;
  },
  async findGoogleUserByVerifiedEmail() {
    return null;
  },
};
const sessionService = new AdminSessionService(db, identity, secret);
let app: Awaited<ReturnType<typeof buildApp>>;
let supplier: string, category: string, subcategory: string, segment: string;
let editor: Awaited<ReturnType<typeof staff>>,
  manager: Awaited<ReturnType<typeof staff>>,
  viewer: Awaited<ReturnType<typeof staff>>;
let image: Buffer;
const servicePath = "/api/v1/catalog";
const admin = "/api/v1/catalog-management";

async function staff(role: "socia" | "empleada", capabilities: string[]) {
  const id = randomUUID();
  const email = `${id}@synthetic.invalid`;
  actorIds.push(id);
  await db
    .insertInto("staff_accounts")
    .values({
      id,
      firebase_uid: id,
      email,
      email_normalized: email,
      role,
      capabilities,
      is_enabled: true,
    })
    .execute();
  const now = new Date();
  return sessionService.create(
    { uid: id, email, displayName: null, authTime: now },
    now,
  );
}

function headers(who = editor) {
  return {
    cookie: `rv_session=${who.token}`,
    origin,
    "x-csrf-token": who.session.csrfToken,
    "idempotency-key": randomUUID(),
  };
}
function publication(
  item: InventoryItem,
  published = true,
  who = editor,
  version = item.version,
) {
  return app.inject({
    method: "PUT",
    url: `${admin}/${item.id}/publication`,
    headers: headers(who),
    payload: { published, expectedVersion: version },
  });
}
async function garment(name: string, photo = true, optional = true) {
  const item = await inv.create(
    {
      supplierId: supplier,
      categoryId: category,
      subcategoryId: subcategory,
      segmentId: segment,
      productName: name,
      tariffLabel: label,
      color: "Rojo",
      ...(optional ? { brand: "Marca ficticia", size: "M" } : {}),
    },
    manager.session.actor.id,
    randomUUID(),
    at,
  );
  items.push(item);
  if (photo)
    await inv.addPhoto(item.id, image, "image/jpeg", manager.session.actor.id);
  return item;
}
async function get<T>(path: string) {
  const result = await app.inject(`${servicePath}${path}`);
  expect(result.statusCode, result.body).toBe(200);
  return result.json<T>();
}
async function priceCampaign(
  name: string,
  basis: number,
  start: string,
  end: string,
  scope: "segment" | "category",
) {
  const row = await pricing.createCampaign(
    {
      name,
      scope,
      ...(scope === "category"
        ? { categoryId: category }
        : { segmentId: segment }),
      percentBasisPoints: basis,
      startsOn: start,
      endsOn: end,
    },
    at,
  );
  campaignIds.push(row.id);
}

beforeAll(async () => {
  await runMigrations(runtime);
  [editor, manager, viewer] = await Promise.all([
    staff("empleada", ["catalog.manage"]),
    staff("socia", []),
    staff("empleada", ["inventory.manage"]),
  ]);
  supplier = (
    await new SupplierService(db).create(
      { name: "Nombre privado F10", email: "privado@synthetic.invalid" },
      manager.session.actor.id,
      randomUUID(),
      at,
    )
  ).id;
  category = (
    await inv.createClassification(
      "category",
      `Calzado ${suffix}`,
      undefined,
      at,
    )
  ).id;
  subcategory = (
    await inv.createClassification(
      "subcategory",
      `Zapatillas ${suffix}`,
      category,
      at,
    )
  ).id;
  segment = (
    await inv.createClassification("segment", segmentName, undefined, at)
  ).id;
  await pricing.upsertTariff({ label, priceCents: 10005 }, at);
  await priceCampaign(
    "Promoción vencida",
    7000,
    "2026-12-04",
    "2026-12-07",
    "category",
  );
  await priceCampaign(
    "Promoción vigente",
    2000,
    "2026-12-07",
    "2026-12-09",
    "category",
  );
  await priceCampaign(
    "Menor promoción vigente",
    1250,
    "2026-12-01",
    "2026-12-09",
    "segment",
  );
  image = await sharp({
    create: { width: 800, height: 720, channels: 3, background: "#847968" },
  })
    .jpeg()
    .toBuffer();
});

// An independent HTTP server gives each case a fresh rate-limit window.
beforeEach(async () => {
  app = await buildApp({
    config: parseConfig({
      NODE_ENV: "test",
      DATABASE_URL: runtime.pool.options.connectionString,
    }),
    loggerEnabled: false,
    checkDatabase: async () => {},
    security: {
      database: db,
      identity,
      appOrigin: origin,
      csrfSecret: secret,
      production: false,
      firebaseWebApiKey: "",
      firebaseWebAppId: "",
    },
    f03: {
      database: db,
      mediaStore: box,
      appOrigin: origin,
      clock: () => at,
    },
    catalogNavigation: async (event) => {
      sent.push(event);
      return true;
    },
  });
});

afterEach(async () => {
  await app?.close();
});

afterAll(async () => {
  await app?.close();
  if (items.length) {
    const ids = items.map((item) => item.id);
    await db
      .deleteFrom("inventory_media_upload_intents")
      .where("inventory_item_id", "in", ids)
      .execute();
    await db
      .deleteFrom("inventory_photos")
      .where("inventory_item_id", "in", ids)
      .execute();
    await db
      .deleteFrom("inventory_item_history")
      .where("inventory_item_id", "in", ids)
      .execute();
    await db.deleteFrom("inventory_items").where("id", "in", ids).execute();
  }
  if (campaignIds.length)
    await db
      .deleteFrom("price_campaigns")
      .where("id", "in", campaignIds)
      .execute();
  if (subcategory)
    await db
      .deleteFrom("inventory_subcategories")
      .where("id", "=", subcategory)
      .execute();
  if (category)
    await db
      .deleteFrom("inventory_categories")
      .where("id", "=", category)
      .execute();
  if (segment)
    await db
      .deleteFrom("inventory_segments")
      .where("id", "=", segment)
      .execute();
  await db
    .deleteFrom("price_tariffs")
    .where("label_normalized", "=", label.toLowerCase())
    .execute();
  if (actorIds.length) {
    await db
      .deleteFrom("f03_request_deduplication")
      .where("actor_staff_id", "in", actorIds)
      .execute();
    await db
      .deleteFrom("admin_sessions")
      .where("staff_id", "in", actorIds)
      .execute();
    await db
      .deleteFrom("supplier_history")
      .where("actor_staff_id", "in", actorIds)
      .execute();
  }
  if (supplier)
    await db.deleteFrom("suppliers").where("id", "=", supplier).execute();
  if (actorIds.length)
    await db.deleteFrom("staff_accounts").where("id", "in", actorIds).execute();
  await runtime.close();
});

describe("F10 catálogo con PostgreSQL", () => {
  it("refinamiento F10 expone la promoción aplicada y ordena solo prendas relacionadas publicadas", async () => {
    const subject = await garment("Prenda original");
    const sameSubcategory = await garment("Misma subcategoría");
    const sameCategory = await garment("Misma categoría");
    const sameSegment = await garment("Mismo segmento");
    const hidden = await garment("Coincidencia sin publicar");
    await db
      .updateTable("inventory_items")
      .set({ subcategory_id: null })
      .where("id", "=", sameCategory.id)
      .execute();
    await db
      .updateTable("inventory_items")
      .set({ category_id: null, subcategory_id: null })
      .where("id", "=", sameSegment.id)
      .execute();
    const published = [subject, sameSubcategory, sameCategory, sameSegment];
    try {
      for (const item of published)
        expect((await publication(item)).statusCode).toBe(200);
      const detail = await get<CatalogDetail>(`/items/${subject.code}`);
      expect(detail.promotionName).toBe("Promoción vigente");
      expect(detail.finalPriceCents).toBe(
        (await pricing.quote(subject.id, undefined, at)).finalPriceCents,
      );
      expect(detail.related.map((item) => item.code)).toEqual([
        sameSubcategory.code,
        sameCategory.code,
        sameSegment.code,
      ]);
      expect(detail.related.map((item) => item.code)).not.toContain(
        hidden.code,
      );
      const unrelated = await db
        .updateTable("inventory_items")
        .set({ category_id: null, subcategory_id: null, segment_id: null })
        .where("id", "=", subject.id)
        .executeTakeFirst();
      expect(unrelated.numUpdatedRows).toBe(1n);
      const withoutMatch = await get<CatalogDetail>(`/items/${subject.code}`);
      expect(withoutMatch.promotionName).toBeNull();
      expect(withoutMatch.related).toEqual([]);
    } finally {
      await db
        .updateTable("inventory_items")
        .set({ catalog_published: false })
        .where(
          "id",
          "in",
          published.map((item) => item.id),
        )
        .execute();
    }
  });

  it("comprueba permiso, CSRF, precio, foto y proyección pública explícita", async () => {
    const missing = await garment("Sin foto", false);
    const item = await garment("Zapatilla pública", true, false);
    expect((await publication(item, true, viewer)).statusCode).toBe(403);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: `${admin}/${item.id}/publication`,
          headers: { ...headers(), origin: "https://otro.invalid" },
          payload: { published: true, expectedVersion: 1 },
        })
      ).statusCode,
    ).toBe(403);
    expect((await publication(missing)).json().error.code).toBe(
      "CATALOG_PHOTO_REQUIRED",
    );
    const path = `${admin}/${missing.id}`;
    const initial = await app.inject({ url: path, headers: headers() });
    const stage = () =>
      app.inject({
        method: "POST",
        url: `${path}/photos/drafts`,
        headers: { ...headers(), "content-type": "image/jpeg" },
        payload: image,
      });
    const save = (
      expected: string,
      photo: { photoId?: string; draftId: string },
    ) =>
      app.inject({
        method: "PUT",
        url: `${path}/gallery`,
        headers: headers(),
        payload: { expected, photos: [photo] },
      });
    const prepared = await stage();
    expect(prepared.statusCode, prepared.body).toBe(200);
    const upload = await save(initial.json().galleryRevision, {
      draftId: prepared.json().id,
    });
    expect(upload.statusCode, upload.body).toBe(200);
    const uploaded = upload.json<{ photos: { id: string }[] }>().photos[0]!;
    const privateThumbnail = `${admin}/${missing.id}/photos/${uploaded.id}/thumbnail`;
    expect(
      (await app.inject({ url: privateThumbnail, headers: headers(viewer) }))
        .statusCode,
    ).toBe(403);
    const internalPhoto = await app.inject({
      url: privateThumbnail,
      headers: headers(),
    });
    expect(internalPhoto.statusCode).toBe(200);
    expect((await sharp(internalPhoto.rawPayload).metadata()).width).toBe(128);
    const second = await stage();
    expect(second.statusCode, second.body).toBe(200);
    const replacement = await save(upload.json().galleryRevision, {
      photoId: uploaded.id,
      draftId: second.json().id,
    });
    expect(replacement.statusCode, replacement.body).toBe(200);
    expect(replacement.json().photos[0].id).toBe(uploaded.id);
    expect(
      (await app.inject(`${servicePath}/items/${item.code}`)).statusCode,
    ).toBe(404);
    const published = await publication(item);
    expect(published.statusCode, published.body).toBe(200);
    expect(
      (await app.inject({ url: `${admin}/${item.id}`, headers: headers() }))
        .body,
    ).not.toContain("Nombre privado F10");
    expect(
      (
        await app.inject({
          url: `/api/v1/inventory/${item.id}`,
          headers: headers(),
        })
      ).statusCode,
    ).toBe(403);
    const detail = await get<CatalogDetail>(`/items/${item.code}`);
    expect(detail).toMatchObject({
      code: item.code,
      brand: null,
      size: null,
      color: "Rojo",
      discountBasisPoints: 2000,
      finalPriceCents: 8004,
    });
    expect(JSON.stringify(detail)).not.toMatch(
      /proveedor|privado|intern[ao]|saldo|histori|inventory|object.key|\bsupplier/i,
    );
    const quote = await pricing.quote(item.id, undefined, at);
    expect(detail.finalPriceCents).toBe(quote.finalPriceCents);
    const media = await app.inject(detail.photos[0]!.thumbnail);
    expect(media.statusCode, media.body).toBe(200);
    expect(media.headers["cache-control"]).toBe("no-store");
    expect(media.headers.location).toBeUndefined();
    expect((await sharp(media.rawPayload).metadata()).width).toBe(480);
    await inv.update(
      item.id,
      { expectedVersion: published.json().version, size: "41" },
      manager.session.actor.id,
      at,
    );
    expect((await get<CatalogDetail>(`/items/${item.code}`)).size).toBe("41");
    const heldTariff = await pricing.listTariffs();
    expect(heldTariff.some((row) => row.label === label)).toBe(true);
  });

  it("pagina globalmente, busca fuera de la primera tanda, filtra precio y organiza clasificaciones", async () => {
    const hidden = await garment("Oculta Búsqueda", true);
    let oldest: InventoryItem | undefined;
    for (let i = 0; i < 54; i++) {
      const item = await garment(
        i === 0 ? "Bloque F10 Pieza Única Escondida" : `Bloque F10 Prenda ${i}`,
      );
      oldest ??= item;
      expect((await publication(item)).statusCode).toBe(200);
    }
    const filter = `q=Bloque+F10&category=${category}&subcategory=${subcategory}&segment=${segment}&color=rojo&min=8004&max=8004&offers=yes`;
    const first = await get<CatalogPage>(`/items?${filter}&sort=price-asc`);
    expect(first.items).toHaveLength(50);
    expect(first.total).toBe(54);
    expect(first.next).toBeTruthy();
    expect(
      first.items.every(
        (item) => item.code !== oldest?.code && item.finalPriceCents === 8004,
      ),
    ).toBe(true);
    const second = await get<CatalogPage>(
      `/items?${filter}&sort=price-asc&after=${first.next}`,
    );
    expect(
      new Set([...first.items, ...second.items].map((item) => item.code)).size,
    ).toBe(54);
    expect(second.total).toBe(first.total);
    expect(second.next).toBeNull();
    const status = await app.inject({
      url: `${admin}?status=unpublished&photos=with&q=Oculta&pageSize=10`,
      headers: headers(),
    });
    expect(status.statusCode, status.body).toBe(200);
    expect(status.json()).toMatchObject({
      total: 1,
      items: [{ code: hidden.code }],
    });
    expect(status.json().counts.published).toBeGreaterThanOrEqual(54);
    expect(status.json().counts.promoted).toBeGreaterThanOrEqual(54);
    expect(
      (
        await app.inject({
          url: `${admin}?q=Bloque+F10&promotion=with&category=${category}&pageSize=25`,
          headers: headers(),
        })
      ).json().total,
    ).toBe(54);
    expect(
      (await get<CatalogPage>("/items?q=unica+escondida")).items[0]?.code,
    ).toBe(oldest?.code);
    expect((await get<CatalogPage>(`/items?q=${hidden.code}`)).items).toEqual(
      [],
    );
    expect((await get<CatalogPage>(`/items?${filter}&size=XXL`)).items).toEqual(
      [],
    );
    expect(
      (await app.inject(`${servicePath}/items?min=2&max=1`)).statusCode,
    ).toBe(400);
    expect(
      (await app.inject(`${servicePath}/items?after=invalid`)).statusCode,
    ).toBe(400);
    expect(
      (await app.inject(`${servicePath}/items?unknown=1`)).statusCode,
    ).toBe(400);
    const facets = await get<CatalogFacets>("/facets");
    expect(
      facets.categories.find((choice) => choice.id === category)
        ?.subcategories[0]?.id,
    ).toBe(subcategory);
    expect(facets.colors).toContain("Rojo");
    expect(facets.colors).not.toContain(label);
    const home = await get<CatalogHome>("/home");
    expect(home.offers.every((item) => item.discountBasisPoints === 2000)).toBe(
      true,
    );
    expect(
      home.sections.find((section) => section.subcategory?.id === subcategory)
        ?.items.length,
    ).toBeGreaterThan(0);
    const expired = await new CatalogService(
      db,
      () => new Date("2026-12-10T15:00:00.000Z"),
    ).home();
    expect(expired.offers).toEqual([]);
    expect(expired.latest[0]?.finalPriceCents).toBe(10005);
  });

  it("serializa publicación y eliminación; reemplaza y rechaza quitar la última por ambos caminos", async () => {
    const item = await garment("Carrera publicación y foto");
    const photo = (await inv.get(item.id)).photos[0]!;
    const [publish, drop] = await Promise.allSettled([
      publication(item),
      inv.removePhoto(item.id, photo.id, manager.session.actor.id),
    ]);
    const info = await app.inject({
      url: `${admin}/${item.id}`,
      headers: headers(),
    });
    const state = info.json<{
      version: number;
      published: boolean;
      photoCount: number;
    }>();
    expect(
      state.published ? state.photoCount > 0 : state.photoCount === 0,
    ).toBe(true);
    expect(publish.status).toBe("fulfilled");
    if (!state.published) {
      expect(drop.status).toBe("fulfilled");
      await inv.addPhoto(
        item.id,
        image,
        "image/jpeg",
        manager.session.actor.id,
      );
      expect(
        (await publication(item, true, editor, state.version)).statusCode,
      ).toBe(200);
    } else expect(drop.status).toBe("rejected");
    const before = (await inv.get(item.id)).photos[0]!;
    await inv.addPhoto(item.id, image, "image/jpeg", manager.session.actor.id);
    await inv.replacePhoto(
      item.id,
      before.id,
      image,
      "image/jpeg",
      manager.session.actor.id,
    );
    await inv.removePhoto(item.id, before.id, manager.session.actor.id);
    const last = (await inv.get(item.id)).photos[0]!;
    await expect(
      inv.removePhoto(item.id, last.id, manager.session.actor.id),
    ).rejects.toMatchObject({ code: "CATALOG_LAST_PHOTO_REQUIRED" });
    const currentGallery = await app.inject({
      url: `${admin}/${item.id}`,
      headers: headers(),
    });
    const changes = await app.inject({
      method: "PUT",
      url: `${admin}/${item.id}/gallery`,
      headers: headers(),
      payload: { expected: currentGallery.json().galleryRevision, photos: [] },
    });
    expect(changes.json().error.code).toBe("CATALOG_LAST_PHOTO_REQUIRED");
    const current = await inv.get(item.id);
    const media = (await get<CatalogDetail>(`/items/${item.code}`)).photos[0]!;
    expect(
      (await publication(item, false, editor, current.item.version)).statusCode,
    ).toBe(200);
    expect((await app.inject(media.url)).statusCode).toBe(404);
    await inv.removePhoto(item.id, last.id, manager.session.actor.id);
    const removed = await inv.get(item.id);
    expect(
      (await publication(item, true, editor, removed.item.version)).json().error
        .code,
    ).toBe("CATALOG_PHOTO_REQUIRED");
    expect(
      (await get<CatalogFavorites>(`/favorites?codes=${item.code}`)).items,
    ).toEqual([]);
  });

  it("confirma la galería completa, mantiene el borrador privado y protege la última foto", async () => {
    const item = await garment("Galería con borrador");
    expect((await publication(item)).statusCode).toBe(200);
    const path = `${admin}/${item.id}`;
    const getDetail = async () =>
      (await app.inject({ url: path, headers: headers() })).json<{
        galleryRevision: string;
        photos: { id: string }[];
      }>();
    const stage = () =>
      app.inject({
        method: "POST",
        url: `${path}/photos/drafts`,
        headers: { ...headers(), "content-type": "image/jpeg" },
        payload: image,
      });
    const commit = (
      expected: string,
      photos: { photoId?: string; draftId?: string }[],
      who = editor,
    ) =>
      app.inject({
        method: "PUT",
        url: `${path}/gallery`,
        headers: headers(who),
        payload: { expected, photos },
      });
    const initial = await getDetail();
    const original = initial.photos[0]!.id;
    const draft = await stage();
    expect(draft.statusCode, draft.body).toBe(200);
    const first = draft.json<{ id: string }>().id;
    const nextDraft = await stage();
    expect(nextDraft.statusCode, nextDraft.body).toBe(200);
    const second = nextDraft.json<{ id: string }>().id;
    expect(
      (await app.inject(`${servicePath}/items/${item.code}/photos/${first}`))
        .statusCode,
    ).toBe(404);
    expect(await getDetail()).toMatchObject({
      galleryRevision: initial.galleryRevision,
      photos: [{ id: original }],
    });
    expect((await commit(initial.galleryRevision, [])).json().error.code).toBe(
      "CATALOG_LAST_PHOTO_REQUIRED",
    );
    expect(
      (
        await commit(initial.galleryRevision, [
          { draftId: first },
          { draftId: randomUUID() },
        ])
      ).json().error.code,
    ).toBe("PHOTO_DRAFT_EXPIRED");
    expect(
      (
        await commit(initial.galleryRevision, [{ draftId: first }], manager)
      ).json().error.code,
    ).toBe("PHOTO_DRAFT_EXPIRED");
    expect(
      (
        await commit(
          initial.galleryRevision,
          Array.from({ length: 11 }, () => ({ draftId: randomUUID() })),
        )
      ).statusCode,
    ).toBe(400);
    expect((await getDetail()).galleryRevision).toBe(initial.galleryRevision);
    const saved = await commit(initial.galleryRevision, [
      { draftId: second },
      { photoId: original, draftId: first },
    ]);
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await getDetail()).photos.map(({ id }) => id)).toEqual([
      second,
      original,
    ]);
    expect(
      (await get<CatalogDetail>(`/items/${item.code}`)).photos[0]?.url,
    ).toContain(second);
    expect(
      (await commit(initial.galleryRevision, [{ photoId: original }])).json()
        .error.code,
    ).toBe("PHOTO_CHANGES_CONFLICT");
    const candidate = await stage();
    expect(candidate.statusCode, candidate.body).toBe(200);
    const discarded = candidate.json<{ id: string }>().id;
    expect(
      (
        await app.inject({
          method: "POST",
          url: `${path}/photos/drafts/discard`,
          headers: headers(),
          payload: { ids: [discarded] },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await db
          .selectFrom("inventory_media_upload_intents")
          .select("status")
          .where("id", "=", discarded)
          .executeTakeFirst()
      )?.status,
    ).toBe("cleaned");
    expect((await getDetail()).photos.map(({ id }) => id)).toEqual([
      second,
      original,
    ]);
    const revision = (await getDetail()).galleryRevision;
    expect((await commit(revision, [{ photoId: original }])).statusCode).toBe(
      200,
    );
    expect(
      (await app.inject(`${servicePath}/items/${item.code}/photos/${second}`))
        .statusCode,
    ).toBe(404);
  });

  it("retira oferta por devolución concurrente y mantiene la URL indistinguible de una inexistente", async () => {
    const item = await garment("Prenda para devolver");
    await Promise.allSettled([
      publication(item),
      inv.transition(
        item.id,
        "returned",
        "Ensayo de devolución",
        manager.session.actor.id,
        randomUUID(),
        at,
      ),
    ]);
    const closed = await inv.get(item.id);
    expect(closed.item.status).toBe("returned");
    const response = await app.inject(`${servicePath}/items/${item.code}`);
    expect(response.statusCode).toBe(404);
    const absent = await app.inject(`${servicePath}/items/9999999999999999999`);
    expect(response.json().error).toEqual(absent.json().error);
    expect(
      (await get<CatalogFavorites>(`/favorites?codes=${item.code}`)).items,
    ).toEqual([]);
  });

  it("mide solo eventos permitidos y resuelve internamente el UUID que espera F08", async () => {
    const item = await garment("Prenda para analítica");
    expect((await publication(item)).statusCode).toBe(200);
    const clientId = randomUUID();
    const post = (payload: object, source = origin) =>
      app.inject({
        method: "POST",
        url: `${servicePath}/navigation`,
        headers: { origin: source },
        payload,
      });
    expect(
      (
        await post({
          event: "visit",
          clientId,
          email: "privado@synthetic.invalid",
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await post({ event: "visit", clientId }, "https://otro.invalid"))
        .statusCode,
    ).toBe(403);
    expect((await post({ event: "visit", clientId })).statusCode).toBe(204);
    expect(
      (await post({ event: "view", clientId, code: item.code })).statusCode,
    ).toBe(204);
    expect(sent).toEqual([
      { event: "visit", clientId },
      { event: "view", clientId, itemId: item.id },
    ]);
  });
});
