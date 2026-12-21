import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import type {
  CreditOriginKind,
  SaleDetail,
  SaleInventoryList,
  SaleQuote,
} from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import {
  PaymentFigures,
  ars,
  localDate,
  methodLabel,
  salesPath,
} from "./shared.js";
import { CorrectionPanel } from "../f07/CorrectionPanel.js";
import { CorrectionHistory } from "../f07/CorrectionHistory.js";
import { SelectionActionBar } from "../../shared/ui/AdministrativeUi.js";
import { creditReferenceLabel } from "./movement-consultation.js";

type OpenCredit = (id: string, supplierId: string) => void;
type CreditReference = {
  originId: string;
  supplierId?: string | undefined;
  originKind?: CreditOriginKind | undefined;
};

function SaleCreditReference({
  credit,
  onOpenCredit,
}: {
  readonly credit: CreditReference;
  readonly onOpenCredit?: OpenCredit | undefined;
}) {
  const { originId, supplierId, originKind } = credit;
  const label = creditReferenceLabel(originId, originKind);
  return onOpenCredit && supplierId ? (
    <button
      type="button"
      className="movement-reference"
      onClick={() => onOpenCredit(originId, supplierId)}
    >
      {label}
    </button>
  ) : (
    <span>{label}</span>
  );
}

export const eventLabels = {
  void: "Anulada",
  price: "Precio rectificado",
  exchange: "Cambio registrado",
  replacement: "Originada por cambio",
  blocked: "Corrección bloqueada",
};

export function SaleEvents({
  events,
}: {
  readonly events: SaleDetail["events"];
}) {
  if (!events?.length) return null;
  return (
    <div className="economic-actions">
      {events.map((event) => (
        <span key={event} className={`state-pill economic-state--${event}`}>
          {eventLabels[event]}
        </span>
      ))}
    </div>
  );
}

export function SaleLines({
  lines,
  canInventory = false,
  selection,
  onOpenCredit,
}: {
  readonly lines:
    | SaleQuote["lines"]
    | SaleDetail["lines"]
    | SaleInventoryList["items"];
  readonly canInventory?: boolean;
  readonly selection?: {
    readonly id: string | null;
    readonly choose: (id: string) => void;
  };
  readonly onOpenCredit?: OpenCredit | undefined;
}) {
  return (
    <ul className="economic-list">
      {lines.map((line) => (
        <li
          key={"itemId" in line ? line.itemId : line.code}
          data-selected={selection && "id" in line && selection.id === line.id}
        >
          {selection && "id" in line && (
            <input
              className="consult-sale-radio"
              type="radio"
              name="consult-sale-line"
              aria-label={`Seleccionar prenda #${line.code}`}
              checked={selection.id === line.id}
              onChange={() => selection.choose(line.id)}
            />
          )}
          <div
            className={
              selection ? "consult-sale-line-content" : "sale-line-content"
            }
          >
            <strong>
              Prenda #{line.code}
              {line.product ? ` · ${line.product}` : ""}
            </strong>
            {"active" in line && !line.active && (
              <>
                <strong>Venta de prenda sin vigencia</strong>
                <span>
                  Importes históricos · crédito vigente {ars(line.credited)}
                </span>
              </>
            )}
            <span>{line.supplier}</span>
            {canInventory && "credited" in line && (
              <Link to={`/gestion/inventario?prenda=${line.itemId}`}>
                Ver ficha de la prenda #{line.code}
              </Link>
            )}
            <span>
              {"base" in line && line.discountBps > 0
                ? `${ars(line.base)} · ${line.discountBps / 100} % de descuento · `
                : ""}
              {line.price === null ? "Sin precio configurado" : ars(line.price)}
            </span>
            {"campaign" in line && line.campaign && <span>{line.campaign}</span>}
            {"credited" in line && (
              <>
                {selection && (
                  <div className="movement-reference-list">
                    {line.credit ? (
                      <SaleCreditReference
                        credit={line.credit}
                        onOpenCredit={onOpenCredit}
                      />
                    ) : (
                      <span>
                        Referencia del crédito generado no disponible.
                      </span>
                    )}
                  </div>
                )}
                <span>
                  {line.active ? "Crédito" : "Crédito histórico"}{" "}
                  {line.active || line.historicalCredit
                    ? ars(line.historicalCredit ?? line.credited)
                    : "sin dato"}
                  {(line.active || line.historicalCredit) &&
                    ` · Participación del negocio ${ars(line.business)}`}
                  {" · Financiación externa atribuida "}
                  {ars(line.external)}
                </span>
                {line.category && <span>{line.category}</span>}
                {!selection &&
                  line.applications.map((application) => (
                    <span key={application.originId}>
                      {creditReferenceLabel(
                        application.originId,
                        application.originKind,
                      )}{" "}
                      · {ars(application.debit)} de saldo ·{" "}
                      {ars(application.benefit)} de beneficio
                    </span>
                  ))}
                {selection && line.applications.length > 0 && (
                  <details className="sale-line-funding disclosure-motion">
                    <summary>Distribución del saldo en esta prenda</summary>
                    <ul className="sale-credit-uses">
                      {line.applications.map((application) => (
                        <li key={application.originId}>
                          <SaleCreditReference
                            credit={application}
                            onOpenCredit={onOpenCredit}
                          />
                          <strong>
                            {ars(
                              application.debit === "0.00"
                                ? "0.00"
                                : `-${application.debit}`,
                            )}
                          </strong>
                          {application.benefit !== "0.00" && (
                            <small>Beneficio {ars(application.benefit)}</small>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function SaleCreditUses({
  sale,
  onOpenCredit,
}: {
  readonly sale: SaleDetail;
  readonly onOpenCredit?: OpenCredit | undefined;
}) {
  const applications = sale.balanceApplications;
  if (!applications?.length && sale.debit === "0.00" && sale.benefit === "0.00")
    return null;
  return (
    <section className="consult-sale-funding">
      <h3>Créditos utilizados</h3>
      {applications?.length ? (
        <ul className="sale-credit-uses">
          {applications.map((application) => (
            <li key={application.originId}>
              <SaleCreditReference
                credit={application}
                onOpenCredit={onOpenCredit}
              />
              <strong>
                {ars(
                  application.debit === "0.00"
                    ? "0.00"
                    : `-${application.debit}`,
                )}
              </strong>
              {application.benefit !== "0.00" && (
                <small>Beneficio {ars(application.benefit)}</small>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>No está disponible el desglose por crédito.</p>
      )}
    </section>
  );
}

export function useSaleDetail(id: string | null) {
  return useQuery({
    queryKey: ["sales", "detail", id],
    enabled: Boolean(id),
    queryFn: ({ signal }) =>
      requestJson<SaleDetail>(`${salesPath}/${encodeURIComponent(id ?? "")}`, {
        signal,
      }),
  });
}

function SaleSummary({
  sale,
  onOpenSale,
}: {
  readonly sale: SaleDetail;
  readonly onOpenSale: (id: string) => void;
}) {
  return (
    <>
      <strong className="consult-short-reference">{sale.id.slice(0, 8)}</strong>
      <p className="consult-reference-text">Referencia {sale.id}</p>
      <SaleEvents events={sale.events} />
      {sale.exchangeOrigin && (
        <div>
          <button
            className="movement-reference"
            type="button"
            onClick={() => onOpenSale(sale.exchangeOrigin!.saleId)}
          >
            Venta {sale.exchangeOrigin.saleId.slice(0, 8)} · original
          </button>
          <p>
            Reemplazó la prenda #{sale.exchangeOrigin.code} ·{" "}
            {sale.exchangeOrigin.product ?? "Prenda sin nombre"} ·{" "}
            {sale.exchangeOrigin.supplier}
          </p>
          <p>
            Cobro nuevo registrado en el cambio:{" "}
            {ars(sale.exchangeOrigin.newCash)}
          </p>
        </div>
      )}
      <p>
        {localDate(sale.registeredAt)} · {sale.actor} ·{" "}
        {methodLabel(sale.method)}
      </p>
      {sale.buyer && <p>Compradora: {sale.buyer}</p>}
      <p>Condiciones comerciales, versión {sale.conditionsVersion}</p>
      <PaymentFigures
        value={sale}
        externalLabel={
          sale.exchangeOrigin
            ? "Financiación externa atribuida"
            : "Dinero externo"
        }
      />
    </>
  );
}

export function ConsultSaleContent({
  sale,
  csrf,
  canInventory,
  onOpenSale,
  onOpenCredit,
}: {
  readonly sale: SaleDetail;
  readonly csrf: string;
  readonly canInventory: boolean;
  readonly onOpenSale: (id: string) => void;
  readonly onOpenCredit?: OpenCredit | undefined;
}) {
  const [chosen, setChosen] = useState(
    sale.lines.find((line) => line.active)?.id ?? null,
  );
  const selected = sale.lines.find((line) => line.id === chosen);
  return (
    <>
      <SaleSummary sale={sale} onOpenSale={onOpenSale} />
      <SaleCreditUses sale={sale} onOpenCredit={onOpenCredit} />
      <h3>Prendas de la venta</h3>
      <SelectionActionBar
        noun="prenda"
        selectedCount={selected ? 1 : 0}
        actions={
          selected
            ? [
                <CorrectionPanel
                  key={selected.id + "-price"}
                  csrf={csrf}
                  allowed={selected.active}
                  target={{
                    kind: "price",
                    id: selected.id,
                    amount: selected.price,
                    discountBps: selected.discountBps,
                  }}
                />,
                <CorrectionPanel
                  key={selected.id + "-exchange"}
                  csrf={csrf}
                  allowed={selected.active}
                  target={{ kind: "exchange", id: selected.id }}
                />,
              ]
            : []
        }
      />
      <SaleLines
        lines={sale.lines}
        canInventory={canInventory}
        selection={{ id: chosen, choose: setChosen }}
        onOpenCredit={onOpenCredit}
      />
      <CorrectionHistory kind="void" id={sale.id} onOpenSale={onOpenSale} />
      <div className="consult-actions">
        <CorrectionPanel
          csrf={csrf}
          allowed={sale.lines.some(
            (line) => line.active || line.credited !== "0.00",
          )}
          target={{ kind: "void", id: sale.id }}
        />
      </div>
    </>
  );
}
