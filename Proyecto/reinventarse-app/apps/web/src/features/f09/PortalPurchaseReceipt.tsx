import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { ApiClientError } from "../../shared/api-client.js";
import { formatArgentineMoney as money } from "../../shared/ui/format-display.js";
import {
  PrintableReceipt,
  ReceiptDocument,
  type ReceiptContent,
} from "../../shared/ui/ReceiptDocument.js";
import { localDate, methodLabel } from "../f05/shared.js";
import { portalApi, privatePortalKey } from "./portal-api.js";

export function PortalPurchaseReceipt({
  applicationId,
  csrfToken,
}: {
  readonly applicationId: string;
  readonly csrfToken: string;
}) {
  const query = useQuery({
    queryKey: [
      ...privatePortalKey,
      csrfToken,
      "purchase-receipt",
      applicationId,
    ],
    queryFn: () => portalApi.purchaseReceipt(applicationId),
    retry: false,
  });
  const back = (
    <Link className="button button--quiet" to="/portal/movimientos">
      Volver a Movimientos
    </Link>
  );

  if (query.isPending)
    return (
      <section className="portal-card">
        <p role="status">Cargando comprobante…</p>
        {back}
      </section>
    );
  if (query.isError) {
    const unavailable =
      query.error instanceof ApiClientError &&
      [400, 404].includes(query.error.status);
    return (
      <section className="portal-card">
        <h2>Comprobante de compra</h2>
        <p role="alert">
          {unavailable
            ? "Este comprobante no está disponible en tu cuenta."
            : "No pudimos cargar el comprobante."}
        </p>
        <div className="portal-receipt-actions">
          {back}
          {!unavailable && (
            <button
              className="button button--quiet"
              type="button"
              onClick={() => void query.refetch()}
            >
              Reintentar
            </button>
          )}
        </div>
      </section>
    );
  }

  const receipt = query.data;
  const content: ReceiptContent = {
    title: "Comprobante de compra",
    status: "Registrada",
    fields: [
      ["Fecha y hora", localDate(receipt.registeredAt)],
      ["Medio de cobro", methodLabel(receipt.method)],
    ],
    amounts: [
      ["Total de la compra", money(receipt.total)],
      ["Saldo utilizado", money(receipt.debit)],
      ["Beneficio aplicado", money(receipt.benefit)],
      ["Pago adicional", money(receipt.external)],
    ],
    items: {
      title: "Prendas de la compra",
      columns: ["Prenda", "Importe"],
      rows: receipt.items.map(({ code, product, price }) => ({
        id: code,
        cells: [
          product ? `#${code} · ${product}` : `Prenda #${code}`,
          money(price),
        ],
      })),
    },
  };
  const receiptProps = {
    content,
    reference: receipt.reference,
    className: "portal-purchase-document",
  };
  return (
    <section
      className="portal-card portal-purchase-receipt"
      aria-label="Comprobante de compra"
    >
      <ReceiptDocument {...receiptProps} />
      <div className="portal-receipt-actions">
        {back}
        <button className="button" type="button" onClick={() => window.print()}>
          Imprimir o guardar PDF
        </button>
      </div>
      <PrintableReceipt {...receiptProps} />
    </section>
  );
}
