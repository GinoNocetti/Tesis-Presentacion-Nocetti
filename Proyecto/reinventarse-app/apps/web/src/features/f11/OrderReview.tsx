import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CatalogCard, OrderDetail } from "@reinventarse/contracts";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { money } from "../f10/catalog-client.js";
import { Photo } from "../f10/ShopProducts.js";
import { orderInventoryGarment, publicOrderGarments } from "./orders-client.js";

const ars = (cents: number) => money.format(cents / 100);
type Line = OrderDetail["lines"][number];

export function sameOrderOffer(
  before: Line["current"],
  current: Line["current"],
) {
  return (
    before?.baseCents === current?.baseCents &&
    before?.finalCents === current?.finalCents &&
    before?.campaign === current?.campaign
  );
}

function OrderGarment({
  line,
  card,
  canReadInventory,
  historical,
}: {
  readonly line: Line;
  readonly card?: CatalogCard;
  readonly canReadInventory: boolean;
  readonly historical: boolean;
}) {
  const id = line.inventoryItemId;
  const inventory = useQuery({
    queryKey: ["orders", "inventory-preview", id],
    enabled: Boolean(id && canReadInventory && !card),
    queryFn: ({ signal }) => orderInventoryGarment(id!, signal),
    retry: false,
  });
  const current = card ?? inventory.data?.item;
  const attrs = current
    ? [current.size && `Talle ${current.size}`, current.color, current.brand]
        .filter(Boolean)
        .join(" · ")
    : "";
  const image = card?.photo.thumbnail ?? inventory.data?.photos[0]?.url;
  return (
    <div className="f11-garment">
      <div className="f11-garment-photo">
        {image ? (
          <Photo
            key={image}
            src={image}
            alt=""
            width={card?.photo.width}
            height={card?.photo.height}
          />
        ) : (
          <span role="img" aria-label="Foto no disponible">
            <AdministrativeIconView name="inventory" />
          </span>
        )}
      </div>
      <div>
        <p className="f11-garment-code">Prenda #{line.code}</p>
        <strong>{line.name}</strong>
        {attrs && (
          <p className="f11-muted">
            {historical && "Ficha actual · "}
            {attrs}
          </p>
        )}
      </div>
    </div>
  );
}

export function OrderReview({
  order,
  canSell,
  checking,
  onPrepare,
}: {
  readonly order: OrderDetail;
  readonly canSell: boolean;
  readonly checking: boolean;
  readonly onPrepare: (codes: string[]) => void;
}) {
  const [excluded, setExcluded] = useState<string[]>([]);
  const [offers, setOffers] = useState({ lines: order.lines, changed: false });
  if (offers.lines !== order.lines) {
    const changed = order.lines.some(
      (line, index) =>
        !sameOrderOffer(offers.lines[index]?.current ?? null, line.current),
    );
    setOffers({ lines: order.lines, changed: changed || offers.changed });
  }
  const pending = order.status === "pending";
  const sold =
    order.status === "completed" || order.status === "partially_completed";
  const selected = order.lines.filter(
    ({ code, current }) => current && !excluded.includes(code),
  );
  const total = selected.reduce(
    (sum, { current }) => sum + (current?.finalCents ?? 0),
    0,
  );
  const codes = order.lines.map(({ code }) => code);
  const publicPhotos = useQuery({
    queryKey: ["shop", "order-garments", codes],
    queryFn: ({ signal }) => publicOrderGarments(codes, signal),
    enabled: codes.length > 0,
    retry: false,
  });
  const byCode = new Map(
    publicPhotos.data?.items.map((card) => [card.code, card]),
  );
  return (
    <section
      className="surface-card f11-panel f11-review"
      aria-labelledby="f11-garments-title"
    >
      <header className="f11-review-head">
        <h2 id="f11-garments-title">Prendas solicitadas</h2>
        <p className="f11-muted">
          Total al generar el pedido <strong>{ars(order.totalCents)}</strong>
        </p>
      </header>
      {pending && offers.changed && (
        <p className="notice-card" role="status">
          Cambiaron los precios, las promociones o la disponibilidad. Revisá las
          prendas y el importe vigente antes de preparar la venta.
        </p>
      )}
      <ul className="f11-review-lines">
        {order.lines.map((line) => {
          const enabled = pending && Boolean(line.current);
          const checked = enabled && !excluded.includes(line.code);
          const garment = (
            <OrderGarment
              line={line}
              canReadInventory={!publicPhotos.isPending}
              historical={!pending}
              {...(byCode.get(line.code)
                ? { card: byCode.get(line.code)! }
                : {})}
            />
          );
          return (
            <li
              key={line.code}
              className="f11-review-line"
              data-selected={checked}
            >
              {enabled ? (
                <label className="f11-select-garment">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(event) =>
                      setExcluded((prior) =>
                        event.target.checked
                          ? prior.filter((code) => code !== line.code)
                          : [...prior, line.code],
                      )
                    }
                  />
                  {garment}
                </label>
              ) : (
                <div className="f11-unselectable-garment">{garment}</div>
              )}
              <div className="f11-review-price">
                <span>Informado</span>
                <strong>{ars(line.informedCents)}</strong>
              </div>
              {pending && (
                <div className="f11-review-price">
                  {line.current ? (
                    <>
                      <span>Vigente</span>
                      <strong className="f11-current-price">
                        {ars(line.current.finalCents)}
                      </strong>
                      {line.current.campaign && (
                        <small>
                          {line.current.campaign}
                          {line.current.baseCents > line.current.finalCents && (
                            <>
                              {" "}
                              · <s>{ars(line.current.baseCents)}</s>
                            </>
                          )}
                        </small>
                      )}
                    </>
                  ) : (
                    <span className="order-badge" data-status="expired">
                      No disponible
                    </span>
                  )}
                </div>
              )}
              {sold && (
                <div className="f11-review-price">
                  <span
                    className="order-badge"
                    data-status={
                      line.includedInSale ? "completed" : "discarded"
                    }
                  >
                    {line.includedInSale
                      ? "Incluida en la venta"
                      : "No adquirida"}
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {pending && (
        <footer className="f11-review-footer">
          <div aria-live="polite" className="f11-review-total">
            <span>
              {selected.length}{" "}
              {selected.length === 1
                ? "prenda seleccionada"
                : "prendas seleccionadas"}
            </span>
            <strong>{ars(total)}</strong>
          </div>
          {canSell && selected.length > 0 ? (
            <button
              className="button"
              type="button"
              disabled={checking}
              onClick={() => onPrepare(selected.map(({ code }) => code))}
            >
              Preparar venta
            </button>
          ) : (
            <p className="f11-muted" role="status">
              {selected.length
                ? "Tu perfil puede revisar el pedido. La confirmación requiere permiso de Ventas."
                : "Seleccioná una prenda disponible para preparar la venta."}
            </p>
          )}
        </footer>
      )}
    </section>
  );
}
