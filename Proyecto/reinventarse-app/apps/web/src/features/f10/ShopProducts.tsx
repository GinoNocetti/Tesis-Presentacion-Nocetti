import { useState } from "react";
import { Link } from "react-router";
import type { CatalogCard } from "@reinventarse/contracts";
import { itemUrl, money } from "./catalog-client.js";

export type Favorites = { codes: string[]; toggle: (code: string) => void };
export const discount = new Intl.NumberFormat("es-AR", {
  style: "percent",
  maximumFractionDigits: 2,
});

export function Heart({ active }: { readonly active: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="shop-heart"
      fill={active ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.6"
    >
      <path d="M12 20C9 17.5 3 13.5 3 8.6A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 9 1.6c0 4.9-6 8.9-9 11.4Z" />
    </svg>
  );
}

export function FavoriteButton({
  item,
  favorites,
  label = false,
}: {
  readonly item: { code: string; name: string };
  readonly favorites: Favorites;
  readonly label?: boolean;
}) {
  const isFavorite = favorites.codes.includes(item.code);
  const favoriteLabel = isFavorite ? "Guardada en favoritos" : "Guardar en favoritos";
  return (
    <button
      type="button"
      className={label ? "shop-favorite-label" : "shop-favorite"}
      aria-pressed={isFavorite}
      aria-label={label ? `${favoriteLabel} · ${item.name}` : `Favorito: ${item.name}`}
      title={label ? favoriteLabel : undefined}
      onClick={() => favorites.toggle(item.code)}
    >
      <Heart active={isFavorite} />
      {label && (
        <span>
          {favoriteLabel}
        </span>
      )}
    </button>
  );
}

export function Price({
  item,
}: {
  readonly item: Pick<
    CatalogCard,
    "basePriceCents" | "finalPriceCents" | "discountBasisPoints"
  >;
}) {
  return (
    <p className="shop-price">
      {item.discountBasisPoints > 0 && (
        <s>
          <span className="sr-only">Precio anterior </span>
          {money.format(item.basePriceCents / 100)}
        </s>
      )}
      <strong>
        <span className="sr-only">Precio final </span>
        {money.format(item.finalPriceCents / 100)}
      </strong>
    </p>
  );
}

export function Photo({
  src,
  alt,
  eager = false,
  width,
  height,
}: {
  readonly src: string;
  readonly alt: string;
  readonly eager?: boolean;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}) {
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <div className="shop-photo-failed">Foto temporalmente no disponible</div>
    );
  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

export function ProductCard({
  item,
  favorites,
  edge = false,
}: {
  readonly item: CatalogCard;
  readonly favorites: Favorites;
  readonly edge?: boolean;
}) {
  return (
    <li
      className="shop-card"
      data-code={item.code}
      inert={edge}
      aria-hidden={edge || undefined}
    >
      <Link to={itemUrl(item.code)} className="shop-card-link">
        <div className="shop-card-photo">
          <Photo
            key={item.photo.thumbnail}
            src={item.photo.thumbnail}
            alt=""
            width={item.photo.width}
            height={item.photo.height}
          />
          {item.discountBasisPoints > 0 && (
            <span className="shop-discount">
              −{discount.format(item.discountBasisPoints / 10000)}
            </span>
          )}
        </div>
        <div className="shop-card-copy">
          <h3>{item.name}</h3>
          <p className="shop-muted shop-card-size">
            {item.size && `Talle ${item.size}`}
          </p>
          <Price item={item} />
        </div>
      </Link>
      <FavoriteButton item={item} favorites={favorites} />
    </li>
  );
}

export function ProductGrid({
  items,
  favorites,
}: {
  readonly items: CatalogCard[];
  readonly favorites: Favorites;
}) {
  return (
    <ul className="shop-grid">
      {items.map((item) => (
        <ProductCard key={item.code} item={item} favorites={favorites} />
      ))}
    </ul>
  );
}
