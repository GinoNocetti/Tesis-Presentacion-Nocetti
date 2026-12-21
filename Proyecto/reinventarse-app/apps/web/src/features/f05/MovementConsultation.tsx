import { useId, useLayoutEffect, useMemo, useRef } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "react-router";
import type {
  AccountCredit,
  CashPosition,
  OriginApplications,
  Withdrawal,
} from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { CreditFigures, CreditStatusNotice } from "./CreditEconomics.js";
import {
  useBackdropDismiss,
  useDialogPresence,
} from "../../shared/ui/dialog-motion.js";
import { WithdrawalDetails } from "../f06/WithdrawalDetails.js";
import { CashMovementDetail } from "../f06/CashMovementDetail.js";
import { cashPath } from "../f06/cash-presentation.js";
import { CorrectionHistory } from "../f07/CorrectionHistory.js";
import { CorrectionPanel } from "../f07/CorrectionPanel.js";
import { ConsultSaleContent, useSaleDetail } from "./SaleDetails.js";
import { ReceiptExport, type ManagementReceipt } from "./ReceiptExport.js";
import {
  consultationTitles,
  referenceKey,
  type MovementReference,
} from "./movement-consultation.js";
import {
  accountsPath,
  ars,
  creditStatusLabel,
  localDate,
  QueryFeedback,
  usePage,
} from "./shared.js";
import "./economics.css";
import "./movements.css";

const backLabels = {
  retiro: "Volver al retiro",
  venta: "Volver a la venta",
  credito: "Volver al crédito",
  caja: "Volver al movimiento de Caja",
};

type OpenReference = (target: MovementReference) => void;

function ConsultSale({
  detail,
  csrf,
  canInventory,
  canStatement,
  onOpen,
}: {
  readonly detail: ReturnType<typeof useSaleDetail>;
  readonly csrf: string;
  readonly canInventory: boolean;
  readonly canStatement: boolean;
  readonly onOpen: OpenReference;
}) {
  return (
    <>
      <QueryFeedback query={detail} />
      {!detail.isError && detail.data && (
        <ConsultSaleContent
          sale={detail.data}
          csrf={csrf}
          canInventory={canInventory}
          onOpenSale={(sale) => onOpen({ kind: "venta", id: sale })}
          onOpenCredit={
            canStatement
              ? (id, account) => onOpen({ kind: "credito", id, account })
              : undefined
          }
        />
      )}
    </>
  );
}

function ConsultWithdrawal({
  detail,
  csrf,
  canStatement,
  canPayout,
  onOpen,
}: {
  readonly detail: UseQueryResult<Withdrawal>;
  readonly csrf: string;
  readonly canStatement: boolean;
  readonly canPayout: boolean;
  readonly onOpen: OpenReference;
}) {
  const withdrawal = detail.isError ? undefined : detail.data;
  return (
    <>
      <QueryFeedback query={detail} />
      {withdrawal && (
        <>
          <WithdrawalDetails
            withdrawal={withdrawal}
            consultation
            {...(canStatement
              ? {
                  onOpenCredit: (origin: string, account: string) =>
                    onOpen({ kind: "credito", id: origin, account }),
                }
              : {})}
          />
          {canPayout && withdrawal.status === "confirmed" && (
            <>
              <CorrectionHistory kind="withdrawal" id={withdrawal.id} />
              <div className="consult-actions">
                <CorrectionPanel
                  csrf={csrf}
                  target={{
                    kind: "withdrawal",
                    id: withdrawal.id,
                    supplierId: withdrawal.supplierId,
                    supplierName: withdrawal.supplierName,
                    amount: withdrawal.amount,
                    method: withdrawal.method,
                  }}
                />
              </div>
            </>
          )}
          {canPayout &&
            (withdrawal.status === "protected" ||
              withdrawal.status === "uncertain") && (
              <div className="consult-actions">
                <Link
                  className="button button--quiet"
                  to={`/gestion/saldos?cuenta=${withdrawal.supplierId}&retiro=${withdrawal.id}`}
                >
                  Abrir retiro en Cuenta y saldo
                </Link>
              </div>
            )}
        </>
      )}
    </>
  );
}

function CreditApplications({
  account,
  id,
  canSeeSales,
  canPayout,
  onOpen,
}: {
  readonly account: string;
  readonly id: string;
  readonly canSeeSales: boolean;
  readonly canPayout: boolean;
  readonly onOpen: OpenReference;
}) {
  const page = usePage();
  const query = useQuery({
    queryKey: ["supplier-accounts", account, "statement", id, page.cursor],
    queryFn: ({ signal }) =>
      requestJson<OriginApplications>(
        `${accountsPath}/${account}/statement/${id}${page.cursor ? `?after=${page.cursor}` : ""}`,
        { signal },
      ),
  });
  const data = query.isError ? undefined : query.data;
  return (
    <details
      className="consult-disclosure economic-calculator-disclosure disclosure-motion"
      open
    >
      <summary>Aplicaciones del crédito</summary>
      <div className="economic-panel">
        <QueryFeedback query={query} />
        {data && !data.reconciled && (
          <p className="message message--error" role="alert">
            {data.items.length
              ? "Estas aplicaciones son parciales. El historial del crédito está incompleto."
              : "No hay aplicaciones verificables para completar el historial de este crédito."}
          </p>
        )}
        {data?.reconciled && !data.items.length && (
          <p>Este crédito todavía no se usó.</p>
        )}
        {data && data.items.length > 0 && (
          <>
            <p>
              {data.items.length}{" "}
              {data.items.length === 1 ? "aplicación" : "aplicaciones"}
              {(page.cursor || data.next) && " en esta página"}
            </p>
            <ul className="economic-list consult-applications">
              {data.items.map((item) => {
                const operationId = item.saleId ?? item.withdrawalId;
                const label = item.saleId ? "Venta" : "Retiro";
                const mayOpen = item.saleId ? canSeeSales : canPayout;
                return (
                  <li key={item.id}>
                    <div className="consult-application-reference">
                      {operationId &&
                        (mayOpen ? (
                          <button
                            type="button"
                            className="movement-reference"
                            onClick={() =>
                              onOpen({
                                kind: item.saleId ? "venta" : "retiro",
                                id: operationId,
                              })
                            }
                          >
                            {label} {operationId.slice(0, 8)}
                          </button>
                        ) : (
                          <span>
                            {label} {operationId.slice(0, 8)}
                          </span>
                        ))}
                    </div>
                    <strong className="consult-application-amount">
                      {ars(item.debit)}
                    </strong>
                    <time className="consult-application-date" dateTime={item.at}>
                      {localDate(item.at)}
                    </time>
                    <span className="consult-application-type">
                      {item.saleId ? "Compra con saldo" : "Retiro de dinero"}
                    </span>
                    {item.benefit !== "0.00" && (
                      <span className="consult-application-benefit">
                        Beneficio {ars(item.benefit)}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {data && page.controls(data.next)}
      </div>
    </details>
  );
}

function ConsultCredit({
  credit,
  account,
  csrf,
  canAdjust,
  canInventory,
  canSeeSales,
  canPayout,
  onOpen,
  returnToStatement,
}: {
  readonly credit: AccountCredit;
  readonly account: string;
  readonly csrf: string;
  readonly canAdjust: boolean;
  readonly canInventory: boolean;
  readonly canSeeSales: boolean;
  readonly canPayout: boolean;
  readonly onOpen: OpenReference;
  readonly returnToStatement?: (() => void) | undefined;
}) {
  const saleId = credit.saleId;
  const creditState =
    credit.saleLineActive === false
      ? "reversed"
      : !credit.reconciled
        ? "incomplete"
        : credit.remaining === "0.00"
          ? "spent"
          : "active";
  const original = credit.economics?.original;
  return (
    <>
      <p className="consult-reference-text">Referencia {credit.id}</p>
      <p>Proveedora · {credit.supplierName}</p>
      <div className="consult-credit-origin">
        <p>
          <strong>Origen</strong> ·{" "}
          {saleId ? "Crédito generado por una venta" : "Saldo inicial heredado"}
        </p>
        {saleId && (
          <div className="consult-credit-origin-details">
            <span>
              {credit.code
                ? `Prenda #${credit.code} · ${credit.product ?? "Prenda sin nombre"}`
                : "Prenda de origen sin detalle disponible"}
            </span>
            <div className="movement-reference-list">
              {canSeeSales ? (
                <button
                  type="button"
                  className="movement-reference"
                  onClick={() => onOpen({ kind: "venta", id: saleId })}
                >
                  Venta {saleId.slice(0, 8)}
                </button>
              ) : (
                <span>Venta {saleId.slice(0, 8)}</span>
              )}
              {canInventory && credit.itemId && (
                <Link to={`/gestion/inventario?prenda=${credit.itemId}`}>
                  Ver ficha de la prenda
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
      <p>Fecha de acreditación · {localDate(credit.creditedAt)}</p>
      {credit.corrections?.includes("opening") && (
        <span className="state-pill economic-state--opening">
          Arrastre rectificado
        </span>
      )}
      {credit.corrections?.includes("blocked") && (
        <span className="state-pill economic-state--blocked">
          Pendiente de revisión
        </span>
      )}
      <CreditFigures credit={credit} />
      {credit.reconciled ? (
        <>
          <p className="credit-current-amount">
            Acreditado vigente · <strong>{ars(credit.initial)}</strong>
            {creditState !== "reversed" &&
              original != null &&
              original !== credit.initial &&
              " · Importe rectificado"}
          </p>
          <span
            className="state-pill consult-credit-status"
            data-eligible={
              credit.saleLineActive !== false &&
              credit.eligible &&
              credit.remaining !== "0.00"
            }
          >
            {creditStatusLabel(credit)}
          </span>
        </>
      ) : (
        <p className="message message--error" role="alert">
          El historial está incompleto. Los importes vigentes del crédito quedan
          pendientes de verificación.
        </p>
      )}
      <CreditStatusNotice
        credit={credit}
        status={creditState}
        openReference={onOpen}
      />
      <CreditApplications
        {...{ account, id: credit.id, canSeeSales, canPayout, onOpen }}
      />
      {!saleId && <CorrectionHistory kind="opening" id={credit.id} />}
      {saleId && canSeeSales && credit.saleLineId && (
        <CorrectionHistory
          kind="price"
          id={credit.saleLineId}
          onOpenSale={(id) => onOpen({ kind: "venta", id })}
        />
      )}
      <div className="consult-actions">
        {canAdjust && !saleId && credit.reconciled && (
          <CorrectionPanel
            csrf={csrf}
            target={{ kind: "opening", id: credit.id, amount: credit.initial }}
          />
        )}
        {returnToStatement ? (
          <button
            className="button button--quiet"
            type="button"
            onClick={returnToStatement}
          >
            Ver rendición completa
          </button>
        ) : (
          <Link
            className="button button--quiet"
            to={`/gestion/saldos?cuenta=${account}&vista=rendicion`}
          >
            Ver rendición completa
          </Link>
        )}
      </div>
    </>
  );
}

type ConsultationContext = {
  readonly detail: MovementReference | null;
  readonly previous?: MovementReference | undefined;
  readonly inlineWithdrawal: boolean;
  readonly withinStatement: boolean;
};

type ConsultationProps = ConsultationContext & {
  readonly close: () => void;
  readonly back: () => void;
  readonly open: OpenReference;
  readonly csrf: string;
  readonly canSeeSales: boolean;
  readonly canInventory: boolean;
  readonly canPayout: boolean;
  readonly canStatement: boolean;
  readonly canAdjust: boolean;
  readonly cashAccess?: {
    readonly canRead: boolean;
    readonly isSocia: boolean;
  };
};

export function MovementConsultation({
  visible,
  detail,
  previous,
  inlineWithdrawal,
  withinStatement,
  onClosed,
  ...actions
}: ConsultationProps & {
  readonly visible: boolean;
  readonly onClosed?: () => void;
}) {
  const current = useMemo(
    () =>
      visible ? { detail, previous, inlineWithdrawal, withinStatement } : null,
    [visible, detail, previous, inlineWithdrawal, withinStatement],
  );
  const { rendered, phase, closing } = useDialogPresence(current, onClosed);
  return (
    rendered && (
      <ConsultationDialog
        {...actions}
        {...rendered}
        closing={closing}
        phase={phase}
      />
    )
  );
}

function ConsultationDialog({
  detail,
  previous,
  close,
  back,
  open,
  csrf,
  canSeeSales,
  canInventory,
  canPayout,
  canStatement,
  canAdjust,
  inlineWithdrawal,
  withinStatement,
  cashAccess,
  closing,
  phase,
}: ConsultationProps & { readonly closing: boolean; readonly phase: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const backdropDismiss = useBackdropDismiss<HTMLDialogElement>(
    close,
    !closing,
    true,
  );
  const key = detail ? referenceKey(detail) : "invalid";
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const trigger = document.activeElement;
    if (!node.open) node.showModal();
    return () => {
      node.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0;
    title.current?.focus({ preventScroll: true });
  }, [key]);

  const sale = useSaleDetail(
    detail?.kind === "venta" && canSeeSales ? detail.id : null,
  );
  const withdrawalId =
    detail?.kind === "retiro" && (canPayout || cashAccess?.canRead)
      ? detail.id
      : null;
  const withdrawal = useQuery({
    queryKey: [
      "withdrawals",
      "detail",
      withdrawalId,
      canPayout ? "payout" : "cash",
    ],
    enabled: Boolean(withdrawalId),
    queryFn: ({ signal }) =>
      requestJson<Withdrawal>(`/api/v1/withdrawals/${withdrawalId}`, {
        signal,
      }),
  });
  const account = detail?.kind === "credito" ? detail.account : undefined;
  const credit = useQuery({
    queryKey: ["supplier-accounts", account, "credit", detail?.id],
    enabled: Boolean(account) && canStatement,
    queryFn: ({ signal }) =>
      requestJson<AccountCredit>(
        `${accountsPath}/${account}/credits/${detail?.id}`,
        { signal },
      ),
  });
  const knownCredit =
    account && canStatement && !credit.isError ? credit.data : undefined;
  const cashId =
    detail?.kind === "caja" && cashAccess?.canRead ? detail.id : null;
  const cash = useQuery({
    queryKey: ["cash", "movement-detail", cashId],
    enabled: Boolean(cashId),
    queryFn: ({ signal }) =>
      requestJson<CashPosition>(`${cashPath}?q=${cashId}`, { signal }),
  });
  const cashMovement =
    !cash.isError && cash.data?.items.find((entry) => entry.id === cashId);
  const allowed =
    detail?.kind === "venta"
      ? canSeeSales
      : detail?.kind === "retiro"
        ? canPayout || cashAccess?.canRead
        : detail?.kind === "caja"
          ? cashAccess?.canRead
          : canStatement;
  const backKind =
    previous?.kind ??
    (inlineWithdrawal && detail?.kind === "credito" ? "retiro" : undefined);
  const heading =
    detail?.kind === "credito" && knownCredit
      ? knownCredit.saleId
        ? "Crédito por venta"
        : "Crédito de arrastre"
      : detail
        ? consultationTitles[detail.kind]
        : "Detalle de movimiento";
  const exportable =
    detail?.kind === "venta" ||
    (detail?.kind === "retiro" && canPayout) ||
    detail?.kind === "credito" ||
    (detail?.kind === "caja" && cashAccess?.isSocia);
  const compact = detail && detail.kind !== "caja";
  const receipt: ManagementReceipt | null =
    detail?.kind === "venta" && canSeeSales && !sale.isError && sale.data
      ? { kind: "sale", data: sale.data }
      : detail?.kind === "retiro" &&
          canPayout &&
          !withdrawal.isError &&
          withdrawal.data
        ? { kind: "withdrawal", data: withdrawal.data }
        : knownCredit
          ? { kind: "credit", data: knownCredit }
          : cashAccess?.isSocia && cashMovement
            ? { kind: "cash", data: cashMovement }
            : null;
  return (
    <dialog
      ref={dialog}
      className={`movement-consultation dialog-motion${cashAccess ? " cash-consultation" : ""}${compact ? " movement-consultation--compact" : ""}`}
      data-kind={detail?.kind}
      data-sale-credit={knownCredit?.saleId ? true : undefined}
      data-dialog-phase={phase}
      inert={closing}
      aria-labelledby={titleId}
      {...backdropDismiss}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (!closing) close();
      }}
    >
      <div className="consult-shell">
        <header className="consult-header">
          <h2 id={titleId} ref={title} tabIndex={-1}>
            {heading}
          </h2>
          <button
            type="button"
            className="icon-action dialog-close"
            onClick={close}
            aria-label="Cerrar consulta"
          >
            <AdministrativeIconView name="close" />
          </button>
        </header>
        <div className="consult-content economic-panel" ref={content} key={key}>
          {!detail ? (
            <p role="alert">La referencia de la consulta no es válida.</p>
          ) : !allowed ? (
            <p role="alert">
              Tu cuenta no tiene permiso para consultar este detalle.
            </p>
          ) : detail.kind === "venta" ? (
            <ConsultSale
              detail={sale}
              csrf={csrf}
              canInventory={canInventory}
              canStatement={canStatement}
              onOpen={open}
            />
          ) : detail.kind === "caja" ? (
            <>
              <QueryFeedback query={cash} />
              {cashMovement ? (
                <CashMovementDetail
                  entry={cashMovement}
                  canSeeSales={canSeeSales}
                  canPayout={canPayout}
                  correctionCsrf={cashAccess?.isSocia ? csrf : undefined}
                  open={open}
                />
              ) : (
                cash.isSuccess && (
                  <p role="status">
                    No encontramos ese movimiento vigente de Caja.
                  </p>
                )
              )}
            </>
          ) : detail.kind === "retiro" ? (
            <ConsultWithdrawal
              detail={withdrawal}
              csrf={csrf}
              canStatement={canStatement}
              canPayout={canPayout}
              onOpen={open}
            />
          ) : (
            account && (
              <>
                <QueryFeedback query={credit} />
                {knownCredit && (
                  <ConsultCredit
                    {...{
                      credit: knownCredit,
                      account,
                      csrf,
                      canAdjust,
                      canInventory,
                      canSeeSales,
                      canPayout,
                      onOpen: open,
                      returnToStatement: withinStatement ? close : undefined,
                    }}
                  />
                )}
              </>
            )
          )}
        </div>
        {(backKind || exportable) && (
          <footer className={`consult-actions consult-footer${compact ? " consult-footer--full" : " consult-footer--wide-mobile"}`}>
            {backKind && (
              <button
                className="button button--quiet"
                type="button"
                onClick={previous ? back : close}
              >
                {backLabels[backKind]}
              </button>
            )}
            {exportable && <ReceiptExport receipt={receipt} />}
          </footer>
        )}
      </div>
    </dialog>
  );
}
