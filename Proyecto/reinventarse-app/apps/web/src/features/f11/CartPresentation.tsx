import { useId, type ReactNode } from "react";
import { Link } from "react-router";
import {
  OrderValidityDays,
  type OrderCart,
  type OrderReceipt,
} from "@reinventarse/contracts";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { browse, itemUrl, money } from "../f10/catalog-client.js";
import { ShopDialog } from "../f10/ShopDialog.js";
import { Photo, Price } from "../f10/ShopProducts.js";
import {
  CopyOrderCode,
  OrderBadge,
  OrderDate,
  visitorMailStatus,
} from "./OrderPresentation.js";

const ars = (cents: number) => money.format(cents / 100);

function CartTerms() {
  return (
    <p className="shop-cart-terms">
      El pedido no reserva prendas ni congela precios. Pagás y retirás en el
      local. Tiene una vigencia de {OrderValidityDays} días corridos.
    </p>
  );
}

function ReviewActions({ resumeConfirmation }: { readonly resumeConfirmation: string }) {
  return (
    <nav className="shop-order-actions shop-cart-review-actions" aria-label="Acciones del carrito">
      <Link className="shop-button" to={resumeConfirmation}>
        Continuar con la confirmación
      </Link>
      <Link className="shop-order-button shop-order-button--info" to={browse}>
        Volver al catálogo
      </Link>
    </nav>
  );
}

export function EmptyCart({ resumeConfirmation }: { readonly resumeConfirmation: string | undefined }) {
  return (
    <section
      className="shop-unavailable shop-order-empty"
      aria-labelledby="order-empty-title"
    >
      <AdministrativeIconView name="cart" />
      <h2 id="order-empty-title">Tu carrito está vacío.</h2>
      {resumeConfirmation ? (
        <ReviewActions resumeConfirmation={resumeConfirmation} />
      ) : (
        <Link className="shop-button" to={browse}>
          Explorar el catálogo
        </Link>
      )}
    </section>
  );
}

function RequestMembership({
  code,
  pendingCodes,
}: {
  readonly code: string;
  readonly pendingCodes: readonly string[] | undefined;
}) {
  if (!pendingCodes) return null;
  const inRequest = pendingCodes.includes(code);
  return (
    <small className="shop-cart-request-membership" data-in-request={inRequest}>
      {inRequest ? "En la solicitud pendiente" : "No incluida en el pedido"}
    </small>
  );
}

export function CartContents({
  data,
  names,
  pendingCodes,
  resumeConfirmation,
  onRemove,
  disabled,
  form,
}: {
  readonly data: OrderCart;
  readonly names: Readonly<Record<string, string>>;
  readonly pendingCodes: readonly string[] | undefined;
  readonly resumeConfirmation: string | undefined;
  readonly onRemove: (code: string) => void;
  readonly disabled: boolean;
  readonly form: ReactNode;
}) {
  const quantity = data.items.length + data.unavailable.length;
  const base = data.items.reduce(
    (total, item) => total + item.basePriceCents,
    0,
  );
  const discount = base - data.totalCents;
  return (
    <div className="shop-cart-layout">
      <section
        className="shop-cart-selection"
        aria-labelledby="cart-selection-title"
      >
        <header className="shop-cart-selection-head">
          <h2 id="cart-selection-title">Prendas seleccionadas</h2>
          {resumeConfirmation ? (
            <ReviewActions resumeConfirmation={resumeConfirmation} />
          ) : (
            <Link
              to={browse}
              className="shop-order-button shop-order-button--info"
            >
              Volver al catálogo
            </Link>
          )}
        </header>
        {pendingCodes && (
          <p className="shop-order-muted">
            Agregar o quitar prendas en el carrito general no cambia la
            solicitud enviada por correo.
          </p>
        )}
        {data.unavailable.length > 0 && (
          <p className="shop-order-alert" data-tone="warning" role="status">
            <strong>Hay prendas que dejaron de estar disponibles.</strong>{" "}
            Quitalas para continuar con el pedido.
          </p>
        )}
        <ul className="shop-cart-lines">
          {data.items.map((item) => {
            const attributes = [
              item.size && `Talle ${item.size}`,
              item.color,
              item.brand,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li className="shop-cart-line" key={item.code}>
                <Link
                  className="shop-cart-photo"
                  to={itemUrl(item.code)}
                  aria-label={`Ver ficha de ${item.name}`}
                >
                  <Photo
                    src={item.photo.thumbnail}
                    alt=""
                    width={item.photo.width}
                    height={item.photo.height}
                  />
                </Link>
                <div className="shop-cart-item">
                  <Link to={itemUrl(item.code)} className="shop-cart-item-name">
                    {item.name}
                  </Link>
                  <RequestMembership code={item.code} pendingCodes={pendingCodes} />
                  {attributes && (
                    <p className="shop-order-muted">{attributes}</p>
                  )}
                  {item.promotionName && item.discountBasisPoints > 0 && (
                    <span className="shop-offer-label">
                      {item.promotionName}
                    </span>
                  )}
                  <Price item={item} />
                </div>
                <button
                  className="shop-order-button shop-order-button--danger"
                  type="button"
                  disabled={disabled}
                  aria-label={`Quitar ${item.name}`}
                  onClick={() => onRemove(item.code)}
                >
                  <AdministrativeIconView name="close" /> <span>Quitar</span>
                </button>
              </li>
            );
          })}
          {data.unavailable.map((code) => (
            <li
              className="shop-cart-line shop-cart-line--unavailable"
              key={code}
            >
              <div className="shop-cart-photo shop-cart-placeholder">
                <AdministrativeIconView name="tag" />
              </div>
              <div className="shop-cart-item">
                <strong>{names[code] ?? "Prenda del carrito"}</strong>
                <RequestMembership code={code} pendingCodes={pendingCodes} />
                <p className="shop-order-muted">No disponible en la tienda</p>
              </div>
              <button
                className="shop-order-button shop-order-button--danger"
                type="button"
                disabled={disabled}
                aria-label={`Quitar ${names[code] ?? "prenda no disponible"}`}
                onClick={() => onRemove(code)}
              >
                <AdministrativeIconView name="close" /> <span>Quitar</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section
        className="shop-cart-summary"
        aria-labelledby="cart-summary-title"
      >
        <header>
          <h2 id="cart-summary-title">Resumen del pedido</h2>
          <p className="shop-order-muted" role="status">
            {quantity}{" "}
            {quantity === 1 ? "prenda seleccionada" : "prendas seleccionadas"}
          </p>
        </header>
        <dl className="shop-cart-totals">
          {discount > 0 && (
            <>
              <div>
                <dt>Subtotal de prendas disponibles</dt>
                <dd>{ars(base)}</dd>
              </div>
              <div>
                <dt>Descuentos</dt>
                <dd>−{ars(discount)}</dd>
              </div>
            </>
          )}
          <div className="shop-cart-total">
            <dt>Total informativo vigente</dt>
            <dd aria-live="polite">{ars(data.totalCents)}</dd>
          </div>
        </dl>
        <CartTerms />
        {form}
      </section>
    </div>
  );
}

export function ReviewOrderDialog({
  open,
  cart,
  name,
  dni,
  email,
  onCancel,
  onExit,
  onConfirm,
}: {
  readonly open: boolean;
  readonly cart: OrderCart;
  readonly name: string;
  readonly dni: string;
  readonly email: string;
  readonly onCancel: () => void;
  readonly onExit: () => void;
  readonly onConfirm: () => void;
}) {
  const titleId = useId();
  return (
    <ShopDialog
      open={open}
      onClose={onCancel}
      onExit={onExit}
      titleId={titleId}
      variant="confirmation"
      className="shop-order-review"
    >
      <header>
        <h2 id={titleId}>Revisá tu pedido</h2>
        <button
          type="button"
          className="shop-icon-button shop-close-button"
          aria-label="Cerrar revisión del pedido"
          title="Cerrar revisión del pedido"
          onClick={onCancel}
        >
          <AdministrativeIconView name="close" />
        </button>
      </header>
      <div className="shop-order-review-body">
        <dl className="shop-order-review-contact">
          <div>
            <dt>Nombre</dt>
            <dd>{name}</dd>
          </div>
          <div>
            <dt>DNI</dt>
            <dd>{dni}</dd>
          </div>
          <div>
            <dt>Correo electrónico</dt>
            <dd>{email}</dd>
          </div>
        </dl>
        <h3>Prendas seleccionadas ({cart.items.length})</h3>
        <ul>
          {cart.items.map((item) => (
            <li key={item.code}>
              <span>
                {item.name} <small>#{item.code}</small>
              </span>
              <strong>{ars(item.finalPriceCents)}</strong>
            </li>
          ))}
        </ul>
        <dl className="shop-cart-totals">
          <div className="shop-cart-total">
            <dt>Total informativo</dt>
            <dd>{ars(cart.totalCents)}</dd>
          </div>
        </dl>
        <CartTerms />
      </div>
      <footer>
        <button
          type="button"
          className="shop-order-button"
          data-initial-focus
          onClick={onCancel}
        >
          Cancelar
        </button>
        <button type="button" className="shop-button" onClick={onConfirm}>
          Enviar correo de confirmación
        </button>
      </footer>
    </ShopDialog>
  );
}

export function OrderConfirmation({
  receipt,
  headingRef,
  backToCart,
}: {
  readonly receipt: OrderReceipt;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly backToCart: () => void;
}) {
  const mail = visitorMailStatus[receipt.mail];
  return (
    <section
      className="shop-unavailable shop-order-confirmation"
      aria-labelledby="cart-title"
    >
      <span className="shop-order-confirmation-icon">
        <AdministrativeIconView name="check" />
      </span>
      <h1 id="cart-title" tabIndex={-1} ref={headingRef}>
        Pedido registrado
      </h1>
      <p>
        Presentá este código en el local. También puede presentarlo otra
        persona.
      </p>
      <div className="shop-receipt">
        <div className="shop-receipt-code">
          <div>
            <span className="shop-order-muted">Código del pedido</span>
            <p className="shop-order-code">{receipt.code}</p>
          </div>
          <CopyOrderCode code={receipt.code} />
        </div>
        <dl className="shop-receipt-dates">
          <div>
            <dt>Generado</dt>
            <dd>
              <OrderDate value={receipt.createdAt} />
            </dd>
          </div>
          {["pending", "expired"].includes(receipt.status) && (
            <div>
              <dt>{receipt.status === "expired" ? "Venció" : "Vence"}</dt>
              <dd>
                <OrderDate value={receipt.expiresAt} />
              </dd>
            </div>
          )}
        </dl>
        {receipt.status !== "pending" && <OrderBadge status={receipt.status} />}
      </div>
      <div
        className="shop-order-alert shop-receipt-mail"
        data-tone={receipt.mail === "accepted" ? "info" : "warning"}
      >
        <div role="status">
          <strong>{mail.title}</strong>
          <p>{mail.text}</p>
        </div>
      </div>
      <p className="shop-order-muted">
        La vigencia es de {OrderValidityDays} días corridos. El pedido no
        reserva prendas ni congela precios. El pago y el retiro se realizan en
        el local.
      </p>
      <div className="shop-order-actions">
        <button
          type="button"
          className="shop-order-button shop-order-button--info"
          onClick={backToCart}
        >
          Volver al carrito
        </button>
        <Link className="shop-button" to={browse}>
          Seguir viendo prendas
        </Link>
      </div>
    </section>
  );
}
