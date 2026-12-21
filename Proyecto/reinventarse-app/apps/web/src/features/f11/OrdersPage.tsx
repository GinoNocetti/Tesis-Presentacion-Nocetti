import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import type { OrderMailState, StaffCapability } from "@reinventarse/contracts";
import { OrderDiscardReasonLimit } from "@reinventarse/contracts";
import { ApiClientError } from "../../shared/api-client.js";
import { AdministrativeIconView, EditDialog } from "../../shared/ui/AdministrativeUi.js";
import { useFeedback } from "../../shared/ui/Feedback.js";
import { useSession } from "../security/session-context.js";
import { MovementConsultation } from "../f05/MovementConsultation.js";
import { useMovementConsultation } from "../f05/movement-consultation.js";
import { OrderList } from "./OrderList.js";
import { OrderReview, sameOrderOffer } from "./OrderReview.js";
import { OrderBadge, OrderDate } from "./OrderPresentation.js";
import {
  discardOrder,
  fetchOrder,
  managementPath,
  saleFromOrderPath,
} from "./orders-client.js";
import "../f05/movements.css";
import "./orders.css";

const mailLabels: Record<OrderMailState, string> = {
  pending: "Pendiente de envío",
  accepted: "Aceptado por el servicio de correo",
  failed: "Envío fallido",
  uncertain: "Envío incierto",
};

function OrderView({
  actorId,
  csrf,
  can,
}: {
  readonly actorId: string;
  readonly csrf: string;
  readonly can: (capability: StaffCapability) => boolean;
}) {
  const canSell = can("sales.manage");
  const consultation = useMovementConsultation();
  const id = useParams().id ?? "";
  const navigate = useNavigate();
  const indexState = useLocation().state as { from?: string } | null;
  const back = indexState?.from
    ? { pathname: managementPath, search: indexState.from }
    : managementPath;
  const client = useQueryClient();
  const { notify } = useFeedback();
  const [discardOpen, setDiscardOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const query = useQuery({
    queryKey: ["orders", actorId, id],
    queryFn: ({ signal }) => fetchOrder(id, signal),
    staleTime: 30_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: ({ state }) =>
      state.data?.status === "pending" || state.data?.mail === "pending",
    refetchInterval: ({ state }) =>
      state.data?.status === "pending"
        ? Math.min(
            2_147_483_647,
            Math.max(1000, Date.parse(state.data.expiresAt) - Date.now()),
          )
        : false,
    retry: false,
  });
  const discard = useMutation({
    mutationFn: (reason: string) => discardOrder(id, csrf, reason),
    onSuccess: async () => {
      setNotice("");
      setDiscardOpen(false);
      notify({
        kind: "error",
        title: "Pedido descartado",
        message: "Podés consultarlo en el historial de Pedidos.",
        recentOnly: true,
        dismissible: false,
      });
      await client.invalidateQueries({ queryKey: ["orders", actorId] });
      heading.current?.focus({ preventScroll: true });
    },
    onError: (error) => {
      setReasonError(
        error instanceof ApiClientError &&
          error.status > 0 &&
          error.status < 500
          ? error.message
          : "Resultado incierto. Verificá el estado del pedido antes de repetir el descarte.",
      );
      void query.refetch();
    },
  });
  const order = query.data;
  const saleId = order?.saleId;
  const pending = order?.status === "pending";
  const showSale = Boolean(canSell && saleId);
  async function prepare(codes: string[]) {
    const {
      data: latest,
      isError,
      error,
    } = await query.refetch({ cancelRefetch: false });
    if (isError || !latest) {
      setNotice(
        error?.message ?? "No pudimos comprobar los datos vigentes del pedido.",
      );
      return;
    }
    if (latest.status !== "pending") {
      setNotice("El pedido ya no está pendiente. Revisá su estado actual.");
      return;
    }
    const changed = codes.some((code) => {
      const before = order?.lines.find((line) => line.code === code)?.current;
      const current = latest.lines.find((line) => line.code === code)?.current;
      return !current || !sameOrderOffer(before ?? null, current);
    });
    if (changed) return;
    setNotice("");
    const offers = Object.fromEntries(
      latest.lines
        .filter(({ code, current }) => current && codes.includes(code))
        .map(({ code, current }) => [code, current]),
    );
    void navigate(saleFromOrderPath(latest.id, codes), {
      state: { orderId: latest.id, offers },
    });
  }
  const backLink = (
    <Link
      to={back}
      className="button button--quiet button--small f11-back"
      aria-label="Volver a Pedidos"
    >
      <AdministrativeIconView name="chevron-left" /> Volver
    </Link>
  );

  return (
    <section className="f11-orders" aria-labelledby="f11-order-title">
      {notice && (
        <p className="message message--error" role="alert">
          {notice}
        </p>
      )}
      <section className="surface-card f11-panel f11-detail">
        <header className="f11-detail-heading">
          <div>
            <h1 id="f11-order-title" ref={heading} tabIndex={-1}>
              {order ? `Pedido ${order.code}` : "Pedido"}
            </h1>
            {order && <OrderBadge status={order.status} />}
          </div>
          {backLink}
        </header>
        {query.isPending ? (
          <p role="status">Cargando pedido…</p>
        ) : !order && query.isError ? (
          <div role="alert">
            <p>{query.error.message}</p>
            <button
              type="button"
              className="button button--quiet"
              onClick={() => void query.refetch()}
            >
              Reintentar
            </button>
          </div>
        ) : (
          order && (
            <>
              <dl className="f11-facts f11-facts--identity">
                <div>
                  <dt>Nombre</dt>
                  <dd>{order.name}</dd>
                </div>
                <div>
                  <dt>Apellido</dt>
                  <dd>{order.surname ?? "Sin registro"}</dd>
                </div>
                <div>
                  <dt>DNI</dt>
                  <dd>{order.dni ?? "Sin registro"}</dd>
                </div>
                <div>
                  <dt>Correo electrónico</dt>
                  <dd>{order.email}</dd>
                </div>
                <div>
                  <dt>Correo de confirmación</dt>
                  <dd>
                    <span className="f11-mail-status" data-mail={order.mail}>
                      {mailLabels[order.mail]}
                    </span>
                  </dd>
                </div>
              </dl>
              <dl className="f11-facts">
                <div>
                  <dt>Generado</dt>
                  <dd>
                    <OrderDate value={order.createdAt} />
                  </dd>
                </div>
                {(pending || order.status === "expired") && (
                  <div>
                    <dt>Vencimiento</dt>
                    <dd>
                      <OrderDate value={order.expiresAt} />
                    </dd>
                  </div>
                )}
                {order.closedAt && order.status !== "expired" && (
                  <div>
                    <dt>Cierre</dt>
                    <dd>
                      <OrderDate value={order.closedAt} />
                    </dd>
                  </div>
                )}
                {order.closedBy && (
                  <div>
                    <dt>Responsable del cierre</dt>
                    <dd>{order.closedBy}</dd>
                  </div>
                )}
                {order.status === "discarded" && (
                  <div className="f11-discard-reason">
                    <dt>Motivo del descarte</dt>
                    <dd>{order.discardReason ?? "Sin motivo registrado"}</dd>
                  </div>
                )}
                {saleId && (
                  <div>
                    <dt>Venta vinculada</dt>
                    <dd>{saleId.slice(0, 8)}</dd>
                  </div>
                )}
              </dl>
              {(pending || showSale) && (
                <div className="f11-actions">
                  {pending && (
                    <button
                      type="button"
                      className="button button--danger-quiet"
                      disabled={discard.isPending || query.isFetching}
                      onClick={() => {
                        setReason("");
                        setReasonError("");
                        setDiscardOpen(true);
                      }}
                    >
                      Descartar pedido
                    </button>
                  )}
                  {showSale && saleId && (
                    <button
                      type="button"
                      className="button button--quiet f11-button-info"
                      onClick={() =>
                        consultation.open({ kind: "venta", id: saleId })
                      }
                    >
                      <AdministrativeIconView name="view" /> Ver venta
                    </button>
                  )}
                </div>
              )}
            </>
          )
        )}
      </section>
      {order && (
        <OrderReview
          key={order.id}
          order={order}
          canSell={canSell}
          checking={query.isFetching || discard.isPending}
          onPrepare={(codes) => void prepare(codes)}
        />
      )}
      {order && (
        <EditDialog
          open={discardOpen}
          centered
          fitVisualViewport
          title={`Descartar pedido ${order.code}`}
          description="El pedido quedará registrado como descartado en el historial. El motivo quedará disponible para el equipo de Gestión."
          closeLabel="Cerrar confirmación de descarte"
          onRequestClose={() => {
            if (!discard.isPending) setDiscardOpen(false);
          }}
        >
          <form
            className="f11-discard-form"
            noValidate
            aria-busy={discard.isPending}
            onSubmit={(event) => {
              event.preventDefault();
              if (discard.isPending || !pending) return;
              const trimmed = reason.trim();
              if (!trimmed) {
                setReasonError("Ingresá el motivo del descarte.");
                event.currentTarget.querySelector("textarea")?.focus();
                return;
              }
              setReasonError("");
              discard.mutate(trimmed);
            }}
          >
            <div className="form-field">
              <label htmlFor="f11-discard-reason">
                Motivo del descarte <span aria-hidden="true">*</span>
              </label>
              <textarea
                id="f11-discard-reason"
                rows={3}
                required
                maxLength={OrderDiscardReasonLimit}
                value={reason}
                disabled={discard.isPending}
                aria-invalid={Boolean(reasonError)}
                aria-describedby={reasonError ? "f11-discard-error" : undefined}
                onChange={(event) => {
                  setReason(event.currentTarget.value);
                  setReasonError("");
                }}
              />
              {reasonError && (
                <p className="form-field__error" id="f11-discard-error" role="alert">
                  {reasonError}
                </p>
              )}
            </div>
            <div className="f11-actions">
              <button type="button" className="button button--quiet" disabled={discard.isPending} onClick={() => setDiscardOpen(false)}>
                Cancelar
              </button>
              <button type="submit" className="button button--danger" disabled={discard.isPending || !pending}>
                {discard.isPending ? "Descartando…" : "Confirmar descarte"}
              </button>
            </div>
          </form>
        </EditDialog>
      )}
      {canSell && saleId && (
        <MovementConsultation
          {...consultation}
          visible={
            consultation.visible &&
            Boolean(
              consultation.previous ||
              (consultation.detail?.kind === "venta" &&
                consultation.detail.id === saleId),
            )
          }
          csrf={csrf}
          canSeeSales
          canInventory={can("inventory.manage")}
          canStatement={can("supplierAccount.statement")}
          canPayout={can("supplierPayout.manage")}
          canAdjust={can("supplierBalance.adjust")}
          withinStatement={false}
          inlineWithdrawal={false}
        />
      )}
    </section>
  );
}

export function OrdersPage() {
  const { session } = useSession();
  if (!session)
    return <p role="status">Iniciá sesión para gestionar pedidos.</p>;
  const can = (cap: StaffCapability) =>
    session.actor.role === "socia" || session.actor.capabilities.includes(cap);
  if (!can("orders.manage"))
    return (
      <p role="alert">Tu cuenta no tiene permiso para gestionar pedidos.</p>
    );
  return (
    <Routes key={session.actor.id}>
      <Route index element={<OrderList actorId={session.actor.id} />} />
      <Route
        path=":id"
        element={
          <OrderView
            actorId={session.actor.id}
            csrf={session.csrfToken}
            can={can}
          />
        }
      />
    </Routes>
  );
}
