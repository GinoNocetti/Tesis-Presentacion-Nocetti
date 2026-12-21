import { useEffect, useState, type Ref } from "react";
import type { OrderRequestStatus } from "@reinventarse/contracts";
import { OrderDate } from "./OrderPresentation.js";

const messages = {
  pending: "Estamos enviando el enlace de confirmación.",
  accepted:
    "Buscá el enlace en tu correo. Revisá también la carpeta de correo no deseado.",
  failed: "El correo no pudo enviarse. Podés solicitar otro enlace.",
  uncertain:
    "El envío quedó sin confirmar. Revisá tu correo antes de solicitar otro enlace.",
} as const;

export function OrderRequestNotice({
  status,
  headingRef,
  resending,
  onResend,
  onNewRequest,
}: {
  readonly status: Extract<
    OrderRequestStatus,
    { state: "awaiting_confirmation" }
  >;
  readonly headingRef: Ref<HTMLHeadingElement>;
  readonly resending: boolean;
  readonly onResend: () => void;
  readonly onNewRequest: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  const next = Date.parse(status.resendAt);
  useEffect(() => {
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.max(0, next - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [next]);
  return (
    <section
      className="shop-cart-summary shop-order-request-notice"
      aria-labelledby="order-request-title"
    >
      <h2 id="order-request-title" tabIndex={-1} ref={headingRef}>
        Confirmá tu pedido por correo
      </h2>
      <p role="status">{messages[status.mail]}</p>
      <p>
        Podés confirmar hasta el <OrderDate value={status.expiresAt} />.
      </p>
      {status.remainingResends === 0 && (
        <p>Ya solicitaste todos los reenvíos disponibles para este pedido.</p>
      )}
      {status.remainingResends > 0 && now < next && (
        <p className="shop-order-muted">
          El reenvío está disponible un minuto después de solicitar el último enlace.
        </p>
      )}
      <div className="shop-order-actions shop-order-request-actions">
        <button
          type="button"
          className="shop-order-button"
          disabled={resending}
          onClick={onNewRequest}
        >
          Preparar otra solicitud
        </button>
        {status.remainingResends > 0 && (
          <button
            type="button"
            className="shop-order-button shop-order-button--info"
            disabled={now < next || resending}
            onClick={onResend}
          >
            {resending ? "Solicitando enlace…" : "Pedir otro enlace"}
          </button>
        )}
      </div>
    </section>
  );
}
