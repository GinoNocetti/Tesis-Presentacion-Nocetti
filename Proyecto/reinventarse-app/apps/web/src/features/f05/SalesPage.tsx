import { Link, useLocation, useSearchParams } from "react-router";
import type { OrderDetail } from "@reinventarse/contracts";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { orderDetailPath } from "../f11/orders-client.js";
import { useFeedback } from "../../shared/ui/Feedback.js";
import { SaleForm } from "./SaleForm.js";
import { SaleHistory } from "./SaleHistory.js";
import { MovementConsultation } from "./MovementConsultation.js";
import { useMovementConsultation } from "./movement-consultation.js";
import "./sales.css";

export function SalesPage({
  actorId,
  csrf,
  canInventory,
  canStatement,
  canPayout,
  canAdjust,
}: {
  readonly actorId: string;
  readonly csrf: string;
  readonly canInventory: boolean;
  readonly canStatement: boolean;
  readonly canPayout: boolean;
  readonly canAdjust: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const { notify } = useFeedback();
  const consultation = useMovementConsultation();
  const history = consultation.visible || params.get("vista") === "historial";
  const orderId = params.get("pedido") || undefined;
  const orderState = useLocation().state as {
    orderId: string;
    offers: Record<string, OrderDetail["lines"][number]["current"]>;
  } | null;
  const stagedCodes = params.get("prendas") ?? "";
  const orderCodes = [...new Set(stagedCodes.split(",").filter((code) => /^[1-9][0-9]{0,18}$/u.test(code)))].slice(0, 50);
  const orderParams: Record<string, string> = orderId ? { pedido: orderId, prendas: stagedCodes } : {};
  return (
    <div className="sales-page">
      <div
        className="f03-reception-tabs"
        role="group"
        aria-label="Vistas de Ventas"
      >
        <button
          type="button"
          className="f03-reception-tabs__button"
          aria-pressed={!history}
          onClick={() => setParams(orderParams)}
        >
          Preparar venta
        </button>
        <button
          type="button"
          className="f03-reception-tabs__button"
          aria-pressed={history}
          onClick={() => setParams({ ...orderParams, vista: "historial" })}
        >
          Historial de ventas
        </button>
      </div>
      <div hidden={history}>
        <h1 id="sale-form-heading" className="visually-hidden">
          Preparar venta
        </h1>
        {orderId && (
          <div className="surface-card sale-order-return">
            <span><AdministrativeIconView name="cart" /> <strong>Venta desde pedido</strong></span>
            <Link className="button button--quiet button--small" to={orderDetailPath(orderId)}>
              <AdministrativeIconView name="chevron-left" /> Volver al pedido
            </Link>
          </div>
        )}
        <SaleForm
          key={orderId ? `${orderId}:${stagedCodes}` : "physical"}
          actorId={actorId}
          csrf={csrf}
          active={!history}
          {...(orderId
            ? {
                order: {
                  id: orderId,
                  codes: orderCodes,
                  ...(orderState?.orderId === orderId ? { offers: orderState.offers } : {}),
                },
              }
            : {})}
          onConfirmed={(saleId) => {
            notify({
              kind: "success",
              title: "Venta confirmada",
              message: `Referencia ${saleId.slice(0, 8)}`,
            });
            setParams({
              vista: "historial",
              detalle: "venta",
              referencia: saleId,
            });
          }}
        />
      </div>
      <div hidden={!history}>
        <h1 className="visually-hidden">Historial de ventas</h1>
        <SaleHistory
          active={history}
          openSale={(id) => consultation.open({ kind: "venta", id })}
        />
      </div>
      <MovementConsultation
        {...consultation}
        {...{ csrf, canInventory, canStatement, canPayout, canAdjust }}
        canSeeSales
        withinStatement={false}
        inlineWithdrawal={false}
      />
    </div>
  );
}
