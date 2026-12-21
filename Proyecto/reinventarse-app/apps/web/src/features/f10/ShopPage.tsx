import { useEffect, useRef, useState, type ReactNode } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  Link,
  Route,
  Routes,
  useLocation,
  useNavigationType,
  useParams,
  useSearchParams,
} from "react-router";
import type {
  CatalogDetail,
  CatalogFacets,
  CatalogFavorites,
  CatalogHome,
  CatalogPage,
} from "@reinventarse/contracts";
import { ApiClientError } from "../../shared/api-client.js";
import {
  browse,
  catalogGet,
  favoriteKey,
  itemUrl,
  loadFavorites,
  shop,
  track,
  validCode,
} from "./catalog-client.js";
import { useFeedback } from "../../shared/ui/Feedback.js";
import { CatalogFeedback } from "../../shared/ui/CatalogFeedback.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { ShopIcon } from "./ShopIcon.js";
import { FilterDrawer } from "./FilterDrawer.js";
import { CatalogSearch, useCatalogSearch } from "./CatalogSearch.js";
import { filtersFrom, setFilters } from "./filters.js";
import { ShopHeader } from "./ShopHeader.js";
import { ShopFooter, SupplierSection } from "./ShopInformation.js";
import { ShopGallery } from "./ShopGallery.js";
import { ShopCarousel } from "./ShopCarousel.js";
import { AddToCart, CartPage } from "../f11/CartPage.js";
import { ConfirmOrderPage } from "../f11/PublicOrders.js";
import { cartPath } from "../f11/orders-client.js";
import { CartContext, useCartState } from "../f11/cart-state.js";
import {
  discount,
  FavoriteButton,
  Photo,
  Price,
  ProductGrid,
  type Favorites,
} from "./ShopProducts.js";
import "./shop.css";

function ShopState({
  children,
  retry,
}: {
  readonly children: ReactNode;
  readonly retry?: () => void;
}) {
  return (
    <div className="shop-state" role={retry ? "alert" : "status"}>
      <p>{children}</p>
      {retry && (
        <button type="button" onClick={retry}>
          Reintentar
        </button>
      )}
    </div>
  );
}

function homeSectionHref(category: string, subcategory?: string) {
  const search = new URLSearchParams({ category });
  if (subcategory) search.set("subcategory", subcategory);
  return `${browse}?${search}`;
}

function Home({ favorites }: { readonly favorites: Favorites }) {
  const query = useQuery({
    queryKey: ["shop", "home"],
    queryFn: ({ signal }) => catalogGet<CatalogHome>("/home", signal),
    staleTime: 0,
  });
  const home = query.data;
  return (
    <>
      <section className="shop-intro">
        <div className="shop-intro-copy">
          <h1>Indumentaria de segunda mano</h1>
          <p>Encontrá prendas y calzado de Reinventarse.</p>
          <Link to={browse} className="shop-button">
            Ver catálogo completo
          </Link>
        </div>
        {home?.latest.length ? (
          <div className="shop-intro-photos" aria-hidden="true">
            {home.latest.slice(0, 2).map((item) => (
              <div key={item.code}>
                <Photo
                  src={item.photo.thumbnail}
                  alt=""
                  width={item.photo.width}
                  height={item.photo.height}
                  eager
                />
              </div>
            ))}
          </div>
        ) : null}
      </section>
      {query.isPending && <ShopState>Cargando novedades…</ShopState>}
      {query.isError && (
        <ShopState retry={() => void query.refetch()}>
          No pudimos cargar las novedades.
        </ShopState>
      )}
      {!query.isError && home && (
        <>
          {home.latest.length ? (
            <section className="shop-section" aria-labelledby="shop-latest">
              <div className="shop-section-heading">
                <h2 id="shop-latest">Últimos ingresos</h2>
                <Link to={browse}>Ver catálogo completo</Link>
              </div>
              <ShopCarousel
                title="Últimos ingresos"
                items={home.latest}
                favorites={favorites}
              />
            </section>
          ) : (
            <ShopState>
              Pronto vas a encontrar novedades en la tienda.
            </ShopState>
          )}
          {home.offers.length > 0 && (
            <section className="shop-section" aria-labelledby="shop-offers">
              <div className="shop-section-heading">
                <h2 id="shop-offers">Promociones vigentes</h2>
                <Link to={`${browse}?offers=yes`}>Ver todas las ofertas</Link>
              </div>
              <ShopCarousel
                title="Promociones vigentes"
                items={home.offers}
                favorites={favorites}
              />
            </section>
          )}
          {home.sections.map(({ category, subcategory, items }) => (
            <section
              className="shop-section"
              key={subcategory?.id ?? category.id}
            >
              <div className="shop-section-heading">
                <h2>Novedades en {subcategory?.name ?? category.name}</h2>
                <Link to={homeSectionHref(category.id, subcategory?.id)}>
                  Ver {subcategory?.name ?? category.name}
                </Link>
              </div>
              <ShopCarousel
                title={`Novedades en ${subcategory?.name ?? category.name}`}
                items={items}
                favorites={favorites}
              />
            </section>
          ))}
        </>
      )}
      <SupplierSection />
    </>
  );
}

function Browse({
  favorites,
  facets,
}: {
  readonly favorites: Favorites;
  readonly facets: CatalogFacets | undefined;
}) {
  const [search, setSearch] = useSearchParams();
  const params = filtersFrom(search).toString();
  const [filterOpen, setFilterOpen] = useState(false);
  function updateFilters(changes: Record<string, string | null>) {
    const next = setFilters(search, changes);
    if (filtersFrom(next).toString() !== params)
      setSearch(next, { replace: true });
  }
  const catalogSearch = useCatalogSearch(search.get("q") ?? "", (q) =>
    updateFilters({ q }),
  );
  const results = useInfiniteQuery({
    queryKey: ["shop", "catalog", params],
    initialPageParam: "",
    queryFn: ({ signal, pageParam }) => {
      const search = new URLSearchParams(params);
      if (pageParam) search.set("after", pageParam);
      return catalogGet<CatalogPage>(`/items?${search}`, signal);
    },
    getNextPageParam: (page) => page.next ?? undefined,
    staleTime: 0,
  });
  const items = [
    ...new Map(
      results.data?.pages.flatMap((page) =>
        page.items.map((item) => [item.code, item] as const),
      ),
    ).values(),
  ];
  const category = facets?.categories.find(
    (entry) => entry.id === search.get("category"),
  );
  const subcategory = category?.subcategories.find(
    (entry) => entry.id === search.get("subcategory"),
  );
  const activeFilters = [
    "color",
    "size",
    "segment",
    "min",
    "max",
    "offers",
    "sort",
  ].filter((name) => search.has(name) && search.get(name) !== "new").length;
  const total = results.data?.pages[0]?.total;
  const count =
    total === undefined
      ? undefined
      : `${total} ${total === 1 ? "prenda encontrada" : "prendas encontradas"}`;
  const term = search.get("q")?.trim();
  return (
    <>
      <div className="shop-catalog-heading">
        <div>
          <h1>
            {term
              ? `Resultados para «${term}»`
              : (subcategory?.name ??
                category?.name ??
                (search.has("offers") ? "Promociones" : "Catálogo"))}
          </h1>
          {count && (
            <p role="status">
              {count}
              {results.hasNextPage && ` · ${items.length} prendas cargadas`}
            </p>
          )}
        </div>
        <div className="shop-catalog-tools">
          <div className="shop-quick-search">
            <CatalogSearch
              {...catalogSearch}
              label="Buscar prendas"
              placeholder="Buscá una prenda"
            />
          </div>
          <button
            type="button"
            className="shop-filter-trigger"
            aria-label="Filtrar y ordenar"
            aria-haspopup="dialog"
            onClick={() => setFilterOpen(true)}
          >
            <ShopIcon name="filters" />
            <span>Filtrar y ordenar</span>
            {activeFilters > 0 && ` (${activeFilters})`}
          </button>
        </div>
      </div>
      <FilterDrawer
        open={filterOpen}
        search={search}
        facets={facets}
        results={count}
        onClose={() => setFilterOpen(false)}
        catalogSearch={catalogSearch}
        onChange={updateFilters}
      />
      <section
        aria-label="Resultados"
        aria-busy={results.isPending || results.isFetchingNextPage}
      >
        {results.isPending ? (
          <ShopState>Buscando prendas…</ShopState>
        ) : results.isError && !results.isFetchNextPageError ? (
          <ShopState retry={() => void results.refetch()}>
            {results.error instanceof ApiClientError
              ? results.error.message
              : "No pudimos cargar el catálogo."}
          </ShopState>
        ) : items.length ? (
          <>
            <ProductGrid items={items} favorites={favorites} />
          </>
        ) : (
          <ShopState>
            No encontramos prendas para esta búsqueda. Probá con otros filtros.
          </ShopState>
        )}
        {results.isFetchNextPageError && (
          <p className="shop-error" role="alert">
            No pudimos cargar más prendas. Intentá nuevamente.
          </p>
        )}
        {results.hasNextPage && (
          <button
            type="button"
            className="shop-more"
            disabled={results.isFetchingNextPage}
            onClick={() => void results.fetchNextPage()}
          >
            {results.isFetchingNextPage ? "Cargando…" : "Cargar más prendas"}
          </button>
        )}
      </section>
    </>
  );
}

function DetailActions({
  code,
  name,
  favorites,
}: {
  readonly code: string;
  readonly name: string;
  readonly favorites: Favorites;
}) {
  const { notify } = useFeedback();
  const url = new URL(itemUrl(code), window.location.origin).href;
  const [status, setStatus] = useState("");
  const [manual, setManual] = useState(false);
  const manualField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (manual) manualField.current?.select();
  }, [manual]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus("");
      notify({
        kind: "info",
        dismissible: false,
        recentOnly: true,
        title: "¡Enlace copiado!",
        message: "Ya podés compartirlo.",
      });
      setManual(false);
    } catch {
      setStatus(
        "No pudimos copiarlo automáticamente. Seleccioná y copiá el enlace.",
      );
      setManual(true);
    }
  }
  async function share() {
    if (typeof navigator.share !== "function") {
      setStatus("Usá este enlace para compartir la prenda.");
      setManual(true);
      return;
    }
    try {
      await navigator.share({ url, title: "Reinventarse" });
      setStatus("");
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        await copy();
    }
  }
  return (
    <div className="shop-share">
      <div className="shop-detail-actions">
        <AddToCart code={code} name={name} />
        <FavoriteButton item={{ code, name }} favorites={favorites} label />
        <button
          className="shop-action-share"
          type="button"
          aria-label="Compartir"
          title="Compartir"
          onClick={() => void share()}
        >
          <ShopIcon name="share" />
          <span>Compartir</span>
        </button>
        <button
          className="shop-action-copy"
          type="button"
          aria-label="Copiar enlace directo"
          title="Copiar enlace directo"
          onClick={() => void copy()}
        >
          <ShopIcon name="link" />
          <span>Copiar enlace directo</span>
        </button>
      </div>
      <p role="status">{status}</p>
      {manual && (
        <label>
          Enlace directo
          <input
            ref={manualField}
            value={url}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      )}
    </div>
  );
}

function Detail({
  favorites,
  onView,
}: {
  readonly favorites: Favorites;
  readonly onView: (code: string) => void;
}) {
  const code = useParams().code ?? "";
  const result = useQuery({
    queryKey: ["shop", "detail", code],
    enabled: validCode(code),
    queryFn: ({ signal }) =>
      catalogGet<CatalogDetail>(`/items/${code}`, signal),
    retry: false,
    staleTime: 0,
  });
  const item = result.data;
  const availableCode =
    result.isSuccess && !result.isFetching ? item?.code : undefined;
  useEffect(() => {
    if (availableCode) onView(availableCode);
  }, [availableCode, onView]);
  const unavailable =
    !validCode(code) ||
    (result.error instanceof ApiClientError && result.error.status === 404);
  if (unavailable)
    return (
      <section className="shop-unavailable">
        <AdministrativeIconView name="tag" />
        <h1>Prenda no disponible</h1>
        <p>
          Esta prenda ya no está disponible. En el catálogo podés descubrir
          otras prendas de Reinventarse.
        </p>
        {favorites.codes.includes(code) && (
          <button type="button" onClick={() => favorites.toggle(code)}>
            Quitar de favoritos
          </button>
        )}
        <Link className="shop-button" to={browse}>
          Explorar el catálogo
        </Link>
      </section>
    );
  if (result.isPending || result.isFetching)
    return <ShopState>Cargando prenda…</ShopState>;
  if (result.isError || !item)
    return (
      <ShopState retry={() => void result.refetch()}>
        No pudimos cargar la prenda.
      </ShopState>
    );
  return (
    <>
      <article className="shop-detail">
        <ShopGallery name={item.name} photos={item.photos} />
        <div className="shop-detail-copy">
          {item.category && (
            <Link to={homeSectionHref(item.category.id, item.subcategory?.id)}>
              {item.subcategory?.name ?? item.category.name}
            </Link>
          )}
          <h1>{item.name}</h1>
          {item.discountBasisPoints > 0 && (
            <p className="shop-offer-label">
              {item.promotionName && <strong>{item.promotionName}</strong>}
              <span>
                {discount.format(item.discountBasisPoints / 10000)} de descuento
              </span>
            </p>
          )}
          <Price item={item} />
          <dl>
            {[
              ["Talle", item.size],
              ["Color", item.color],
              ["Marca", item.brand],
              ["Segmento", item.segment?.name],
            ].map(
              ([label, value]) =>
                value && (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ),
            )}
          </dl>
          <DetailActions
            key={code}
            code={code}
            name={item.name}
            favorites={favorites}
          />
        </div>
      </article>
      {item.related?.length > 0 && (
        <section className="shop-section" aria-labelledby="shop-related">
          <div className="shop-section-heading">
            <h2 id="shop-related">También te puede interesar</h2>
          </div>
          <ShopCarousel
            title="También te puede interesar"
            items={item.related}
            favorites={favorites}
          />
        </section>
      )}
    </>
  );
}

function FavoriteList({ favorites }: { readonly favorites: Favorites }) {
  const { codes } = favorites;
  const result = useQuery({
    queryKey: ["shop", "favorites", codes],
    enabled: codes.length > 0,
    queryFn: ({ signal }) =>
      catalogGet<CatalogFavorites>(
        `/favorites?codes=${codes.join(",")}`,
        signal,
      ),
    staleTime: 0,
  });
  const items = result.data?.items ?? [];
  const missing = codes.filter(
    (code) => !items.some((item) => item.code === code),
  );
  return (
    <>
      <h1>Favoritos</h1>
      {!codes.length ? (
        <ShopState>
          Todavía no guardaste prendas.{" "}
          <Link to={browse}>Explorar el catálogo</Link>
        </ShopState>
      ) : result.isPending || result.isFetching ? (
        <ShopState>Comprobando tus favoritos…</ShopState>
      ) : result.isError ? (
        <ShopState retry={() => void result.refetch()}>
          No pudimos consultar la disponibilidad.
        </ShopState>
      ) : (
        <>
          <ProductGrid items={items} favorites={favorites} />
          {missing.length > 0 && (
            <section className="shop-section">
              <h2>Prendas que ya no están disponibles</h2>
              <ul className="shop-favorite-missing">
                {missing.map((code) => (
                  <li key={code}>
                    <span>Prenda guardada</span>{" "}
                    <button
                      type="button"
                      aria-label={`Quitar favorito guardado ${code}`}
                      onClick={() => favorites.toggle(code)}
                    >
                      Quitar
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </>
  );
}

function ShopContent() {
  const cart = useCartState();
  const location = useLocation();
  const navigationType = useNavigationType();
  const { notify } = useFeedback();
  const facets = useQuery({
    queryKey: ["shop", "facets"],
    queryFn: ({ signal }) => catalogGet<CatalogFacets>("/facets", signal),
    staleTime: 15_000,
  });
  const main = useRef<HTMLElement>(null);
  const previousPath = useRef(location.pathname);
  const previousCategory = useRef<string | null>(null);
  const scrollPositions = useRef(new Map<string, number>());
  const [codes, setCodes] = useState(loadFavorites);
  const [storageNotice, setStorageNotice] = useState("");
  const navigation = useRef<{ clientId: string; lastView?: string } | null>(
    null,
  );
  useEffect(() => {
    if (
      !navigation.current &&
      typeof globalThis.crypto?.randomUUID === "function"
    ) {
      navigation.current = { clientId: crypto.randomUUID() };
      track({ event: "visit", clientId: navigation.current.clientId });
    }
  }, []);
  useEffect(() => {
    const key = location.key;
    const remember = () => scrollPositions.current.set(key, window.scrollY);
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, [location.key]);
  useEffect(() => {
    if (previousPath.current === location.pathname) return;
    previousPath.current = location.pathname;
    if (navigation.current) delete navigation.current.lastView;
    const title =
      location.pathname === cartPath
        ? main.current?.querySelector<HTMLElement>("#cart-title")
        : null;
    (title ?? main.current)?.focus({ preventScroll: true });
    window.scrollTo(
      0,
      navigationType === "POP"
        ? (scrollPositions.current.get(location.key) ?? 0)
        : 0,
    );
  }, [location.key, location.pathname, navigationType]);
  useEffect(() => {
    if (location.hash === "#proveedoras" && location.pathname === shop) {
      const section = document.getElementById("proveedoras");
      section?.focus({ preventScroll: true });
      section?.scrollIntoView({ block: "start" });
    }
    if (location.pathname !== browse) {
      previousCategory.current = null;
      return;
    }
    const query = new URLSearchParams(location.search);
    const category =
      (query.get("category") ?? "") + (query.get("subcategory") ?? "");
    if (
      previousCategory.current !== null &&
      previousCategory.current !== category
    ) {
      main.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
    previousCategory.current = category;
  }, [location.hash, location.pathname, location.search]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === favoriteKey) setCodes(loadFavorites());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function onView(code: string) {
    if (!navigation.current || navigation.current.lastView === code) return;
    navigation.current.lastView = code;
    track({ event: "view", clientId: navigation.current.clientId, code });
  }
  const favorites: Favorites = {
    codes,
    toggle(code) {
      if (codes.length >= 100 && !codes.includes(code)) {
        setStorageNotice(
          "Podés guardar hasta 100 prendas. Quitá un favorito para agregar otro.",
        );
        return;
      }
      const removing = codes.includes(code);
      const next = removing
        ? codes.filter((item) => item !== code)
        : [code, ...codes];
      setCodes(next);
      try {
        window.localStorage.setItem(favoriteKey, JSON.stringify(next));
        setStorageNotice("");
        notify({
          kind: removing ? "error" : "success",
          dismissible: false,
          recentOnly: true,
          title: removing
            ? "Eliminaste esta prenda de tus favoritos"
            : "Guardaste esta prenda en tus favoritos",
          message: "",
          dedupeKey: `favorite-${code}-${removing}`,
        });
      } catch {
        setStorageNotice(
          "El navegador no permite conservar los favoritos al cerrar esta página.",
        );
      }
    },
  };
  return (
    <CartContext.Provider value={cart}>
      <div className="shop">
        <a className="shop-skip" href="#shop-content">
          Saltar al contenido
        </a>
        <ShopHeader
          facets={facets.data}
          retry={facets.isError ? () => void facets.refetch() : undefined}
          favoriteCount={codes.length}
          cartCount={cart.accepting ? cart.codes.length : undefined}
        />
        <main
          id="shop-content"
          tabIndex={-1}
          ref={main}
          className="shop-width shop-content"
        >
          {storageNotice && (
            <p role="status" className="shop-state">
              {storageNotice}
            </p>
          )}
          <Routes>
            <Route index element={<Home favorites={favorites} />} />
            <Route path="carrito" element={<CartPage />} />
            <Route path="pedidos/confirmar" element={<ConfirmOrderPage />} />
            <Route
              path="catalogo"
              element={<Browse favorites={favorites} facets={facets.data} />}
            />
            <Route
              path="favoritos"
              element={<FavoriteList favorites={favorites} />}
            />
            <Route
              path="prendas/:code"
              element={
                <Detail
                  key={location.pathname}
                  favorites={favorites}
                  onView={onView}
                />
              }
            />
            <Route
              path="*"
              element={
                <>
                  <h1>Página no encontrada</h1>
                  <Link to={shop}>Volver a la tienda</Link>
                </>
              }
            />
          </Routes>
        </main>
        <ShopFooter />
      </div>
    </CartContext.Provider>
  );
}

export function ShopPage() {
  return (
    <CatalogFeedback>
      <ShopContent />
    </CatalogFeedback>
  );
}
