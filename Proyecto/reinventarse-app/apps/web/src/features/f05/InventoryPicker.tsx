import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { SaleInventoryList, SaleQuote } from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { CatalogSearch, useCatalogSearch } from "../f10/CatalogSearch.js";
import { QueryFeedback, ars, salesPath } from "./shared.js";

export type SaleItem = SaleInventoryList["items"][number];
const inputId = "sale-inventory-search";

function InventoryThumbnail({ url }: { readonly url: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? null : (
    <img
      className="sales-item-photo"
      alt=""
      src={url}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

export function InventoryPicker({
  items,
  onAdd,
  onRemove,
  disabled,
  active,
  total,
  quote,
  selectionOnly = false,
}: {
  readonly items: readonly SaleItem[];
  readonly onAdd: (item: SaleItem) => void;
  readonly onRemove: (code: string) => void;
  readonly disabled: boolean;
  readonly active: boolean;
  readonly total: string;
  readonly quote: SaleQuote | undefined;
  readonly selectionOnly?: boolean;
}) {
  const [term, setTerm] = useState("");
  const [limit, setLimit] = useState("12");
  const search = useCatalogSearch(term, setTerm);
  const searching = search.text.trim() !== term;
  const query = useQuery({
    queryKey: ["sales", "inventory", term, limit],
    enabled: active && !searching && !selectionOnly,
    queryFn: ({ signal }) =>
      requestJson<SaleInventoryList>(
        `${salesPath}/inventory?${new URLSearchParams({ ...(term ? { q: term } : {}), pageSize: limit })}`,
        { signal },
      ),
  });
  const results = !selectionOnly && !searching && !query.isError ? query.data : undefined;
  const selected = new Set(items.map(({ code }) => code));
  const visible = [
    ...items,
    ...(results?.items.filter(({ code }) => !selected.has(code)) ?? []),
  ];
  const selection =
    items.length === 1
      ? "1 prenda agregada"
      : `${items.length} prendas agregadas`;
  const quotedPrices = new Map(
    quote?.lines.map(({ code, price }) => [code, price]),
  );
  return (
    <section className="sales-picker" aria-labelledby="sales-inventory-heading">
      {!selectionOnly && (
        <div className="form-field">
          <label htmlFor={inputId}>Buscar prenda en Inventario</label>
          <CatalogSearch
            {...search}
            id={inputId}
            label="Buscar prenda en Inventario"
            maxLength={100}
            disabled={disabled}
            placeholder="Nombre, código, categoría, marca, color o talle"
          />
        </div>
      )}
      <div id={selectionOnly ? inputId : undefined} tabIndex={selectionOnly ? -1 : undefined} className="sales-list-heading">
        <h2 id="sales-inventory-heading">
          {selectionOnly ? "Prendas del pedido" : "Prendas disponibles"}
        </h2>
        <div className="sales-list-tools">
          <div aria-live="polite">
            {items.length > 0 && (
              <span className="state-pill sales-selection">
                {selection}
                {" · "}
                {ars(total)}
              </span>
            )}
          </div>
          {!selectionOnly && <label className="sales-recent-limit">
            Prendas a mostrar
            <FilterDropdown
              value={limit}
              disabled={disabled}
              onChange={(event) => setLimit(event.currentTarget.value)}
            >
              <option value="10">Últimas 10</option>
              <option value="12">Últimas 12</option>
              <option value="25">Últimas 25</option>
              <option value="50">Últimas 50</option>
            </FilterDropdown>
          </label>}
        </div>
      </div>
      {selectionOnly ? (items.length === 0 && <p role="status">Volvé al pedido para revisar la selección.</p>) : searching ? (
        <p role="status">Buscando prendas…</p>
      ) : (
        <QueryFeedback query={query} />
      )}
      {results && results.items.length === 0 && (
        <p>
          {term
            ? "No hay prendas disponibles que coincidan."
            : "No hay prendas disponibles para vender."}
        </p>
      )}
      {visible.length > 0 && (
        <ul className="sales-inventory-list" aria-label="Prendas para la venta">
          {visible.map((item) => {
            const chosen = selected.has(item.code);
            const price =
              (chosen ? quotedPrices.get(item.code) : undefined) ?? item.price;
            const addId = `sale-add-${item.code}`;
            const removeId = `sale-remove-${item.code}`;
            function focusAction(id: string) {
              requestAnimationFrame(() =>
                (
                  document.getElementById(id) ??
                  document.getElementById(inputId)
                )?.focus({ preventScroll: true }),
              );
            }
            return (
              <li key={item.code} className="sales-item" data-selected={chosen}>
                {item.thumbnail && (
                  <InventoryThumbnail
                    key={item.thumbnail}
                    url={item.thumbnail}
                  />
                )}
                <div className="sales-item-data">
                  <strong>
                    Prenda #{item.code} · {item.product ?? "Prenda sin nombre"}
                  </strong>
                  <span>{item.supplier}</span>
                  <span className="sales-item-price">
                    {price === null ? "Sin precio configurado" : ars(price)}
                  </span>
                </div>
                {chosen ? (
                  <div className="sales-item-actions">
                    <button
                      type="button"
                      id={removeId}
                      className="icon-action icon-action--danger"
                      aria-label={`Quitar prenda ${item.code}`}
                      disabled={disabled}
                      onClick={() => {
                        onRemove(item.code);
                        focusAction(addId);
                      }}
                    >
                      <AdministrativeIconView name="close" />
                    </button>
                  </div>
                ) : (
                  item.price !== null && (
                    <button
                      type="button"
                      id={addId}
                      className="button button--quiet sales-add"
                      aria-label={`Agregar prenda ${item.code}`}
                      disabled={disabled}
                      onClick={() => {
                        onAdd(item);
                        focusAction(removeId);
                      }}
                    >
                      Agregar
                    </button>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
