import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { useLayoutEffect, useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { requestJson } from "../../shared/api-client.js";
import {
  AdministrativeIconView,
  IconActionButton,
  SelectionActionBar,
} from "../../shared/ui/AdministrativeUi.js";
import { ExpandablePanel } from "../../shared/ui/ExpandablePanel.js";
import { PageNavigation } from "../../shared/ui/PageNavigation.js";
import { itemUrl } from "./catalog-client.js";
import {
  managementApi,
  publicationStatus,
  type PublicationEntry,
} from "./management-client.js";
import { ShopIcon } from "./ShopIcon.js";
import { CatalogSearch, useCatalogSearch } from "./CatalogSearch.js";

interface Choice {
  id: string;
  name: string;
}
interface Facets {
  categories: Choice[];
  subcategories: (Choice & { categoryId: string })[];
  segments: Choice[];
}
interface Page {
  items: PublicationEntry[];
  total: number;
  hasMore: boolean;
  counts: {
    published: number;
    unpublished: number;
    promoted: number;
    missingPhotos: number;
  };
}
const pageSizes = [10, 25, 50];
const filterKeys = [
  "q",
  "status",
  "photos",
  "category",
  "subcategory",
  "segment",
  "promotion",
];
const publicationChoices = [
  ["published", "Publicada"],
  ["unpublished", "Sin publicar"],
  ["available", "Disponible"],
  ["sold", "Vendida"],
  ["returned", "Devuelta"],
  ["donated", "Donada"],
];
const photoChoices = [
  ["with", "Con foto"],
  ["missing", "Falta foto"],
];

function SelectFilter({
  label,
  value,
  choices,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly choices: readonly (readonly string[])[];
  readonly onChange: (value: string) => void;
}) {
  return (
    <label>
      {label}
      <FilterDropdown
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        <option value="">Todas</option>
        {choices.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </FilterDropdown>
    </label>
  );
}

function ManagementFilters({
  params,
  apply,
}: {
  readonly params: URLSearchParams;
  readonly apply: (changes: Record<string, string>) => void;
}) {
  const facets = useQuery({
    queryKey: ["publication", "facets"],
    staleTime: 30_000,
    queryFn: ({ signal }) =>
      requestJson<Facets>(`${managementApi}/facets`, { signal }),
  });
  const choices = (list: Choice[] = []) =>
    list.map(({ id, name }) => [id, name]);
  const value = (name: string) => params.get(name) ?? "";
  const category = value("category");
  return (
    <div className="catalog-admin-filter-fields">
      <SelectFilter
        label="Estado de publicación"
        value={value("status")}
        choices={publicationChoices}
        onChange={(status) => apply({ status })}
      />
      <SelectFilter
        label="Estado de las fotos"
        value={value("photos")}
        choices={photoChoices}
        onChange={(photos) => apply({ photos })}
      />
      {facets.isPending && <p role="status">Cargando clasificaciones…</p>}
      {facets.isError && (
        <button
          type="button"
          className="button"
          onClick={() => void facets.refetch()}
        >
          Reintentar clasificaciones
        </button>
      )}
      {facets.data && (
        <>
          <SelectFilter
            label="Categoría"
            value={value("category")}
            choices={choices(facets.data.categories)}
            onChange={(category) => apply({ category, subcategory: "" })}
          />
          <SelectFilter
            label="Subcategoría"
            value={value("subcategory")}
            choices={choices(
              facets.data.subcategories.filter(
                (entry) => !category || entry.categoryId === category,
              ),
            )}
            onChange={(subcategory) => apply({ subcategory })}
          />
          <SelectFilter
            label="Segmento"
            value={value("segment")}
            choices={choices(facets.data.segments)}
            onChange={(segment) => apply({ segment })}
          />
        </>
      )}
      <SelectFilter
        label="Promoción vigente en tienda"
        value={value("promotion")}
        choices={[
          ["with", "Con promoción"],
          ["without", "Sin promoción"],
        ]}
        onChange={(promotion) => apply({ promotion })}
      />
      <button
        className="button button--quiet button--small catalog-admin-clear-filters"
        type="button"
        onClick={() => {
          apply(
            Object.fromEntries(
              filterKeys.filter((key) => key !== "q").map((key) => [key, ""]),
            ),
          );
        }}
      >
        Limpiar filtros
      </button>
    </div>
  );
}

export function PublicationBadge({
  entry,
}: {
  readonly entry: PublicationEntry;
}) {
  return (
    <span
      className="catalog-admin-badge"
      data-tone={
        entry.published
          ? "success"
          : entry.status === "available"
            ? "neutral"
            : "warning"
      }
    >
      {publicationStatus(entry)}
    </span>
  );
}

export interface CatalogListPosition {
  readonly search: string;
  readonly top: number;
}

export function CatalogManagementList({
  heading,
  params,
  apply,
  canInventory,
  listPositionRef,
  filterOpen,
  toggleFilters,
}: {
  readonly heading: RefObject<HTMLHeadingElement | null>;
  readonly params: URLSearchParams;
  readonly apply: (
    params: URLSearchParams,
    options?: { replace: boolean },
  ) => void;
  readonly canInventory: boolean;
  readonly listPositionRef: RefObject<CatalogListPosition | null>;
  readonly filterOpen: boolean;
  readonly toggleFilters: () => void;
}) {
  const navigate = useNavigate();
  const search = params.toString();
  const [selection, setSelection] = useState<{
    scope: string;
    id: string;
  } | null>(null);
  const page = Math.max(1, Math.min(1000, Number(params.get("pagina")) || 1));
  const requested = Number(params.get("porPagina"));
  const pageSize = pageSizes.includes(requested) ? requested : 25;
  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  for (const key of filterKeys) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const scope = query.toString();
  const records = useQuery({
    queryKey: ["publication", "list", scope],
    queryFn: ({ signal }) =>
      requestJson<Page>(`${managementApi}?${scope}`, { signal }),
  });
  const rows = records.data?.items ?? [];
  const one =
    selection?.scope === scope
      ? rows.find(({ id }) => selection.id === id)
      : undefined;
  const counts = records.data?.counts;

  function applyFilters(changes: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (next.toString() === search) return;
    next.delete("pagina");
    apply(next, { replace: true });
  }
  const catalogSearch = useCatalogSearch(params.get("q") ?? "", (q) =>
    applyFilters({ q }),
  );

  useLayoutEffect(() => {
    const position = listPositionRef.current;
    if (!records.data || position?.search !== search) return;
    listPositionRef.current = null;
    window.scrollTo({ top: position.top, behavior: "instant" });
  }, [listPositionRef, records.data, search]);

  function rememberPosition() {
    listPositionRef.current = { search, top: window.scrollY };
  }

  function itemLink(id: string) {
    const next = new URLSearchParams(params);
    next.set("prenda", id);
    return `/gestion/catalogo?${next}`;
  }
  function setPage(value: number) {
    const next = new URLSearchParams(params);
    next.set("pagina", String(value));
    apply(next);
  }
  return (
    <div className="catalog-management catalog-admin-list">
      <h1 className="visually-hidden" ref={heading} tabIndex={-1}>
        Catálogo público
      </h1>
      {counts && (
        <dl
          className="catalog-admin-indicators"
          aria-label="Indicadores del catálogo"
        >
          {(
            [
              [
                "inventory",
                "Publicadas",
                counts.published,
                "Visibles en la tienda",
              ],
              [
                "tag",
                "Sin publicar",
                counts.unpublished,
                "Disponibles en inventario",
              ],
              [
                "campaigns",
                "Con promoción",
                counts.promoted,
                "Publicadas con descuento vigente",
              ],
              [
                "layers",
                "Pendientes de fotografías",
                counts.missingPhotos,
                "Disponibles sin fotos",
              ],
            ] as const
          ).map(([icon, label, count, description]) => (
            <div key={label} className="surface-card">
              <AdministrativeIconView name={icon} />
              <div>
                <dt>{label}</dt>
                <dd>{count}</dd>
                <small>{description}</small>
              </div>
            </div>
          ))}
        </dl>
      )}
      <div className="catalog-admin-work" data-open={filterOpen}>
        <div className="catalog-admin-actions catalog-admin-selection">
          <SelectionActionBar
            selectedCount={one ? 1 : 0}
            noun="prenda"
            hideEmptyCount
            search={
              <CatalogSearch
                {...catalogSearch}
                label="Buscar por nombre, código o atributos"
                placeholder="Nombre, código o atributos"
              />
            }
            actions={[
              <IconActionButton
                key="detail"
                icon="edit"
                label="Gestionar publicación"
                hideTooltipAfterClick="until-next-hover"
                disabled={!one}
                disabledReason="Seleccioná una prenda"
                onClick={() => {
                  if (!one) return;
                  rememberPosition();
                  void navigate(itemLink(one.id));
                }}
              />,
              <IconActionButton
                key="store"
                icon="view"
                label="Ver en la tienda"
                hideTooltipAfterClick="until-next-hover"
                disabled={!one?.published}
                disabledReason="Seleccioná una prenda publicada"
                onClick={() => one && navigate(itemUrl(one.code))}
              />,
              ...(canInventory
                ? [
                    <IconActionButton
                      key="inventory"
                      icon="inventory"
                      label="Ver ficha de inventario"
                      hideTooltipAfterClick="until-next-hover"
                      disabled={!one}
                      disabledReason="Seleccioná una prenda"
                      onClick={() =>
                        one && navigate(`/gestion/inventario?prenda=${one.id}`)
                      }
                    />,
                  ]
                : []),
              <button
                key="filters"
                className="button button--quiet button--small catalog-admin-filter-toggle"
                type="button"
                aria-expanded={filterOpen}
                aria-controls={filterOpen ? "catalog-admin-filters" : undefined}
                onClick={toggleFilters}
              >
                <ShopIcon name="filters" /> Filtros de detalle
              </button>,
            ]}
          />
        </div>
        <aside
          className="catalog-admin-filter-panel"
          aria-label="Filtros de detalle"
          aria-hidden={!filterOpen}
        >
          <ExpandablePanel
            id="catalog-admin-filters"
            content={
              filterOpen ? (
                <ManagementFilters params={params} apply={applyFilters} />
              ) : null
            }
          />
        </aside>
        <div className="catalog-admin-results">
          {records.isPending ? (
            <p role="status">Cargando inventario…</p>
          ) : records.isError ? (
            <p role="alert">
              {records.error.message}{" "}
              <button
                className="button"
                type="button"
                onClick={() => void records.refetch()}
              >
                Reintentar
              </button>
            </p>
          ) : rows.length ? (
            <>
              <div className="catalog-admin-result-head">
                <span className="catalog-admin-item">
                  <span className="catalog-admin-item-label">Prenda</span>
                </span>
                <span>Código</span>
                <span>Publicación</span>
                <span>Fotos</span>
              </div>
              <ul
                className="catalog-admin-rows"
                aria-label="Prendas del inventario"
              >
                {rows.map((entry) => (
                  <li key={entry.id} data-selected={one?.id === entry.id}>
                    <div className="catalog-admin-item">
                      <input
                        type="checkbox"
                        aria-label={`Seleccionar ${entry.name} · ${entry.code}`}
                        checked={one?.id === entry.id}
                        onChange={(event) =>
                          setSelection(
                            event.currentTarget.checked
                              ? { scope, id: entry.id }
                              : null,
                          )
                        }
                      />
                      <div className="catalog-admin-thumb">
                        {entry.photoId ? (
                          <img
                            src={`${managementApi}/${entry.id}/photos/${entry.photoId}/thumbnail`}
                            alt=""
                            width="56"
                            height="56"
                            loading="lazy"
                            onError={(event) => {
                              event.currentTarget.hidden = true;
                            }}
                          />
                        ) : null}
                        <AdministrativeIconView name="layers" />
                      </div>
                      <div>
                        <Link
                          className="catalog-admin-item-link"
                          to={itemLink(entry.id)}
                          aria-label={`${entry.name} · ${entry.code}`}
                          onClick={(event) => {
                            if (
                              !event.defaultPrevented &&
                              event.button === 0 &&
                              !event.metaKey &&
                              !event.ctrlKey &&
                              !event.shiftKey &&
                              !event.altKey
                            )
                              rememberPosition();
                          }}
                        >
                          {entry.name}
                        </Link>
                        <small>
                          {[entry.subcategory ?? entry.category, entry.segment]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </div>
                    </div>
                    <span className="catalog-admin-code">{entry.code}</span>
                    <PublicationBadge entry={entry} />
                    <span
                      className="catalog-admin-badge"
                      data-tone={entry.photoCount ? "success" : "warning"}
                    >
                      {entry.photoCount ? "Con foto" : "Falta foto"}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="surface-card">
              No encontramos prendas para esa búsqueda.
            </p>
          )}
          <footer className="catalog-admin-pagination">
            {records.data && (
              <span role="status">
                {records.data.total}{" "}
                {records.data.total === 1
                  ? "prenda encontrada"
                  : "prendas encontradas"}
              </span>
            )}
            <PageNavigation
              page={page}
              {...(records.data
                ? {
                    totalPages: Math.max(
                      1,
                      Math.ceil(records.data.total / pageSize),
                    ),
                  }
                : {})}
              onPrevious={page > 1 ? () => setPage(page - 1) : undefined}
              onNext={
                records.data?.hasMore ? () => setPage(page + 1) : undefined
              }
            />
            <label>
              <span className="sr-only">Prendas por página</span>
              <FilterDropdown
                value={pageSize}
                onChange={(event) => {
                  const next = new URLSearchParams(params);
                  next.set("porPagina", event.target.value);
                  next.delete("pagina");
                  apply(next);
                }}
              >
                {pageSizes.map((size) => (
                  <option key={size} value={size}>
                    {size} por página
                  </option>
                ))}
              </FilterDropdown>
            </label>
          </footer>
        </div>
      </div>
    </div>
  );
}
