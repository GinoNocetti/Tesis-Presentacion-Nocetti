import { useEffect, useId, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router";
import type { CatalogFacets } from "@reinventarse/contracts";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { browse, shop } from "./catalog-client.js";
import { setFilters } from "./filters.js";
import { Heart } from "./ShopProducts.js";
import { ShopDialog } from "./ShopDialog.js";
import { cartPath } from "../f11/orders-client.js";

export function ShopHeader({
  facets,
  retry,
  favoriteCount,
  cartCount,
}: {
  readonly facets: CatalogFacets | undefined;
  readonly retry: (() => void) | undefined;
  readonly favoriteCount: number;
  readonly cartCount: number | undefined;
}) {
  const location = useLocation();
  const header = useRef<HTMLElement>(null);
  const disclosure = useRef<HTMLButtonElement | null>(null);
  const submenu = useRef<HTMLDivElement>(null);
  const keyboardOpen = useRef(false);
  const [compact, setCompact] = useState(() => window.scrollY > 32);
  const [panel, setPanel] = useState<{ id: string; location: string } | null>(
    null,
  );
  const panelId = useId();
  const menuId = useId();
  const [menuLocation, setMenuLocation] = useState<string | null>(null);
  const promotions = `${browse}?offers=yes`;
  const favorites = `${shop}/favoritos`;
  const closeMenu = () => setMenuLocation(null);
  const search = new URLSearchParams(
    location.pathname === browse ? location.search : "",
  );
  const current = search.get("category");
  const activeSubcategory = search.get("subcategory");
  const withoutCategory = setFilters(search, {
    category: null,
    subcategory: null,
  });
  const expanded = panel?.location === location.key ? panel.id : null;
  const opened = facets?.categories.find(
    (category) => category.id === expanded,
  );

  useEffect(() => {
    const update = () => setCompact(window.scrollY > 32);
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  useEffect(() => {
    if (!opened) return;
    if (keyboardOpen.current) submenu.current?.querySelector("a")?.focus();
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setPanel(null);
      disclosure.current?.focus();
    }
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !header.current?.contains(event.target)
      )
        setPanel(null);
    }
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
    };
  }, [opened]);

  function categoryLink(category: string, subcategory: string | null = null) {
    return `${browse}?${setFilters(search, { category, subcategory })}`;
  }

  return (
    <header className="shop-header" data-compact={compact} ref={header}>
      <div className="shop-width shop-header-primary">
        <button
          className="shop-mobile-trigger shop-icon-button"
          type="button"
          aria-label="Abrir menú de la tienda"
          aria-haspopup="dialog"
          onClick={() => setMenuLocation(location.key)}
        >
          <AdministrativeIconView name="menu" />
        </button>
        <Link to={shop} className="shop-brand" onClick={() => setPanel(null)}>
          Reinventarse
        </Link>
        <nav aria-label="Tienda">
          <NavLink to={shop} end onClick={() => setPanel(null)}>
            Inicio
          </NavLink>
          <Link
            to={promotions}
            aria-current={
              location.pathname === browse && search.has("offers") && !current
                ? "page"
                : undefined
            }
          >
            Promociones
          </Link>
          <NavLink
            to={favorites}
            className="shop-header-favorites"
            aria-label={`Favoritos (${favoriteCount})`}
            onClick={() => setPanel(null)}
          >
            <Heart active={false} />
            <span>Favoritos{favoriteCount ? ` (${favoriteCount})` : ""}</span>
            {favoriteCount > 0 && (
              <small aria-hidden="true">{favoriteCount}</small>
            )}
          </NavLink>
          {cartCount !== undefined && (
            <NavLink to={cartPath} className="shop-header-cart" aria-label={`Carrito (${cartCount})`}
              onClick={() => setPanel(null)}>
              <AdministrativeIconView name="cart" />
              <span>Carrito{cartCount > 0 && ` (${cartCount})`}</span>
              {cartCount > 0 && <small aria-hidden="true">{cartCount}</small>}
            </NavLink>
          )}
        </nav>
      </div>
      <nav className="shop-category-bar" aria-label="Categorías de la tienda">
        <div className="shop-width shop-category-scroll">
          <ul>
            <li>
              <Link
                to={browse}
                aria-current={
                  location.pathname === browse &&
                  !current &&
                  !search.has("offers")
                    ? "page"
                    : undefined
                }
                onClick={() => setPanel(null)}
              >
                Catálogo completo
              </Link>
            </li>
            {current && withoutCategory.size > 0 && (
              <li>
                <Link
                  to={`${browse}?${withoutCategory}`}
                  onClick={() => setPanel(null)}
                >
                  Todas las categorías
                </Link>
              </li>
            )}
            {facets?.categories.map((category) => (
              <li key={category.id} data-selected={current === category.id}>
                <Link
                  to={categoryLink(category.id)}
                  aria-current={
                    current === category.id && !activeSubcategory
                      ? "page"
                      : undefined
                  }
                  onClick={() => setPanel(null)}
                >
                  {category.name}
                </Link>
                {category.subcategories.length > 0 && (
                  <button
                    type="button"
                    className="shop-category-toggle"
                    aria-expanded={expanded === category.id}
                    aria-controls={
                      expanded === category.id ? panelId : undefined
                    }
                    aria-label={`Subcategorías de ${category.name}`}
                    onClick={(event) => {
                      disclosure.current = event.currentTarget;
                      keyboardOpen.current = event.detail === 0;
                      setPanel(
                        expanded === category.id
                          ? null
                          : { id: category.id, location: location.key },
                      );
                    }}
                  >
                    <svg
                      viewBox="0 0 16 16"
                      width="16"
                      height="16"
                      fill="none"
                      stroke="currentColor"
                      aria-hidden="true"
                    >
                      <path d="m4 6 4 4 4-4" />
                    </svg>
                  </button>
                )}
              </li>
            ))}
            {retry && (
              <li>
                <button
                  type="button"
                  className="shop-text-button shop-close-button"
                  onClick={retry}
                >
                  Reintentar categorías
                </button>
              </li>
            )}
          </ul>
        </div>
        {opened && (
          <div
            id={panelId}
            className="shop-category-panel"
            key={opened.id}
            ref={submenu}
          >
            <ul className="shop-width">
              <li>
                <Link
                  to={categoryLink(opened.id)}
                  onClick={() => setPanel(null)}
                >
                  Ver todo en {opened.name}
                </Link>
              </li>
              {opened.subcategories.map((subcategory) => (
                <li key={subcategory.id}>
                  <Link
                    to={categoryLink(opened.id, subcategory.id)}
                    aria-current={
                      activeSubcategory === subcategory.id ? "page" : undefined
                    }
                    onClick={() => setPanel(null)}
                  >
                    {subcategory.name}
                  </Link>
                </li>
              ))}
              <li>
                <button
                  type="button"
                  className="shop-text-button"
                  onClick={() => {
                    setPanel(null);
                    disclosure.current?.focus();
                  }}
                >
                  <AdministrativeIconView name="close" /> Cerrar subcategorías
                </button>
              </li>
            </ul>
          </div>
        )}
      </nav>
      <ShopDialog
        open={menuLocation === location.key}
        onClose={closeMenu}
        titleId={menuId}
        variant="menu"
      >
        <div className="shop-menu-heading">
          <h2 id={menuId}>Explorá la tienda</h2>
          <button
            type="button"
            className="shop-icon-button shop-close-button"
            data-initial-focus
            aria-label="Cerrar menú"
            onClick={closeMenu}
          >
            <AdministrativeIconView name="close" />
          </button>
        </div>
        <nav
          className="shop-menu-scroll"
          aria-label="Navegación móvil de la tienda"
        >
          <Link to={shop} onClick={closeMenu}>
            <AdministrativeIconView name="home" />
            Inicio
          </Link>
          <Link to={browse} onClick={closeMenu}>
            <AdministrativeIconView name="layers" />
            Catálogo completo
          </Link>
          <Link to={promotions} onClick={closeMenu}>
            <AdministrativeIconView name="tag" />
            Promociones
          </Link>
          <h3>Categorías</h3>
          {facets?.categories.map((category) =>
            category.subcategories.length ? (
              <details
                className="disclosure-motion shop-disclosure"
                key={category.id}
                name="shop-mobile-category"
                open={current === category.id}
              >
                <summary>{category.name}</summary>
                <Link to={categoryLink(category.id)} onClick={closeMenu}>
                  Ver todo en {category.name}
                </Link>
                {category.subcategories.map((subcategory) => (
                  <Link
                    key={subcategory.id}
                    to={categoryLink(category.id, subcategory.id)}
                    aria-current={
                      activeSubcategory === subcategory.id ? "page" : undefined
                    }
                    onClick={closeMenu}
                  >
                    {subcategory.name}
                  </Link>
                ))}
              </details>
            ) : (
              <Link
                key={category.id}
                to={categoryLink(category.id)}
                onClick={closeMenu}
              >
                {category.name}
              </Link>
            ),
          )}
          {retry && (
            <button type="button" onClick={retry}>
              Reintentar categorías
            </button>
          )}
          <Link
            className="shop-menu-favorites"
            to={favorites}
            onClick={closeMenu}
          >
            <Heart active={false} />
            Favoritos <span>{favoriteCount}</span>
          </Link>
        </nav>
      </ShopDialog>
    </header>
  );
}
