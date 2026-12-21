import type { FastifyInstance, FastifyRequest } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import sharp from "sharp";
import {
  catalogCode,
  catalogDetail,
  catalogFacets,
  catalogFavorites,
  catalogHome,
  catalogNavigation,
  catalogPage,
  catalogPublication,
  catalogQuery,
  MaxInventoryPhotos,
} from "@reinventarse/contracts";
import { HttpError } from "../../http/errors.js";
import { requireCsrf } from "../../http/request-integrity.js";
import { PricingService } from "../f03/application/pricing-service.js";
import type { F03HttpDependencies } from "../f03/http/routes.js";
import type { PrivateMediaStore } from "../f03/infrastructure/media-store.js";
import { hasCapability } from "../security/domain/capabilities.js";
import { CatalogService } from "./catalog-service.js";
import { CatalogGallery, galleryRevision } from "./gallery.js";
import type { NavigationSender } from "./navigation.js";
import {
  publicationInventory,
  publicationItem,
  setPublication,
} from "./publication.js";

const api = "/api/v1/catalog";
const admin = "/api/v1/catalog-management";
const uuid = Type.String({ format: "uuid" });
const codeParams = Type.Object(
  { code: catalogCode },
  { additionalProperties: false },
);
const photoParams = Type.Object(
  { code: catalogCode, id: uuid },
  { additionalProperties: false },
);
const imageQuery = Type.Object(
  { size: Type.Optional(Type.Literal("small")) },
  { additionalProperties: false },
);
const favoriteQuery = Type.Object(
  {
    codes: Type.String({
      minLength: 1,
      maxLength: 2000,
      pattern: "^[1-9][0-9]{0,18}(,[1-9][0-9]{0,18}){0,99}$",
    }),
  },
  { additionalProperties: false },
);
const inventoryQuery = Type.Object(
  {
    q: Type.Optional(Type.String({ maxLength: 120 })),
    page: Type.Optional(Type.String({ pattern: "^([1-9][0-9]{0,2}|1000)$" })),
    pageSize: Type.Optional(
      Type.Union([Type.Literal("10"), Type.Literal("25"), Type.Literal("50")]),
    ),
    status: Type.Optional(
      Type.Union([
        Type.Literal("published"),
        Type.Literal("unpublished"),
        Type.Literal("available"),
        Type.Literal("sold"),
        Type.Literal("returned"),
        Type.Literal("donated"),
      ]),
    ),
    photos: Type.Optional(
      Type.Union([Type.Literal("with"), Type.Literal("missing")]),
    ),
    category: Type.Optional(uuid),
    subcategory: Type.Optional(uuid),
    segment: Type.Optional(uuid),
    promotion: Type.Optional(
      Type.Union([Type.Literal("with"), Type.Literal("without")]),
    ),
  },
  { additionalProperties: false },
);
const itemParams = Type.Object({ id: uuid }, { additionalProperties: false });
const adminPhotoParams = Type.Object(
  { id: uuid, photoId: uuid },
  { additionalProperties: false },
);
const saveGallery = Type.Object(
  {
    expected: Type.String({ pattern: "^[0-9a-f]{64}$" }),
    photos: Type.Array(
      Type.Object(
        { photoId: Type.Optional(uuid), draftId: Type.Optional(uuid) },
        { additionalProperties: false },
      ),
      { maxItems: MaxInventoryPhotos },
    ),
  },
  { additionalProperties: false },
);
const discardDrafts = Type.Object(
  {
    ids: Type.Array(uuid, { maxItems: MaxInventoryPhotos, uniqueItems: true }),
  },
  { additionalProperties: false },
);

function requireCatalog(request: FastifyRequest) {
  const actor = request.adminSession?.actor;
  if (
    !actor ||
    !hasCapability(actor.role, actor.capabilities, "catalog.manage")
  )
    throw new HttpError(
      403,
      "CAPABILITY_REQUIRED",
      "Tu cuenta no tiene permiso para gestionar el catálogo.",
    );
  return actor.id;
}

const maxImageBytes = 10 * 1024 * 1024;

async function readPublicPhoto(
  store: PrivateMediaStore | null,
  key: string,
): Promise<Buffer> {
  try {
    if (!store) throw new Error("Media not configured");
    const source = await store.createReadUrl(
      key,
      new Date(Date.now() + 60_000),
    );
    const bufferPrefix = "data:image/jpeg;base64,";
    if (source.startsWith(bufferPrefix))
      return Buffer.from(source.slice(bufferPrefix.length), "base64");
    const response = await fetch(source, {
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error("Photo unavailable");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > maxImageBytes) {
          await reader.cancel();
          throw new Error("Photo too large");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, bytes);
  } catch {
    throw new HttpError(
      503,
      "CATALOG_PHOTO_UNAVAILABLE",
      "No pudimos cargar la foto. Intentá nuevamente.",
    );
  }
}

export function registerCatalogRoutes(
  app: FastifyInstance,
  deps: F03HttpDependencies,
  send?: NavigationSender,
) {
  const service = new CatalogService(deps.database, deps.clock);
  const pricing = new PricingService(deps.database);
  const gallery = new CatalogGallery(deps.database, deps.mediaStore);
  const publicRead = { isPublic: true };
  const privateWrite = (request: FastifyRequest) => {
    const id = requireCatalog(request);
    requireCsrf(request, deps.appOrigin);
    return id;
  };
  async function managementDetail(id: string) {
    const [entry, photos] = await Promise.all([
      publicationItem(deps.database, id),
      deps.database
        .selectFrom("inventory_photos")
        .select(["id", "object_key"])
        .where("inventory_item_id", "=", id)
        .orderBy("position", "asc")
        .orderBy("id")
        .execute(),
    ]);
    const expires = new Date(Date.now() + 5 * 60 * 1000);
    const quote = await pricing
      .quote(id, undefined, deps.clock?.())
      .catch((error: unknown) => {
        if (
          error instanceof HttpError &&
          error.code === "TARIFF_NOT_CONFIGURED"
        )
          return null;
        throw error;
      });
    return {
      ...entry,
      galleryRevision: galleryRevision(photos),
      quote: quote && {
        basePriceCents: quote.basePriceCents,
        finalPriceCents: quote.finalPriceCents,
        appliedCampaignName: quote.appliedCampaignName,
        discountBasisPoints: quote.discountBasisPoints,
      },
      photos: await Promise.all(
        photos.map(async (photo) => {
          const url = await deps.mediaStore
            ?.createReadUrl(photo.object_key, expires)
            .catch(() => null);
          return { id: photo.id, url: url ?? null };
        }),
      ),
    };
  }

  app.get(
    `${api}/home`,
    { config: publicRead, schema: { response: { 200: catalogHome } } },
    async () => service.home(),
  );
  app.get(
    `${api}/facets`,
    { config: publicRead, schema: { response: { 200: catalogFacets } } },
    async () => service.facets(),
  );
  app.get<{ Querystring: Static<typeof catalogQuery> }>(
    `${api}/items`,
    {
      config: publicRead,
      schema: { querystring: catalogQuery, response: { 200: catalogPage } },
    },
    async (request) => service.list(request.query),
  );
  app.get<{ Params: Static<typeof codeParams> }>(
    `${api}/items/:code`,
    {
      config: publicRead,
      schema: { params: codeParams, response: { 200: catalogDetail } },
    },
    async (request) => service.detail(request.params.code),
  );
  app.get<{ Querystring: Static<typeof favoriteQuery> }>(
    `${api}/favorites`,
    {
      config: publicRead,
      schema: {
        querystring: favoriteQuery,
        response: { 200: catalogFavorites },
      },
    },
    async (request) => ({
      items: await service.favorites([
        ...new Set(request.query.codes.split(",")),
      ]),
    }),
  );
  app.get<{
    Params: Static<typeof photoParams>;
    Querystring: Static<typeof imageQuery>;
  }>(
    `${api}/items/:code/photos/:id`,
    {
      config: {
        ...publicRead,
        rateLimit: { max: 240, timeWindow: "1 minute" },
      },
      schema: { params: photoParams, querystring: imageQuery },
    },
    async (request, reply) => {
      const { code, id } = request.params;
      const key = await service.mediaKey(code, id);
      const original = await readPublicPhoto(deps.mediaStore, key);
      const bytes =
        request.query.size === "small"
          ? await sharp(original, { limitInputPixels: 24_000_000 })
              .resize({
                width: 480,
                height: 540,
                fit: "inside",
                withoutEnlargement: true,
              })
              .jpeg({ quality: 78 })
              .toBuffer()
          : original;
      if ((await service.mediaKey(code, id)) !== key)
        throw new HttpError(
          404,
          "CATALOG_PHOTO_CHANGED",
          "La foto cambió. Actualizá la ficha.",
        );
      return reply
        .header("Cache-Control", "no-store")
        .type("image/jpeg")
        .send(bytes);
    },
  );

  app.post<{ Body: Static<typeof catalogNavigation> }>(
    `${api}/navigation`,
    {
      config: { ...publicRead, rateLimit: { max: 40, timeWindow: "1 minute" } },
      bodyLimit: 1024,
      schema: { body: catalogNavigation },
    },
    async (request, reply) => {
      if (request.headers.origin !== deps.appOrigin)
        throw new HttpError(
          403,
          "ORIGIN_REQUIRED",
          "No pudimos validar el origen de la solicitud.",
        );
      if (!send) return reply.code(204).send();
      const event =
        request.body.event === "visit"
          ? request.body
          : {
              event: "view" as const,
              clientId: request.body.clientId,
              itemId: await service.analyticsItemId(request.body.code),
            };
      if (!(await send(event))) {
        request.log.warn(
          { route: request.routeOptions.url },
          "catalog_navigation_delivery_unconfirmed",
        );
        return reply.code(502).send();
      }
      return reply.code(204).send();
    },
  );

  app.get<{ Querystring: Static<typeof inventoryQuery> }>(
    admin,
    { schema: { querystring: inventoryQuery } },
    async (request) => {
      requireCatalog(request);
      return publicationInventory(
        deps.database,
        request.query,
        Number(request.query.page ?? "1"),
        Number(request.query.pageSize ?? "25"),
        deps.clock?.() ?? new Date(),
      );
    },
  );
  app.get(`${admin}/facets`, async (request) => {
    requireCatalog(request);
    const [categories, subcategories, segments] = await Promise.all([
      deps.database
        .selectFrom("inventory_categories")
        .select(["id", "name"])
        .orderBy("name")
        .execute(),
      deps.database
        .selectFrom("inventory_subcategories")
        .select(["id", "name", "category_id as categoryId"])
        .orderBy("name")
        .execute(),
      deps.database
        .selectFrom("inventory_segments")
        .select(["id", "name"])
        .orderBy("name")
        .execute(),
    ]);
    return { categories, subcategories, segments };
  });
  app.get<{ Params: Static<typeof adminPhotoParams> }>(
    `${admin}/:id/photos/:photoId/thumbnail`,
    {
      config: { rateLimit: { max: 240, timeWindow: "1 minute" } },
      schema: { params: adminPhotoParams },
    },
    async (request, reply) => {
      requireCatalog(request);
      const photo = await deps.database
        .selectFrom("inventory_photos")
        .select("object_key")
        .where("inventory_item_id", "=", request.params.id)
        .where("id", "=", request.params.photoId)
        .executeTakeFirst();
      if (!photo)
        throw new HttpError(
          404,
          "CATALOG_PHOTO_NOT_FOUND",
          "No encontramos la foto.",
        );
      const bytes = await readPublicPhoto(deps.mediaStore, photo.object_key);
      const thumbnail = await sharp(bytes, { limitInputPixels: 24_000_000 })
        .resize({
          width: 128,
          height: 128,
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality: 75 })
        .toBuffer();
      return reply
        .header("Cache-Control", "no-store")
        .type("image/jpeg")
        .send(thumbnail);
    },
  );
  app.get<{ Params: Static<typeof itemParams> }>(
    `${admin}/:id`,
    { schema: { params: itemParams } },
    async (request) => {
      requireCatalog(request);
      return managementDetail(request.params.id);
    },
  );
  app.put<{
    Params: Static<typeof itemParams>;
    Body: Static<typeof catalogPublication>;
  }>(
    `${admin}/:id/publication`,
    { schema: { params: itemParams, body: catalogPublication } },
    async (request) =>
      setPublication(
        deps.database,
        request.params.id,
        request.body.published,
        request.body.expectedVersion,
        privateWrite(request),
        deps.clock?.() ?? new Date(),
      ),
  );
  app.post<{ Params: Static<typeof itemParams>; Body: Buffer }>(
    `${admin}/:id/photos/drafts`,
    {
      config: { rateLimit: { max: 12, timeWindow: "1 minute" } },
      bodyLimit: maxImageBytes,
      schema: { params: itemParams },
    },
    async (request) =>
      gallery.stage(
        request.params.id,
        privateWrite(request),
        request.body,
        request.headers["content-type"] ?? "",
      ),
  );
  app.post<{
    Params: Static<typeof itemParams>;
    Body: Static<typeof discardDrafts>;
  }>(
    `${admin}/:id/photos/drafts/discard`,
    { schema: { params: itemParams, body: discardDrafts } },
    async (request) => {
      await gallery.cleanup(
        request.params.id,
        privateWrite(request),
        request.body.ids,
      );
      return { success: true };
    },
  );
  app.put<{
    Params: Static<typeof itemParams>;
    Body: Static<typeof saveGallery>;
  }>(
    `${admin}/:id/gallery`,
    { schema: { params: itemParams, body: saveGallery } },
    async (request) => {
      await gallery.save(
        request.params.id,
        privateWrite(request),
        request.body.expected,
        request.body.photos,
      );
      return managementDetail(request.params.id);
    },
  );
}
