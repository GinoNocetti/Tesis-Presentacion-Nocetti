import { Type, type Static } from "@sinclair/typebox";

export const catalogCode = Type.String({ pattern: "^[1-9][0-9]{0,18}$" });
const text = Type.String({ minLength: 1, maxLength: 120 });
const uuid = Type.String({ format: "uuid" });
const cents = Type.Integer({ minimum: 0, maximum: 2147483647 });
const choice = Type.Object({ id: uuid, name: text });
const nullable = <T extends ReturnType<typeof Type.String>>(schema: T) =>
  Type.Union([schema, Type.Null()]);

export const catalogQuery = Type.Object(
  {
    q: Type.Optional(text),
    category: Type.Optional(uuid),
    subcategory: Type.Optional(uuid),
    segment: Type.Optional(uuid),
    color: Type.Optional(text),
    size: Type.Optional(text),
    min: Type.Optional(Type.String({ pattern: "^[0-9]{1,10}$" })),
    max: Type.Optional(Type.String({ pattern: "^[0-9]{1,10}$" })),
    offers: Type.Optional(Type.Literal("yes")),
    sort: Type.Optional(
      Type.Union([
        Type.Literal("new"),
        Type.Literal("price-asc"),
        Type.Literal("price-desc"),
      ]),
    ),
    after: Type.Optional(
      Type.String({ pattern: "^[A-Za-z0-9_-]+$", maxLength: 160 }),
    ),
  },
  { additionalProperties: false },
);
export type CatalogQuery = Static<typeof catalogQuery>;

const photo = Type.Object({
  url: Type.String(),
  thumbnail: Type.String(),
  width: Type.Integer(),
  height: Type.Integer(),
});
const itemFields = {
  code: catalogCode,
  name: Type.String({ minLength: 1, maxLength: 160 }),
  category: Type.Union([choice, Type.Null()]),
  subcategory: Type.Union([choice, Type.Null()]),
  segment: Type.Union([choice, Type.Null()]),
  color: nullable(text),
  size: nullable(text),
  brand: nullable(text),
  basePriceCents: cents,
  finalPriceCents: cents,
  discountBasisPoints: Type.Integer(),
};
export const catalogCard = Type.Object({ ...itemFields, photo });
const card = catalogCard;
export const catalogDetail = Type.Object({
  ...itemFields,
  promotionName: nullable(text),
  photos: Type.Array(photo),
  related: Type.Array(card),
});
export const catalogPage = Type.Object({
  items: Type.Array(card),
  total: Type.Integer({ minimum: 0 }),
  next: Type.Union([Type.String(), Type.Null()]),
});
export const catalogHome = Type.Object({
  latest: Type.Array(card),
  offers: Type.Array(card),
  sections: Type.Array(
    Type.Object({
      category: choice,
      subcategory: Type.Union([choice, Type.Null()]),
      items: Type.Array(card),
    }),
  ),
});
export const catalogFacets = Type.Object({
  categories: Type.Array(
    Type.Object({ ...choice.properties, subcategories: Type.Array(choice) }),
  ),
  segments: Type.Array(choice),
  colors: Type.Array(text),
  sizes: Type.Array(text),
});
export const catalogFavorites = Type.Object({ items: Type.Array(card) });
export const catalogNavigation = Type.Union([
  Type.Object(
    { event: Type.Literal("visit"), clientId: uuid },
    { additionalProperties: false },
  ),
  Type.Object(
    { event: Type.Literal("view"), clientId: uuid, code: catalogCode },
    { additionalProperties: false },
  ),
]);
export const catalogPublication = Type.Object(
  {
    published: Type.Boolean(),
    expectedVersion: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false },
);

export type CatalogCard = Static<typeof card>;
export type CatalogDetail = Static<typeof catalogDetail>;
export type CatalogPage = Static<typeof catalogPage>;
export type CatalogHome = Static<typeof catalogHome>;
export type CatalogFacets = Static<typeof catalogFacets>;
export type CatalogFavorites = Static<typeof catalogFavorites>;
export type CatalogNavigation = Static<typeof catalogNavigation>;
export const MaxInventoryPhotos = 10;
