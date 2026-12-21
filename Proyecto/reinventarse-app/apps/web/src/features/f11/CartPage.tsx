import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { OrderDniPattern } from "@reinventarse/contracts";
import type {
  CreateOrderRequest,
  OrderCart,
  OrderRequestStatus,
} from "@reinventarse/contracts";
import { ApiClientError } from "../../shared/api-client.js";
import { FormField } from "../../shared/ui/FormField.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { useFeedback } from "../../shared/ui/Feedback.js";
import {
  CartContents,
  EmptyCart,
  OrderConfirmation,
  ReviewOrderDialog,
} from "./CartPresentation.js";
import { useCart } from "./cart-state.js";
import {
  cartPath,
  fetchOrderRequest,
  orderConfirmationPath,
  resendOrderRequest,
  reviewCart,
  submitOrder,
} from "./orders-client.js";
import "./orders.css";
import { RecentOrders, useRecentOrders } from "./RecentOrders.js";
import { OrderLookup, useConfirmationPreview } from "./PublicOrders.js";
import { OrderRequestNotice } from "./OrderRequestNotice.js";

const attemptKey = "reinventarse.shop.order-attempt.v1";
type Attempt = { key: string };

function loadAttempt(): Attempt | null {
  try {
    const attempt = JSON.parse(
      sessionStorage.getItem(attemptKey) ?? "null",
    ) as Attempt | null;
    return attempt && typeof attempt.key === "string" ? attempt : null;
  } catch {
    return null;
  }
}

function clearStoredAttempt(key: string) {
  try {
    if (loadAttempt()?.key === key) sessionStorage.removeItem(attemptKey);
  } catch {
    // Storage can be unavailable in this browser.
  }
}

export function AddToCart({ code, name }: { readonly code: string; readonly name: string }) {
  const cart = useCart();
  const { notify } = useFeedback();
  const addedLink = useRef<HTMLAnchorElement>(null);
  if (!cart?.accepting) return null;
  const selected = cart.codes.includes(code);
  return selected ? (
    <Link
      ref={addedLink}
      className="shop-button shop-order-add"
      data-added="true"
      to={cartPath}
      aria-label="Agregada · Ver carrito"
      title="Agregada · Ver carrito"
    >
      <AdministrativeIconView name="cart" />
      <span>Agregada · Ver carrito</span>
    </Link>
  ) : (
    <button
      type="button"
      className="shop-button shop-order-add"
      aria-label="Agregar al carrito"
      title="Agregar al carrito"
      onClick={() => {
        if (cart.add(code, name)) {
          notify({
            kind: "success",
            title: "Prenda agregada al carrito",
            message: "",
            recentOnly: true,
            dismissible: false,
          });
          requestAnimationFrame(() => addedLink.current?.focus());
        } else {
          notify({
            kind: "warning",
            title: "El carrito está lleno",
            message: "Quitá una prenda para agregar otra.",
            recentOnly: true,
            dismissible: false,
          });
        }
      }}
    >
      <AdministrativeIconView name="cart" />
      <span>Agregar al carrito</span>
    </button>
  );
}

export function CartPage() {
  const cart = useCart();
  const codes = cart?.codes ?? [];
  const lastOrder = cart?.lastOrder;
  const duplicate = lastOrder?.active && codes.length === lastOrder.codes.length &&
    codes.every((code) => lastOrder.codes.includes(code)) ? lastOrder : null;
  const markConfirmed = cart?.markConfirmed;
  const rememberNames = cart?.rememberNames;
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as {
    lookupOrder?: unknown;
    cancelledOrderRequest?: boolean;
  } | null;
  const cancelledOrderRequest = state?.cancelledOrderRequest === true;
  const reviewedRequest = cart?.reviewedRequest;
  const resumeConfirmation = reviewedRequest
    ? `${orderConfirmationPath}#${reviewedRequest.token}`
    : undefined;
  const lookupCode = typeof state?.lookupOrder === "string" &&
    /^P-[A-F0-9]{12}$/u.test(state.lookupOrder) ? state.lookupOrder : undefined;
  const { notify } = useFeedback();
  const [attempt, setAttempt] = useState(loadAttempt);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const client = useQueryClient();
  const requestKey = ["shop", "order-request", attempt?.key] as const;
  const request = useQuery({
    queryKey: requestKey,
    queryFn: ({ signal }) => fetchOrderRequest(attempt!.key, signal),
    enabled: Boolean(attempt) && !submitting,
    retry: false,
    refetchInterval: ({ state }) => {
      if (
        state.error instanceof ApiClientError &&
        [404, 410].includes(state.error.status)
      )
        return false;
      if (state.data?.state === "confirmed")
        return state.data.order.mail === "pending" ? 8_000 : false;
      return state.data?.mail === "pending" ? 6_000 : 30_000;
    },
  });
  const receipt = !reviewedRequest && !cancelledOrderRequest && request.data?.state === "confirmed"
    ? request.data.order
    : null;
  const requestStatus =
    request.error instanceof ApiClientError ? request.error.status : undefined;
  const requestMissing = requestStatus === 404;
  const requestExpired = requestStatus === 410;
  const pendingRequest =
    !requestMissing &&
    !requestExpired &&
    request.data?.state === "awaiting_confirmation"
      ? request.data
      : null;
  const linkedRequest = useConfirmationPreview(reviewedRequest?.token ?? "");
  const linkedOffer = !linkedRequest.isError && linkedRequest.data?.state === "review"
    ? linkedRequest.data.cart
    : null;
  const forgetReviewedRequest = cart?.setReviewedRequest;
  useEffect(() => {
    const error = linkedRequest.error;
    if (
      linkedRequest.data?.state === "confirmed" ||
      (error instanceof ApiClientError && [404, 410].includes(error.status))
    ) forgetReviewedRequest?.(null);
  }, [linkedRequest.data?.state, linkedRequest.error, forgetReviewedRequest]);
  const linkedCodes = linkedOffer
    ? [...linkedOffer.items.map(({ code }) => code), ...linkedOffer.unavailable]
    : undefined;
  const showRequestNotice = !reviewedRequest && !cancelledOrderRequest;
  const pendingCodes = reviewedRequest
    ? linkedCodes
    : showRequestNotice ? pendingRequest?.codes : undefined;
  const canStartRequest = reviewedRequest
    ? reviewedRequest.edited
    : cancelledOrderRequest || !attempt || requestMissing;
  const { refetch: checkRequest } = request;
  const { refetch: checkLinkedRequest } = linkedRequest;
  const observedCode = useRef(lastOrder?.code);
  useEffect(() => {
    if (observedCode.current === lastOrder?.code) return;
    observedCode.current = lastOrder?.code;
    if (!lastOrder) return;
    if (pendingRequest) void checkRequest();
    if (linkedOffer) void checkLinkedRequest();
  }, [lastOrder, pendingRequest, linkedOffer, checkRequest, checkLinkedRequest]);
  const recent = useRecentOrders();
  const [message, setMessage] = useState("");
  const [cartWarning, setCartWarning] = useState(false);
  const [name, setName] = useState("");
  const [surname, setSurname] = useState("");
  const [dni, setDni] = useState("");
  const [email, setEmail] = useState("");
  const [reviewed, setReviewed] = useState<{
    body: CreateOrderRequest;
    cart: OrderCart;
  } | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const pendingTitle = useRef<HTMLHeadingElement>(null);
  const review = useQuery({
    queryKey: ["shop", "order-cart", codes],
    queryFn: ({ signal }) => reviewCart(codes, signal),
    enabled: codes.length > 0 && cart?.accepting === true && !receipt,
    staleTime: 0,
    retry: false,
  });
  const available = review.data?.items;
  useEffect(() => {
    if (available) rememberNames?.(available);
  }, [available, rememberNames]);
  useEffect(() => {
    if (receipt) markConfirmed?.(receipt);
  }, [receipt, markConfirmed]);
  const [lastReview, setLastReview] = useState<{
    selection: string;
    revision: string;
    changed: boolean;
  } | null>(null);
  const selection = codes.join(",");
  if (
    review.data &&
    (lastReview?.selection !== selection ||
      lastReview?.revision !== review.data.revision)
  )
    setLastReview({
      selection,
      revision: review.data.revision,
      changed: lastReview?.selection === selection,
    });
  function remember(value: Attempt) {
    setAttempt(value);
    try {
      sessionStorage.setItem(attemptKey, JSON.stringify(value));
    } catch {
      // The current tab still has the token in memory.
    }
  }

  function clear(key: string) {
    setAttempt((current) => (current?.key === key ? null : current));
    clearStoredAttempt(key);
  }
  useEffect(() => {
    if (cancelledOrderRequest && attempt && requestMissing) clearStoredAttempt(attempt.key);
  }, [cancelledOrderRequest, attempt, requestMissing]);

  const send = useMutation({
    mutationFn: ({ key, body }: { key: string; body: CreateOrderRequest }) =>
      submitOrder(key, body),
    onSuccess: (status, { key }) => {
      client.setQueryData<OrderRequestStatus>(
        ["shop", "order-request", key],
        status,
      );
      recent.add(key);
      setMessage("");
      setName("");
      setSurname("");
      setDni("");
      setEmail("");
    },
    onError: (error, { key }) => {
      if (
        error instanceof ApiClientError &&
        error.status > 0 &&
        error.status < 500 &&
        error.code !== "IDEMPOTENCY_CONFLICT"
      ) {
        clear(key);
        setMessage(error.message);
        setCartWarning(error.code === "ORDER_CART_CHANGED");
        if (error.code === "ORDER_CART_CHANGED") void review.refetch();
      } else {
        setMessage(
          "Todavía no pudimos verificar la solicitud. Consultá su estado antes de volver a enviarla.",
        );
        void request.refetch();
      }
    },
    onSettled: () => {
      inFlight.current = false;
      setSubmitting(false);
    },
  });

  const resend = useMutation({
    mutationFn: () => resendOrderRequest(attempt!.key),
    onSuccess: (status) => {
      client.setQueryData(requestKey, status);
      setMessage("");
    },
    onError: (error) => setMessage(error.message),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !review.data ||
      duplicate ||
      review.isFetching ||
      review.data.unavailable.length ||
      !canStartRequest ||
      reviewOpen ||
      inFlight.current ||
      !name.trim() ||
      !surname.trim() ||
      !new RegExp(OrderDniPattern).test(dni)
    )
      return;
    setReviewed({
      cart: review.data,
      body: {
        name: name.trim(),
        surname: surname.trim(),
        dni,
        email: email.trim(),
        codes,
        revision: review.data.revision,
      },
    });
    setReviewOpen(true);
  }

  function confirm() {
    if (!reviewOpen || !reviewed || inFlight.current) return;
    setReviewOpen(false);
    if (duplicate || !canStartRequest) return;
    if (!cart?.accepting || reviewed.body.codes.join(",") !== selection) {
      setCartWarning(true);
      setMessage(
        "El carrito cambió. Revisá las prendas antes de volver a confirmar.",
      );
      return;
    }
    const previousAttempt = reviewedRequest || cancelledOrderRequest ? null : attempt;
    const intent = previousAttempt ?? { key: crypto.randomUUID() };
    inFlight.current = true;
    setSubmitting(true);
    if (reviewedRequest) forgetReviewedRequest?.(null);
    if (cancelledOrderRequest) void navigate(cartPath, { replace: true });
    remember(intent);
    setMessage("");
    setCartWarning(false);
    send.mutate({
      key: intent.key,
      body: reviewed.body,
    });
  }

  const showingPending = showRequestNotice && pendingRequest !== null;
  const showingReceipt = receipt !== null;
  const dialogOpenOrClosing = reviewed !== null;
  const openingLookup = location.hash === "#consultar-pedido";
  useEffect(() => {
    if (dialogOpenOrClosing || (!showingPending && !showingReceipt)) return;
    if (showingPending && openingLookup) return;
    const frame = requestAnimationFrame(() => {
      if (showingPending) {
        pendingTitle.current?.focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: "instant" });
      } else {
        title.current?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [showingPending, showingReceipt, dialogOpenOrClosing, openingLookup]);

  const reviewDialog = reviewed && (
    <ReviewOrderDialog
      open={reviewOpen}
      cart={reviewed.cart}
      name={`${reviewed.body.name} ${reviewed.body.surname}`}
      dni={reviewed.body.dni}
      email={reviewed.body.email}
      onCancel={() => setReviewOpen(false)}
      onExit={() => setReviewed(null)}
      onConfirm={confirm}
    />
  );

  if (receipt)
    return (
      <>
        {reviewDialog}
        <OrderConfirmation
          receipt={receipt}
          headingRef={title}
          backToCart={() => {
            recent.add(receipt.code);
            if (attempt) clear(attempt.key);
            requestAnimationFrame(() => title.current?.focus());
          }}
        />
      </>
    );

  const data = review.data;
  const cartContents = (
    <section
      className="shop-order-content"
      aria-labelledby="cart-title"
      aria-busy={send.isPending}
    >
      <h1 id="cart-title" ref={title} tabIndex={-1}>
        Carrito
      </h1>
      {cart?.storageError && (
        <p role="status">
          El carrito se conserva en esta pestaña mientras esté abierta.
        </p>
      )}
      {message && (
        <p
          className="shop-order-alert"
          data-tone={cartWarning ? "warning" : "error"}
          role={cartWarning ? "status" : "alert"}
        >
          {message}
        </p>
      )}
      {!message &&
        lastReview?.selection === selection &&
        lastReview.changed &&
        !review.isError &&
        review.data?.unavailable.length === 0 && (
          <p className="shop-order-alert" data-tone="warning" role="status">
            El carrito se actualizó. Revisá los precios y las promociones
            vigentes.
          </p>
        )}
      {showRequestNotice && pendingRequest && (
        <OrderRequestNotice
          status={pendingRequest}
          headingRef={pendingTitle}
          resending={resend.isPending}
          onResend={() => resend.mutate()}
          onNewRequest={() => {
            if (attempt) clear(attempt.key);
            setMessage("");
          }}
        />
      )}
      {duplicate && (
        <div className="shop-order-alert shop-order-actions shop-order-duplicate" data-tone="warning">
          <p role="status">Ya generaste un pedido con estas prendas. Agregá o quitá una prenda para preparar otro.</p>
          <Link
            className="shop-order-button shop-order-button--info"
            to={`${cartPath}#consultar-pedido`}
            state={{ lookupOrder: duplicate.code }}
          >
            Consultar el pedido generado
          </Link>
        </div>
      )}
      {showRequestNotice && attempt && !send.isPending && !pendingRequest && request.isError && (
        <div className="shop-order-alert" data-tone="warning" role="status">
          <p>{request.error.message}</p>
          {requestExpired ? (
            <button
              type="button"
              className="shop-order-button"
              onClick={() => clear(attempt.key)}
            >
              Preparar una nueva solicitud
            </button>
          ) : requestMissing ? (
            <p>
              Podés volver a solicitar la confirmación desde el carrito.
              Conservamos el identificador del intento.
            </p>
          ) : (
            <button
              className="shop-order-button shop-order-button--info"
              type="button"
              onClick={() => void request.refetch()}
              disabled={request.isFetching}
            >
              Consultar estado de la solicitud
            </button>
          )}
        </div>
      )}
      {cart?.checkingConfig ? (
        <p role="status">Cargando carrito…</p>
      ) : cart?.configError ? (
        <p role="alert">
          No pudimos cargar la tienda.{" "}
          <button type="button" onClick={() => void cart.reloadConfig()}>
            Reintentar
          </button>
        </p>
      ) : !cart?.accepting ? (
        <p role="status">
          La tienda no está recibiendo pedidos en este momento.
        </p>
      ) : codes.length === 0 ? (
        <EmptyCart resumeConfirmation={resumeConfirmation} />
      ) : review.isPending ? (
        <p role="status">Revisando disponibilidad y precios…</p>
      ) : review.isError ? (
        <p role="alert">
          No pudimos revisar tu carrito.{" "}
          <button type="button" onClick={() => void review.refetch()}>
            Reintentar
          </button>
        </p>
      ) : (
        data && (
          <CartContents
            data={data}
            names={cart.names}
            pendingCodes={pendingCodes}
            resumeConfirmation={resumeConfirmation}
            disabled={send.isPending}
            onRemove={(code) => {
              const name = data.items.find((item) => item.code === code)?.name ?? cart.names[code];
              cart.remove([code]);
              notify({
                kind: "error",
                title: "Prenda quitada del carrito",
                message: name ?? "",
                recentOnly: true,
                dismissible: false,
              });
              requestAnimationFrame(() =>
                title.current?.focus({ preventScroll: true }),
              );
            }}
            form={
              duplicate || data.unavailable.length ||
              (!send.isPending && !canStartRequest) ? null : (
                <form className="shop-order-form" onSubmit={submit}>
                  <FormField
                    id="order-name"
                    label="Nombre"
                    required
                    autoComplete="given-name"
                    maxLength={120}
                    value={name}
                    onChange={(event) => setName(event.currentTarget.value)}
                    disabled={send.isPending}
                  />
                  <FormField
                    id="order-last-name"
                    label="Apellido"
                    required
                    autoComplete="family-name"
                    maxLength={120}
                    value={surname}
                    onChange={(event) => setSurname(event.currentTarget.value)}
                    disabled={send.isPending}
                  />
                  <FormField
                    id="order-dni"
                    label="DNI"
                    required
                    pattern={OrderDniPattern}
                    maxLength={8}
                    hint="Ingresá 7 u 8 dígitos."
                    inputMode="numeric"
                    autoComplete="off"
                    value={dni}
                    onChange={(event) =>
                      setDni(event.currentTarget.value.replace(/\D/g, ""))
                    }
                    disabled={send.isPending}
                  />
                  <FormField
                    id="order-email"
                    label="Correo electrónico"
                    required
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    value={email}
                    onChange={(event) => setEmail(event.currentTarget.value)}
                    disabled={send.isPending}
                  />
                  <button
                    className="shop-button"
                    type="submit"
                    disabled={
                      send.isPending || review.isFetching || !name.trim()
                    }
                  >
                    {send.isPending
                      ? "Solicitando confirmación…"
                      : "Generar pedido"}
                  </button>
                </form>
              )
            }
          />
        )
      )}
      <RecentOrders keys={recent.keys} storageError={recent.storageError} />
      <OrderLookup key={lookupCode ? location.key : "lookup"} {...(lookupCode ? { initialCode: lookupCode } : {})} />
    </section>
  );
  return (
    <>
      {reviewDialog}
      {cartContents}
    </>
  );
}
