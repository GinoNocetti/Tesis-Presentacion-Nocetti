import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  ConfirmSaleRequest,
  EconomicSupplierList,
  SaleDetail,
  SaleInventoryList,
  SaleBuyerBalance,
  SaleQuote,
  SaleQuoteRequest,
} from "@reinventarse/contracts";
import { ApiClientError, requestJson } from "../../shared/api-client.js";
import {
  clearSalePreload,
  readSalePreload,
} from "../../shared/sale-preload.js";
import {
  ConfirmDialog,
  useFeedback,
  type ConfirmationRequest,
} from "../../shared/ui/Feedback.js";
import { FormField } from "../../shared/ui/FormField.js";
import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import {
  Figures,
  PaymentFigures,
  QueryFeedback,
  SuggestedAccountPicker,
  ars,
  decimalInput,
  isDecimalAmountDraft,
  methodLabel,
  post,
  salesPath,
  useSearchTerm,
} from "./shared.js";
import { InventoryPicker, type SaleItem } from "./InventoryPicker.js";
import { SaleLines } from "./SaleDetails.js";

type Attempt = { key: string; body: ConfirmSaleRequest };
const done = (result: SaleDetail) => {
  if (!result?.id || !Array.isArray(result.lines))
    throw new Error("La respuesta no confirma la venta.");
  return result;
};
const ownItemMessage =
  "La proveedora seleccionada no puede usar su saldo para comprar prendas de su consignación.";

export function SaleForm({
  actorId,
  csrf,
  active,
  order,
  onConfirmed,
}: {
  readonly actorId: string;
  readonly csrf: string;
  readonly active: boolean;
  readonly order?: {
    readonly id: string;
    readonly codes: readonly string[];
    readonly offers?: Readonly<
      Record<string, { baseCents: number; finalCents: number; campaign: string | null } | null>
    >;
  };
  readonly onConfirmed: (id: string) => void;
}) {
  const { notify } = useFeedback();
  const [items, setItems] = useState<SaleItem[]>([]);
  const [preloadCodes, setPreloadCodes] = useState(() =>
    order ? [...order.codes] : readSalePreload(actorId),
  );
  const [preloadMessage, setPreloadMessage] = useState<string | null>(null);
  const [mode, setMode] =
    useState<SaleQuoteRequest["funding"]["kind"]>("external");
  const [buyer, setBuyer] = useState<
    EconomicSupplierList["items"][number] | null
  >(null);
  const [balance, setBalance] = useState("");
  const [method, setMethod] = useState<"cash" | "transfer">("cash");
  const [showPrices, setShowPrices] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(
    null,
  );
  const cancelConfirmation = useCallback(() => setConfirmation(null), []);
  const storageKey = `reinventarse.sale-attempt.${actorId}`;
  const [attempt, setAttempt] = useState<Attempt | null>(() => {
    try {
      return JSON.parse(
        sessionStorage.getItem(storageKey) ?? "null",
      ) as Attempt | null;
    } catch {
      return null;
    }
  });
  const [checked, setChecked] = useState(false);
  const attemptHeading = useRef<HTMLHeadingElement>(null);
  const recovering = attempt !== null;
  useEffect(() => {
    if (active && recovering) attemptHeading.current?.focus();
  }, [active, recovering]);
  const queryClient = useQueryClient();
  const preload = useQuery({
    queryKey: ["sales", "preload", actorId, preloadCodes],
    enabled: active && !recovering && preloadCodes.length > 0,
    staleTime: 0,
    queryFn: ({ signal }) =>
      requestJson<SaleInventoryList>(
        `${salesPath}/inventory?${new URLSearchParams({ codes: preloadCodes.join(",") })}`,
        { signal },
      ),
  });
  const { data: preloadData, isFetching: preloadFetching } = preload;
  useEffect(() => {
    if (!order && !preloadCodes.length) clearSalePreload(actorId);
  }, [actorId, order, preloadCodes.length]);
  if (
    active &&
    !recovering &&
    !preloadFetching &&
    preloadData &&
    preloadCodes.length
  ) {
    const byCode = new Map(
      preloadData.items
        .filter(({ price }) => price !== null)
        .map((item) => [item.code, item]),
    );
    const available = preloadCodes.flatMap((code) => {
      const item = byCode.get(code);
      return item ? [item] : [];
    });
    const missing = preloadCodes.filter((code) => !byCode.has(code));
    if (order && missing.length) {
      setPreloadCodes([]);
      setPreloadMessage(
        `Cambió la disponibilidad o el precio de la selección (${missing.map((code) => `#${code}`).join(", ")}). Volvé al pedido y revisá las prendas antes de preparar la venta.`,
      );
    } else {
      const seen = new Set(items.map(({ code }) => code));
      const additions = available.filter(({ code }) => !seen.has(code));
      const next = [...items, ...additions].slice(0, 50);
      const omitted = missing.length + Math.max(0, items.length + additions.length - 50);
      setPreloadCodes([]);
      setItems(next);
      setPreloadMessage(
        omitted
          ? "Algunas prendas no se precargaron porque ya no están disponibles, no tienen precio o se alcanzó el límite de la venta."
          : null,
      );
    }
  }
  const buyerBalance = useQuery({
    queryKey: ["sales", "buyer", buyer?.id],
    enabled: active && Boolean(buyer) && mode !== "external",
    queryFn: ({ signal }) =>
      requestJson<SaleBuyerBalance>(
        `${salesPath}/buyers/${buyer?.id}/balance`,
        { signal },
      ),
  });
  function keepAttempt(next: Attempt | null) {
    setAttempt(next);
    try {
      if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
      else sessionStorage.removeItem(storageKey);
    } catch {
      /* Session storage can be disabled. The current page retains the attempt. */
    }
  }
  const amount = decimalInput(balance.replace(/[.,]$/, ""));
  const payingSupplierId = mode === "external" ? undefined : buyer?.id;
  const ownItem =
    payingSupplierId !== undefined
      ? items.find((item) => item.supplierId === payingSupplierId)
      : undefined;
  const funding: SaleQuoteRequest["funding"] | null =
    mode === "external"
      ? { kind: "external" }
      : !buyer
        ? null
        : mode === "price"
          ? { kind: "price", supplierId: buyer.id }
          : amount && amount !== "0.00"
            ? { kind: "balance", supplierId: buyer.id, amount }
            : null;
  const quoteInput =
    items.length && funding && !ownItem
      ? { codes: items.map(({ code }) => code), funding, ...(order ? { orderId: order.id } : {}) }
      : null;
  const { searching: quoteChanging } = useSearchTerm(
    JSON.stringify(quoteInput),
  );
  const quoteKey = ["sales", "quote", actorId] as const;
  const quoteRequest = useQuery({
    queryKey: [...quoteKey, quoteInput],
    enabled:
      active &&
      !recovering &&
      !preloadFetching &&
      !quoteChanging &&
      !confirmation,
    retry: false,
    queryFn: quoteInput
      ? ({ signal }) =>
          post<SaleQuote>(
            `${salesPath}/quote`,
            csrf,
            quoteInput,
            undefined,
            signal,
          )
      : skipToken,
  });
  const quote =
    quoteInput &&
    !quoteChanging &&
    !quoteRequest.isFetching &&
    !quoteRequest.isError
      ? quoteRequest.data
      : undefined;
  const suggestedBalance = quote?.suggestedBalance;
  const balanceError =
    quoteInput &&
    !quoteChanging &&
    quoteRequest.error instanceof ApiClientError &&
    quoteRequest.error.code === "BALANCE_EXCEEDS_PRICE"
      ? quoteRequest.error
      : null;
  const orderPriceChanged = quote?.lines.some(({ code, base, price, campaign }) => {
    const previous = order?.offers?.[code];
    return previous && (
      Number(base.replace(".", "")) !== previous.baseCents ||
      Number(price.replace(".", "")) !== previous.finalCents ||
      (campaign ?? null) !== previous.campaign
    );
  });
  const estimate = items
    .reduce(
      (sum, { price }) => sum + BigInt((price ?? "0.00").replace(".", "")),
      0n,
    )
    .toString()
    .padStart(3, "0");
  const total =
    quote?.total ?? `${estimate.slice(0, -2)}.${estimate.slice(-2)}`;
  const command = useMutation({
    mutationFn: async ({
      operation,
      check,
    }: {
      operation: Attempt;
      check: boolean;
    }) =>
      done(
        check
          ? await requestJson<SaleDetail>(`${salesPath}/attempt`, {
              headers: { "idempotency-key": operation.key },
            })
          : await post<SaleDetail>(
              salesPath,
              csrf,
              operation.body,
              operation.key,
            ),
      ),
    onSuccess: (sale) => {
      keepAttempt(null);
      setChecked(false);
      setError(null);
      setItems([]);
      setBuyer(null);
      setBalance("");
      setMode("external");
      setShowPrices(false);
      for (const key of ["sales", "supplier-accounts", "cash", "f03", "orders"])
        void queryClient.invalidateQueries({ queryKey: [key] });
      onConfirmed(sale.id);
    },
    onError: (failure: Error, { check }) => {
      const absent =
        check &&
        failure instanceof ApiClientError &&
        failure.code === "SALE_ATTEMPT_NOT_FOUND";
      setChecked(absent);
      if (
        !check &&
        failure instanceof ApiClientError &&
        [400, 403, 409, 422].includes(failure.status) &&
        failure.code !== "IDEMPOTENCY_CONFLICT" &&
        (!checked || failure.status === 409 || failure.status === 422)
      ) {
        keepAttempt(null);
        void queryClient.invalidateQueries({ queryKey: quoteKey });
        setError(`Venta rechazada. ${failure.message}`);
      } else
        setError(
          absent
            ? "Todavía no figura una confirmación. Podés reenviar la misma operación."
            : failure.message,
        );
    },
  });
  const busy = command.isPending || (!recovering && preloadFetching);
  function add(item: SaleItem) {
    if (item.price === null || busy) return;
    if (payingSupplierId === item.supplierId && payingSupplierId !== undefined) {
      notify({
        kind: "error",
        title: "Prenda incompatible con la cuenta",
        message: ownItemMessage,
        dedupeKey: "sale-own-supplier-item",
      });
      return;
    }
    if (items.some(({ code }) => code === item.code)) {
      setError("Esa prenda ya está en la venta.");
      return;
    }
    if (items.length === 50) {
      setError("La venta admite hasta 50 prendas.");
      return;
    }
    setItems([...items, item]);
    setError(null);
  }
  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quoteInput || !quote || busy || attempt) return;
    const external = quote.external;
    setError(null);
    const paymentMethod = external === "0.00" ? null : method;
    setConfirmation({
      title: "Confirmar venta",
      message: `Total ${ars(quote.total)}. Saldo utilizado ${ars(quote.debit)}. Beneficio ${ars(quote.benefit)}. Dinero externo ${ars(external)}${paymentMethod ? ` en ${methodLabel(paymentMethod).toLowerCase()}` : ""}.`,
      confirmLabel: "Confirmar venta",
      onConfirm: () => {
        setConfirmation(null);
        const operation = {
          key: crypto.randomUUID(),
          body: {
            ...quoteInput,
            revision: quote.revision,
            external: { amount: external, method: paymentMethod },
          },
        };
        keepAttempt(operation);
        command.mutate({ operation, check: false });
      },
    });
  }
  return (
    <section
      className={
        attempt ? "surface-card economic-panel sales-recovery" : "sales-prepare"
      }
      aria-labelledby="sale-form-heading"
    >
      {attempt ? (
        <div className="economic-panel" aria-live="polite">
          <h3 ref={attemptHeading} tabIndex={-1}>
            {command.isPending ? "Verificando venta…" : "Resultado incierto"}
          </h3>
          <p>
            Consultá la operación antes de volver a enviarla. Evitá cobrar de
            nuevo mientras verificás el registro.
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="economic-actions">
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() =>
                command.mutate({ operation: attempt, check: true })
              }
            >
              Consultar resultado
            </button>
            {checked && (
              <button
                type="button"
                className="button button--quiet"
                disabled={busy}
                onClick={() =>
                  command.mutate({ operation: attempt, check: false })
                }
              >
                Reenviar la misma operación
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {preloadCodes.length > 0 && preloadFetching ? (
            <p role="status">
              Cargando las prendas seleccionadas en {order ? "el pedido" : "Inventario"}…
            </p>
          ) : null}
          {preloadCodes.length > 0 && preload.isError ? (
            <div className="message message--error" role="alert">
              <p>No se pudo recuperar la selección {order ? "del pedido" : "de Inventario"}.</p>
              <button
                type="button"
                className="button button--quiet button--small"
                onClick={() => void preload.refetch()}
              >
                Reintentar precarga
              </button>
            </div>
          ) : null}
          {preloadMessage ? (
            <p className="notice-card" role="status">
              {preloadMessage}
            </p>
          ) : null}
          {orderPriceChanged && (
            <p className="notice-card" role="status">
              Cambiaron los precios o las promociones desde la revisión del pedido. Revisá la cotización vigente antes de confirmar.
            </p>
          )}
          <InventoryPicker
            active={active}
            selectionOnly={Boolean(order)}
            items={items}
            total={total}
            quote={quote}
            onAdd={add}
            disabled={busy}
            onRemove={(code) => {
              setItems(items.filter((item) => item.code !== code));
              setError(null);
            }}
          />
          <section
            className="surface-card economic-panel sales-payment"
            aria-labelledby="sale-payment-heading"
          >
            <h2 id="sale-payment-heading">Pago y cotización</h2>
            <div className="form-field">
              <label htmlFor="sale-funding">Cómo se paga</label>
              <FilterDropdown
                id="sale-funding"
                disabled={busy}
                value={mode}
                onChange={(event) => {
                  setMode(event.target.value as typeof mode);
                  setError(null);
                }}
              >
                <option value="external">
                  Todo en efectivo o transferencia
                </option>
                <option value="price">Usar saldo según el precio</option>
                <option value="balance">Elegir cuánto saldo usar</option>
              </FilterDropdown>
            </div>
            {mode !== "external" && (
              <div className="economic-panel sales-payment-fields">
                {buyer ? (
                  <div className="economic-panel sales-buyer">
                    <div className="sales-buyer-heading">
                      <strong>
                        {buyer.name}
                        {buyer.archived ? " (archivada)" : ""}
                      </strong>
                      <button
                        className="button button--quiet"
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setBuyer(null);
                          setError(null);
                          window.requestAnimationFrame(() =>
                            document.getElementById("sale-buyer")?.focus(),
                          );
                        }}
                      >
                        Cambiar cuenta
                      </button>
                    </div>
                    <QueryFeedback query={buyerBalance} />
                    {buyerBalance.data && !buyerBalance.isError && (
                      <>
                        {buyerBalance.data.protectedByWithdrawal && (
                          <p role="status">
                            Saldo protegido por un retiro pendiente.
                          </p>
                        )}
                        <Figures
                          className="sales-buyer-figures"
                          items={[
                            [
                              buyerBalance.data.protectedByWithdrawal
                                ? "Saldo monetario registrado"
                                : "Saldo monetario disponible",
                              buyerBalance.data.balance,
                            ],
                            [
                              buyerBalance.data.protectedByWithdrawal
                                ? "Poder de compra calculado"
                                : "Poder de compra",
                              buyerBalance.data.power,
                            ],
                            ...(quote
                              ? [
                                  [
                                    "Saldo aplicado a la venta",
                                    quote.debit,
                                  ] as const,
                                ]
                              : []),
                          ]}
                        />
                      </>
                    )}
                  </div>
                ) : (
                  <SuggestedAccountPicker
                    id="sale-buyer"
                    clearable
                    disabled={busy}
                    onChoose={(account) => {
                      setBuyer(account);
                      setError(null);
                    }}
                  />
                )}
                {mode === "balance" && (
                  <div className="sales-balance-field">
                    <FormField
                      id="sale-balance"
                      label="Saldo a usar"
                      inputMode="decimal"
                      value={balance}
                      disabled={busy}
                      aria-invalid={Boolean(balanceError)}
                      aria-describedby={balanceError ? "sale-balance-error" : undefined}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        if (isDecimalAmountDraft(value)) {
                          setBalance(value);
                          setError(null);
                        }
                      }}
                    >
                      {balance && (
                        <button
                          className="sales-balance-clear"
                          type="button"
                          aria-label="Limpiar saldo a usar"
                          disabled={busy}
                          onClick={() => {
                            setBalance("");
                            setError(null);
                            document.getElementById("sale-balance")?.focus();
                          }}
                        >
                          <AdministrativeIconView name="close" />
                        </button>
                      )}
                    </FormField>
                    {suggestedBalance && (
                      <div className="economic-panel">
                        <p className="message message--info" role="status">
                          Podés cubrir la compra usando {ars(suggestedBalance.debit)} de saldo
                          y {ars(suggestedBalance.benefit)} de beneficio.
                        </p>
                        <button
                          type="button"
                          className="button button--quiet"
                          disabled={busy}
                          onClick={() => {
                            setBalance(suggestedBalance.debit);
                            setError(null);
                            document.getElementById("sale-balance")?.focus();
                          }}
                        >
                          Ajustar saldo para aprovechar el beneficio
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            {ownItem && (
              <p className="message message--error" role="alert">
                {ownItemMessage} Quitá la prenda #{ownItem.code} o cambiá la cuenta.
              </p>
            )}
            {error && (
              <p className="form-field__error" role="alert">
                {error}
              </p>
            )}
            <form className="economic-panel sales-quote" onSubmit={review}>
              {items.length > 0 ? (
                <>
                  <PaymentFigures
                    className="sales-quote-figures"
                    value={
                      quote ?? {
                        total,
                        debit: mode === "external" ? "0.00" : null,
                        benefit: mode === "external" ? "0.00" : null,
                        external: mode === "external" ? total : null,
                      }
                    }
                    externalLabel="Importe a cobrar"
                  />
                  <details
                    className="economic-calculator-disclosure disclosure-motion disclosure-chevron"
                    open={showPrices}
                    onToggle={(event) =>
                      setShowPrices(event.currentTarget.open)
                    }
                  >
                    <summary>Precios por prenda</summary>
                    <SaleLines lines={quote?.lines ?? items} />
                  </details>
                </>
              ) : (
                <div className="sales-pending-total" aria-live="polite">
                  <strong>Total</strong>
                  <span>{ars(total)}</span>
                </div>
              )}
              {quoteInput && (quoteChanging || quoteRequest.isFetching) && (
                <small role="status">Actualizando cotización…</small>
              )}
              {quoteInput && !quoteChanging && quoteRequest.isError && (
                balanceError ? (
                  <p id="sale-balance-error" className="message message--error" role="alert">
                    {balanceError.message}
                  </p>
                ) : (
                  <QueryFeedback query={quoteRequest} />
                )
              )}
              {items.length > 0 && !quoteInput && !ownItem && (
                <small>
                  {buyer
                    ? "Ingresá un saldo mayor que cero para cotizar."
                    : "Elegí la cuenta de la compradora para cotizar."}
                </small>
              )}
              {(mode === "external" || buyer) && quote?.external !== "0.00" && (
                <div className="form-field">
                  <label htmlFor="sale-method">Medio de cobro</label>
                  <FilterDropdown
                    id="sale-method"
                    disabled={busy}
                    value={method}
                    onChange={(event) =>
                      setMethod(event.target.value as typeof method)
                    }
                  >
                    <option value="cash">Efectivo</option>
                    <option value="transfer">Transferencia</option>
                  </FilterDropdown>
                </div>
              )}
              <button
                className="button"
                type="submit"
                disabled={!quote || busy}
              >
                Revisar y confirmar
              </button>
            </form>
          </section>
        </>
      )}
      <ConfirmDialog request={confirmation} onCancel={cancelConfirmation} />
    </section>
  );
}
