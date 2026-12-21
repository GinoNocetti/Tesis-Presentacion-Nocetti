import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError } from "../../shared/api-client.js";
import { FormField } from "../../shared/ui/FormField.js";
import { money } from "../f10/catalog-client.js";
import { useCart } from "./cart-state.js";
import { OrderConfirmation } from "./CartPresentation.js";
import { OrderBadge, OrderDate } from "./OrderPresentation.js";
import { useRecentOrders } from "./RecentOrders.js";
import {
  cancelOrderRequest,
  cartPath,
  confirmOrderRequest,
  lookupOrder,
  previewOrderConfirmation,
} from "./orders-client.js";

const ars = (cents: number) => money.format(cents / 100);

export function OrderLookup({ initialCode = "" }: { readonly initialCode?: string }) {
  const { hash } = useLocation();
  const [input, setInput] = useState(initialCode);
  const [code, setCode] = useState(initialCode);
  const [invalid, setInvalid] = useState(false);
  const query = useQuery({
    queryKey: ["shop", "public-order", code],
    queryFn: ({ signal }) => lookupOrder(code, signal),
    enabled: Boolean(code),
    staleTime: 0,
    retry: false,
  });
  const order = query.data;
  useEffect(() => {
    if (hash !== "#consultar-pedido") return;
    const frame = requestAnimationFrame(() =>
      document.getElementById("consultar-pedido")?.scrollIntoView(),
    );
    return () => cancelAnimationFrame(frame);
  }, [hash]);
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = input.trim().toUpperCase();
    if (!/^P-[A-F0-9]{12}$/u.test(next)) {
      setInvalid(true);
      setCode("");
      return;
    }
    if (next === code) void query.refetch();
    else setCode(next);
  }
  return (
    <section
      className="shop-recent-orders"
      id="consultar-pedido"
      aria-labelledby="shop-order-lookup-title"
    >
      <h2 id="shop-order-lookup-title">Consultar un pedido por código</h2>
      <form className="shop-order-form shop-order-lookup-form" noValidate onSubmit={search}>
        <FormField
          id="shop-order-code-input"
          label="Código del pedido"
          required
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="P-000000000000"
          maxLength={24}
          value={input}
          {...(invalid
            ? {
                errorMessage:
                  "Ingresá el código completo que recibiste por correo.",
              }
            : {})}
          onChange={(event) => {
            setInput(event.currentTarget.value);
            setInvalid(false);
          }}
        />
        <button
          type="submit"
          className="shop-button"
          disabled={query.isFetching}
        >
          {query.isFetching ? "Consultando…" : "Consultar pedido"}
        </button>
        {query.isError && (
          <p className="form-field__error shop-order-lookup-error" role="alert">
            {query.error.message}
          </p>
        )}
      </form>
      {order && !query.isError && (
        <article className="shop-recent-card">
          <header className="shop-recent-card-head">
            <strong>{order.code}</strong>
            <OrderBadge status={order.status} />
          </header>
          <dl className="shop-recent-data">
            <div>
              <dt>Generado</dt>
              <dd>
                <OrderDate value={order.createdAt} />
              </dd>
            </div>
            {["pending", "expired"].includes(order.status) && (
              <div>
                <dt>{order.status === "expired" ? "Venció" : "Vence"}</dt>
                <dd>
                  <OrderDate value={order.expiresAt} />
                </dd>
              </div>
            )}
            <div>
              <dt>Total informado al generar</dt>
              <dd>{ars(order.totalCents)}</dd>
            </div>
          </dl>
          <ul className="shop-order-public-lines">
            {order.lines.map((line) => (
              <li key={line.code}>
                <span>
                  <strong>{line.name}</strong> · {ars(line.informedCents)}
                </span>
                {line.includedInSale ? (
                  <small>Incluida en la venta</small>
                ) : (
                  !line.available && <small>Ya no está disponible</small>
                )}
              </li>
            ))}
          </ul>
          <p className="shop-order-muted">
            Las prendas no quedan reservadas y los precios se revisan al comprar
            en el local.
          </p>
        </article>
      )}
    </section>
  );
}

const confirmationQueryKey = (token: string) => ["shop", "order-confirmation", token] as const;

export function useConfirmationPreview(token: string) {
  return useQuery({
    queryKey: confirmationQueryKey(token),
    queryFn: ({ signal }) => previewOrderConfirmation(token, signal),
    enabled: /^[a-f0-9-]{36}\.[1-4]\.[A-Za-z0-9_-]{43}$/u.test(token),
    retry: false,
    gcTime: 0,
    refetchInterval: ({ state }) =>
      state.data?.state === "confirmed" && state.data.order.mail === "pending"
        ? 8_000
        : false,
  });
}

export function ConfirmOrderPage() {
  const { hash } = useLocation();
  const token = hash.slice(1);
  const navigate = useNavigate();
  const cart = useCart();
  const client = useQueryClient();
  const { add: remember } = useRecentOrders();
  const markConfirmed = cart?.markConfirmed;
  const rememberReviewContext = cart?.setReviewedRequest;
  const heading = useRef<HTMLHeadingElement>(null);
  const preview = useConfirmationPreview(token);
  const confirmation = useMutation({
    mutationFn: (revision: string) => confirmOrderRequest(token, revision),
    onSuccess: (order) =>
      client.setQueryData(confirmationQueryKey(token), { state: "confirmed", order }),
    onError: (error) => {
      if (
        error instanceof ApiClientError &&
        error.code === "ORDER_CART_CHANGED"
      )
        void preview.refetch();
    },
  });
  const cancellation = useMutation({
    mutationFn: () => cancelOrderRequest(token),
    onSuccess: () => {
      rememberReviewContext?.(null);
      void navigate(cartPath, {
        replace: true,
        state: { cancelledOrderRequest: true },
      });
    },
    onError: (error) => {
      if (error instanceof ApiClientError && [404, 409, 410].includes(error.status))
        void preview.refetch();
    },
  });
  const data = preview.data;
  const receipt = data?.state === "confirmed" ? data.order : null;
  const lastSaved = useRef<string>(undefined);
  useEffect(() => {
    if (receipt && lastSaved.current !== receipt.code) {
      lastSaved.current = receipt.code;
      remember(receipt.code);
      markConfirmed?.(receipt);
      heading.current?.focus({ preventScroll: true });
    }
  }, [receipt, remember, markConfirmed]);
  if (receipt)
    return (
      <OrderConfirmation
        receipt={receipt}
        headingRef={heading}
        backToCart={() => void navigate(cartPath)}
      />
    );
  return (
    <section
      className="shop-order-content"
      aria-labelledby="order-email-confirm-title"
    >
      <h1 id="order-email-confirm-title">Confirmar pedido</h1>
      {preview.fetchStatus !== "idle" && preview.isPending && (
        <p role="status">Consultando la solicitud…</p>
      )}
      {(preview.isError ||
        (!data && preview.fetchStatus === "idle" && preview.isPending)) && (
        <p role="alert">
          {preview.error?.message ??
            "Este enlace de confirmación no es válido."}
        </p>
      )}
      {data?.state === "review" && (
        <div className="shop-cart-summary">
          <h2>Revisá las prendas antes de confirmar</h2>
          {data.unavailableLines.length > 0 && (
            <p className="shop-order-alert" data-tone="warning" role="status">
              {data.cart.items.length > 0
                ? "Podés confirmar el pedido solo con las prendas disponibles."
                : "Ninguna prenda de esta solicitud sigue disponible."}
            </p>
          )}
          {data.pricesChanged && (
            <p className="shop-order-alert" data-tone="warning" role="status">
              Cambió el precio o la promoción de una o más prendas. El total anterior era de{" "}
              {ars(data.originalTotalCents)}. Revisá el total vigente antes de confirmar.
            </p>
          )}
          {data.cart.items.length > 0 && (
            <section className="shop-confirmation-lines" aria-labelledby="order-available-title">
              <h3 id="order-available-title">Prendas disponibles</h3>
              <ul className="shop-order-public-lines">
                {data.cart.items.map((item) => (
                  <li key={item.code}>
                    <strong>{item.name}</strong>
                    <span>
                      {ars(item.finalPriceCents)}
                      {item.promotionName ? ` · ${item.promotionName}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.unavailableLines.length > 0 && (
            <section className="shop-confirmation-lines shop-confirmation-lines--unavailable" aria-labelledby="order-unavailable-title">
              <h3 id="order-unavailable-title">Prendas no disponibles</h3>
              <ul className="shop-order-public-lines">
                {data.unavailableLines.map(({ code, name }) => (
                  <li key={code}>
                    <strong>{name ?? "Prenda de la solicitud"}</strong>
                    <small>No disponible</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <dl className="shop-cart-totals">
            <div className="shop-cart-total">
              <dt>Total informativo vigente</dt>
              <dd>{ars(data.cart.totalCents)}</dd>
            </div>
          </dl>
          <p>
            El pedido dura 14 días desde la confirmación. Las prendas se pagan
            en el local, según disponibilidad y precio al momento de comprar.
          </p>
          {confirmation.isError && (
            <p role="alert">{confirmation.error.message}</p>
          )}
          {cancellation.isError && (
            <p role="alert">{cancellation.error.message}</p>
          )}
          <div className="shop-order-confirm-footer">
            <button
              type="button"
              className="shop-order-button shop-order-button--danger"
              disabled={cancellation.isPending || confirmation.isPending || preview.isFetching || preview.isError}
              onClick={() => cancellation.mutate()}
            >
              {cancellation.isPending ? "Cancelando…" : "Cancelar solicitud"}
            </button>
            <div className="shop-order-actions shop-order-confirm-actions shop-order-confirm-pair">
              <Link
                className="shop-order-button"
                to={cartPath}
                onClick={() => {
                  if (!preview.isError) rememberReviewContext?.({ token, edited: false });
                }}
              >
                Volver al carrito
              </Link>
              {data.cart.items.length > 0 && (
                <button
                  type="button"
                  className="shop-button"
                  disabled={
                    confirmation.isPending ||
                    cancellation.isPending ||
                    preview.isFetching ||
                    preview.isError
                  }
                  onClick={() => confirmation.mutate(data.cart.revision)}
                >
                  {confirmation.isPending
                    ? "Confirmando…"
                    : data.unavailableLines.length > 0
                      ? "Confirmar con las prendas disponibles"
                      : "Confirmar pedido"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {!data && !preview.isFetching && (
        <Link className="shop-order-button" to={cartPath}>
          Volver al carrito
        </Link>
      )}
    </section>
  );
}
