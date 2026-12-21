import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import type { OrdersPage, OrderStatus } from "@reinventarse/contracts";
import { DataGrid, type DataGridColumn } from "../../shared/ui/DataGrid.js";
import { ExpandablePanel } from "../../shared/ui/ExpandablePanel.js";
import { PageNavigation } from "../../shared/ui/PageNavigation.js";
import {
  ViewFormatSelector,
  useViewFormat,
} from "../../shared/ui/ViewFormatSelector.js";
import { CatalogSearch, useCatalogSearch } from "../f10/CatalogSearch.js";
import { ShopIcon } from "../f10/ShopIcon.js";
import { money } from "../f10/catalog-client.js";
import {
  OrderFilterFields,
  orderFilterKeys,
  readOrderCriteria,
} from "./OrderFilters.js";
import {
  OrderBadge,
  OrderDate,
  orderStatusLabels,
} from "./OrderPresentation.js";
import { listOrders, orderDetailPath } from "./orders-client.js";
import { OrderSummary } from "./OrderSummary.js";
import "../f10/catalog-management.css";

const cursorPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
let listPosition: {
  actor: string;
  search: string;
  top: number;
  order: string;
} | null = null;

type FilterGroups = ReturnType<typeof readOrderCriteria>["groups"];
function effectiveGroups(draft: FilterGroups, applied?: FilterGroups) {
  return {
    date: draft.date ?? applied?.date ?? {},
    amount: draft.amount ?? applied?.amount ?? {},
    quantity: draft.quantity ?? applied?.quantity ?? {},
  };
}

export function OrderList({ actorId }: { readonly actorId: string }) {
  const [params, setParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const view = useViewFormat("reinventarse.orders.view");
  const filtersButton = useRef<HTMLButtonElement>(null);
  const filter = params.get("estado");
  const status: OrderStatus | "" =
    filter && Object.hasOwn(orderStatusLabels, filter)
      ? (filter as OrderStatus)
      : "";
  const trail = params
    .getAll("desde")
    .filter((cursor) => cursorPattern.test(cursor));
  const size = params.get("porPagina");
  const pageSize = size === "10" || size === "50" ? size : "25";
  const code = (params.get("codigo") ?? "").slice(0, 32);
  const serialized = params.toString();
  const page = trail.length + 1;
  const criteria = readOrderCriteria(params);
  const [applied, setApplied] = useState(() =>
    effectiveGroups(criteria.groups),
  );
  const settledFilters = JSON.stringify(applied);
  const filterCount =
    Number(Boolean(status)) +
    Object.values(applied).filter((group) => Object.keys(group).length > 0)
      .length;
  const filterQuery = JSON.stringify(effectiveGroups(criteria.groups, applied));
  const waitingForFilters = filterQuery !== settledFilters;
  const applyFilters = useEffectEvent(() => {
    setApplied(effectiveGroups(criteria.groups, applied));
  });
  useEffect(() => {
    if (filterQuery === settledFilters) return;
    const timer = window.setTimeout(applyFilters, 300);
    return () => window.clearTimeout(timer);
  }, [filterQuery, settledFilters]);
  const search = {
    ...applied.date,
    ...applied.amount,
    ...applied.quantity,
    ...(code ? { code } : {}),
    ...(status ? { status } : {}),
    ...(trail.length ? { after: trail.at(-1)! } : {}),
    pageSize,
  } as const;
  const query = useQuery({
    queryKey: ["orders", actorId, "list", search],
    queryFn: ({ signal }) => listOrders(search, signal),
    enabled: !waitingForFilters,
    placeholderData: keepPreviousData,
    retry: false,
  });

  useEffect(() => {
    if (
      !query.data ||
      query.isPlaceholderData ||
      listPosition?.actor !== actorId ||
      listPosition.search !== serialized
    )
      return;
    const { order, top } = listPosition;
    listPosition = null;
    const frame = requestAnimationFrame(() => {
      window.scrollTo({ top, behavior: "instant" });
      list.current
        ?.querySelector<HTMLAnchorElement>(`[data-order-id="${order}"]`)
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [actorId, query.data, query.isPlaceholderData, serialized]);

  function update(key: string, value: string, remove?: string) {
    const next = new URLSearchParams(params);
    if (remove) next.delete(remove);
    if (value) next.set(key, value);
    else next.delete(key);
    const nextGroups = effectiveGroups(readOrderCriteria(next).groups, applied);
    if (
      key === "codigo" ||
      key === "estado" ||
      key === "porPagina" ||
      JSON.stringify(nextGroups) !== filterQuery
    )
      next.delete("desde");
    setParams(next, { replace: true, preventScrollReset: true });
  }
  function clear(keys: readonly string[], comparison?: "amount" | "quantity") {
    const next = new URLSearchParams(params);
    next.delete("desde");
    keys.forEach((key) => next.delete(key));
    if (comparison) setApplied((current) => ({ ...current, [comparison]: {} }));
    setParams(next, { replace: true, preventScrollReset: true });
  }
  function changePage(nextTrail: string[]) {
    const next = new URLSearchParams(params);
    next.delete("desde");
    nextTrail.forEach((cursor) => next.append("desde", cursor));
    setParams(next, { preventScrollReset: true });
  }
  const catalogSearch = useCatalogSearch(code, (value) =>
    update("codigo", value),
  );
  const pageData = query.data;
  function orderLink(id: string) {
    return {
      to: orderDetailPath(id),
      "data-order-id": id,
      state: { from: serialized },
      onClick: (event: MouseEvent<HTMLAnchorElement>) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        listPosition = {
          actor: actorId,
          search: serialized,
          top: window.scrollY,
          order: id,
        };
      },
    };
  }
  const columns: readonly DataGridColumn<OrdersPage["items"][number]>[] = [
    {
      id: "code",
      label: "Pedido",
      render: (order) => (
        <Link className="f11-order-reference" {...orderLink(order.id)}>
          {order.code}
        </Link>
      ),
    },
    { id: "name", label: "Visitante", render: (order) => order.name },
    {
      id: "date",
      label: "Fecha",
      showCompactLabel: true,
      render: (order) => <OrderDate value={order.createdAt} />,
    },
    {
      id: "status",
      label: "Estado",
      render: (order) => <OrderBadge status={order.status} />,
    },
    {
      id: "quantity",
      label: "Prendas",
      showCompactLabel: true,
      align: "end",
      render: (order) => order.quantity,
    },
    {
      id: "total",
      label: "Importe informado",
      align: "end",
      render: (order) => (
        <strong>{money.format(order.totalCents / 100)}</strong>
      ),
    },
  ];

  return (
    <section
      className="f11-orders catalog-management"
      aria-labelledby="orders-list-heading"
    >
      <h1 id="orders-list-heading" className="visually-hidden">
        Pedidos
      </h1>
      <OrderSummary actorId={actorId} />
      <div className="catalog-admin-work" data-open={filtersOpen}>
        <div className="surface-card catalog-admin-actions f11-toolbar">
          <CatalogSearch
            {...catalogSearch}
            onChange={(text) => catalogSearch.onChange(text.slice(0, 32))}
            label="Código de pedido"
            placeholder="Buscar por código de pedido"
          />
          <div className="f11-toolbar-actions">
            <ViewFormatSelector {...view} />
            <button
              ref={filtersButton}
              className="button button--quiet button--small catalog-admin-filter-toggle"
              type="button"
              onClick={() => setFiltersOpen((open) => !open)}
              aria-expanded={filtersOpen}
              aria-controls={filtersOpen ? "f11-filters" : undefined}
            >
              <ShopIcon name="filters" /> Filtros de detalle
            </button>
          </div>
        </div>
        <aside
          className="catalog-admin-filter-panel"
          aria-label="Filtros de detalle"
          aria-hidden={!filtersOpen}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            setFiltersOpen(false);
            filtersButton.current?.focus();
          }}
        >
          <ExpandablePanel
            id="f11-filters"
            content={
              filtersOpen ? (
                <div className="catalog-admin-filter-fields">
                  <label>
                    Estado
                    <FilterDropdown
                      value={status}
                      onChange={(event) =>
                        update("estado", event.currentTarget.value)
                      }
                    >
                      <option value="">Todos los estados</option>
                      {Object.entries(orderStatusLabels).map(
                        ([value, label]) => (
                          <option value={value} key={value}>
                            {label}
                          </option>
                        ),
                      )}
                    </FilterDropdown>
                  </label>
                  <OrderFilterFields
                    criteria={criteria}
                    onChange={update}
                    onClear={(key, comparison) => clear([key], comparison)}
                  />
                  <button
                    type="button"
                    className="button button--quiet button--small catalog-admin-clear-filters"
                    disabled={!orderFilterKeys.some((key) => params.has(key))}
                    onClick={() => clear(orderFilterKeys)}
                  >
                    Limpiar filtros
                  </button>
                </div>
              ) : null
            }
          />
        </aside>
        <div
          className="catalog-admin-results f11-table"
          aria-busy={query.isFetching || waitingForFilters}
        >
          {status && !filtersOpen && (
            <div className="f11-active-filter">
              <OrderBadge status={status} />
              <button
                type="button"
                className="button button--quiet button--small"
                onClick={() => update("estado", "")}
              >
                Quitar filtro
              </button>
            </div>
          )}
          {query.isPending && (
            <p className="surface-card f11-panel" role="status">
              Cargando pedidos…
            </p>
          )}
          {!waitingForFilters && query.isError && (
            <div className="surface-card f11-panel" role="alert">
              <p>{query.error.message}</p>
              <button
                type="button"
                className="button button--quiet"
                onClick={() => void query.refetch()}
              >
                Reintentar
              </button>
            </div>
          )}
          {!query.isError &&
            pageData &&
            (pageData.items.length ? (
              <div className="f11-order-results" ref={list} data-view-results>
                {view.format === "grid" ? (
                  <DataGrid
                    label="Grilla de pedidos registrados"
                    className="f11-order-grid"
                    columns={columns}
                    rows={pageData.items}
                    rowKey={(order) => order.id}
                    compactHeading={{
                      start: "Pedido",
                      end: "Importe informado",
                    }}
                  />
                ) : (
                  <>
                    <div className="f11-index-head" aria-hidden="true">
                      <span>Pedido</span>
                      <span>Visitante</span>
                      <span>Fecha</span>
                      <span>Estado</span>
                      <span>Prendas</span>
                      <span>Importe informado</span>
                    </div>
                    <ul
                      className="f11-order-index"
                      aria-label="Pedidos registrados"
                    >
                      {pageData.items.map((order) => (
                        <li key={order.id}>
                          <Link
                            className="surface-card f11-index-card"
                            {...orderLink(order.id)}
                          >
                            <strong>{order.code}</strong>
                            <span className="f11-index-name">{order.name}</span>
                            <OrderDate value={order.createdAt} />
                            <OrderBadge status={order.status} />
                            <span className="f11-index-quantity">
                              {order.quantity}
                              <span className="f11-compact-unit">
                                {" "}
                                {order.quantity === 1 ? "prenda" : "prendas"}
                              </span>
                            </span>
                            <strong className="f11-index-total">
                              {money.format(order.totalCents / 100)}
                            </strong>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            ) : (
              <p className="surface-card f11-panel" role="status">
                {code || filterCount
                  ? "No encontramos pedidos para esta búsqueda y filtros."
                  : "Todavía no hay pedidos para mostrar."}
              </p>
            ))}
          {pageData && !query.isError && (
            <footer className="catalog-admin-pagination f11-pagination">
              <span role="status">
                {pageData.total}{" "}
                {pageData.total === 1
                  ? "pedido encontrado"
                  : "pedidos encontrados"}
              </span>
              <PageNavigation
                page={page}
                totalPages={Math.max(
                  page,
                  Math.ceil(pageData.total / Number(pageSize)),
                )}
                onPrevious={
                  !waitingForFilters && !query.isFetching && trail.length
                    ? () => changePage(trail.slice(0, -1))
                    : undefined
                }
                onNext={
                  !waitingForFilters &&
                  !query.isFetching &&
                  !query.isPlaceholderData &&
                  pageData.next
                    ? () => changePage([...trail, pageData.next!])
                    : undefined
                }
              />
              <label>
                <span className="visually-hidden">Pedidos por página</span>
                <FilterDropdown
                  value={pageSize}
                  onChange={(event) =>
                    update("porPagina", event.currentTarget.value)
                  }
                >
                  {[10, 25, 50].map((size) => (
                    <option key={size} value={size}>
                      {size} por página
                    </option>
                  ))}
                </FilterDropdown>
              </label>
            </footer>
          )}
        </div>
      </div>
    </section>
  );
}
