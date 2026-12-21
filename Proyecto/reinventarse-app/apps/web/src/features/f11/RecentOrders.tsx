import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RecentOrderLimit } from "@reinventarse/contracts";
import { ExpandablePanel } from "../../shared/ui/ExpandablePanel.js";
import { money } from "../f10/catalog-client.js";
import {
  CopyOrderCode,
  OrderBadge,
  OrderDate,
  visitorMailStatus,
} from "./OrderPresentation.js";
import { fetchRecentOrders } from "./orders-client.js";

const storageKey = "reinventarse.shop.recent-orders.v1";
const attemptPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function storedAttempts(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (Array.isArray(raw))
      return [
        ...new Set(
          raw.filter(
            (key): key is string =>
              typeof key === "string" &&
              (attemptPattern.test(key) || /^P-[A-F0-9]{12}$/u.test(key)),
          ),
        ),
      ].slice(0, RecentOrderLimit);
  } catch {
    // The active page can retain this session's receipts.
  }
  return [];
}

export function useRecentOrders() {
  const [keys, setKeys] = useState(storedAttempts);
  const [storageError, setStorageError] = useState(false);
  const current = useRef(keys);
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key && event.key !== storageKey) return;
      current.current = storedAttempts();
      setKeys(current.current);
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function add(key: string) {
    const next = [
      ...new Set([key, ...storedAttempts(), ...current.current]),
    ].slice(0, RecentOrderLimit);
    current.current = next;
    setKeys(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      setStorageError(true);
    }
  }
  return { keys, add, storageError };
}

export function RecentOrders({
  keys,
  storageError,
}: {
  readonly keys: readonly string[];
  readonly storageError: boolean;
}) {
  const [openCode, setOpenCode] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["shop", "recent-orders", keys],
    queryFn: ({ signal }) => fetchRecentOrders(keys, signal),
    enabled: keys.length > 0,
    retry: false,
  });
  const orders = query.data?.items ?? [];
  return (
    <section
      aria-labelledby="recent-orders-heading"
      className="shop-recent-orders"
    >
      <header className="shop-recent-head">
        <h2 id="recent-orders-heading">Pedidos recientes</h2>
        {keys.length > 0 && (
          <button
            className="shop-order-button shop-order-button--info"
            type="button"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {query.isFetching
              ? "Actualizando…"
              : "Actualizar pedidos recientes"}
          </button>
        )}
      </header>
      {storageError && (
        <p className="shop-order-alert" data-tone="warning" role="status">
          Este navegador no pudo guardar el historial para la próxima visita.
        </p>
      )}
      {!keys.length ? (
        <p className="shop-order-muted">
          Los pedidos registrados desde este navegador aparecerán acá.
        </p>
      ) : query.isPending ? (
        <p role="status">Consultando pedidos recientes…</p>
      ) : (
        <>
          {query.isError && (
            <p className="shop-order-alert" data-tone="error" role="alert">
              No pudimos actualizar los pedidos recientes.
            </p>
          )}
          {!query.isError && !orders.length && (
            <p>No encontramos pedidos recientes para este navegador.</p>
          )}
          <ul className="shop-recent-list">
            {orders.map((order) => {
              const open = openCode === order.code;
              return (
                <li className="shop-recent-card" key={order.code}>
                  <div className="shop-recent-card-head">
                    <strong>{order.code}</strong>
                    <OrderBadge status={order.status} />
                  </div>
                  <dl className="shop-recent-data">
                    <div>
                      <dt>Generado</dt>
                      <dd>
                        <OrderDate value={order.createdAt} />
                      </dd>
                    </div>
                    {["pending", "expired"].includes(order.status) && (
                      <div>
                        <dt>
                          {order.status === "expired" ? "Venció" : "Vence"}
                        </dt>
                        <dd>
                          <OrderDate value={order.expiresAt} />
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt>Prendas</dt>
                      <dd>{order.quantity}</dd>
                    </div>
                    <div>
                      <dt>Total informado</dt>
                      <dd>{money.format(order.totalCents / 100)}</dd>
                    </div>
                  </dl>
                  <div className="shop-order-actions shop-recent-actions">
                    <button
                      className="shop-order-button"
                      type="button"
                      aria-expanded={open}
                      aria-controls={open ? `recent-${order.code}` : undefined}
                      onClick={() => setOpenCode(open ? null : order.code)}
                    >
                      {open ? "Cerrar detalle" : "Consultar pedido"}
                    </button>
                    <CopyOrderCode code={order.code} />
                  </div>
                  <ExpandablePanel
                    id={`recent-${order.code}`}
                    content={
                      open ? (
                        <div className="shop-recent-note">
                          {order.mail && (
                            <p>
                              <strong>
                                {visitorMailStatus[order.mail].title}
                              </strong>
                            </p>
                          )}
                          <p>
                            {order.status === "pending" && order.mail
                              ? visitorMailStatus[order.mail].text
                              : "Este pedido se conserva para consulta."}
                          </p>
                        </div>
                      ) : null
                    }
                  />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
