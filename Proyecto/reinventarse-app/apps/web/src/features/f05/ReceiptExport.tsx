import type {
  AccountCredit,
  SaleDetail,
  Withdrawal,
} from "@reinventarse/contracts";
import {
  PrintableReceipt,
  type ReceiptContent,
} from "../../shared/ui/ReceiptDocument.js";
import { withdrawalStatus } from "../f06/WithdrawalDetails.js";
import {
  cashAmount,
  cashMovementLabel,
  cashMovementStates,
  type CashMovement,
} from "../f06/cash-presentation.js";
import { eventLabels } from "./SaleDetails.js";
import { ars, creditStatusLabel, localDate, methodLabel } from "./shared.js";

export type ManagementReceipt =
  | { readonly kind: "sale"; readonly data: SaleDetail }
  | { readonly kind: "withdrawal"; readonly data: Withdrawal }
  | { readonly kind: "cash"; readonly data: CashMovement }
  | { readonly kind: "credit"; readonly data: AccountCredit };

function saleReceipt(sale: SaleDetail): ReceiptContent {
  const hasActiveLines = sale.lines.some((line) => line.active);
  const annulled = sale.events?.includes("void");
  const state = hasActiveLines
    ? annulled
      ? "Anulación parcial"
      : "Confirmada"
    : annulled
      ? "Anulada"
      : "Sin prendas vigentes";
  return {
    title: "Comprobante de venta",
    status: [
      state,
      ...(sale.events ?? [])
        .filter((event) => event !== "void")
        .map((event) => eventLabels[event]),
    ].join(" · "),
    fields: [
      ["Fecha de registro", localDate(sale.registeredAt)],
      ["Medio de cobro", methodLabel(sale.method)],
      ["Registró", sale.actor],
      ["Condiciones comerciales", `Versión ${sale.conditionsVersion}`],
      ...(sale.buyer ? [["Compradora", sale.buyer] as const] : []),
      ...(sale.exchangeOrigin
        ? [["Venta de origen", sale.exchangeOrigin.saleId] as const]
        : []),
    ],
    amounts: [
      ["Total vigente", ars(sale.total)],
      ["Saldo utilizado", ars(sale.debit)],
      ["Beneficio aplicado", ars(sale.benefit)],
      [
        sale.exchangeOrigin
          ? "Financiación externa atribuida"
          : "Dinero externo",
        ars(sale.external),
      ],
      ...(sale.exchangeOrigin
        ? [
            [
              "Cobro nuevo en el cambio",
              ars(sale.exchangeOrigin.newCash),
            ] as const,
          ]
        : []),
    ],
    items: {
      title: "Prendas de la venta",
      columns: ["Prenda", "Proveedora", "Estado", "Importe"],
      rows: sale.lines.map((line) => ({
        id: line.id,
        cells: [
          `#${line.code} · ${line.product ?? "Prenda sin nombre"}`,
          line.supplier,
          line.active ? "Vigente" : "Histórico",
          ars(line.price),
        ],
      })),
    },
  };
}

function withdrawalReceipt(withdrawal: Withdrawal): ReceiptContent {
  const confirmed = withdrawal.status === "confirmed";
  return {
    title: "Comprobante de retiro de saldo",
    status: [
      withdrawalStatus[withdrawal.status],
      ...(withdrawal.holderCorrected ? ["Titular rectificada"] : []),
    ].join(" · "),
    fields: [
      ["Proveedora titular", withdrawal.supplierName],
      ["Fecha de preparación", localDate(withdrawal.preparedAt)],
      ["Medio de entrega", methodLabel(withdrawal.method)],
      ...(withdrawal.resolvedAt
        ? [["Fecha de resolución", localDate(withdrawal.resolvedAt)] as const]
        : []),
      ...(withdrawal.resolution?.actorName
        ? [["Resolvió", withdrawal.resolution.actorName] as const]
        : []),
    ],
    amounts: [
      [
        confirmed ? "Importe del retiro" : "Importe solicitado",
        ars(withdrawal.amount),
      ],
    ],
    ...(!confirmed
      ? { note: "Este estado no acredita una entrega de dinero." }
      : {}),
    ...(withdrawal.applications.length > 0
      ? {
          items: {
            title: "Créditos aplicados",
            columns: ["Origen", "Referencia del crédito", "Importe aplicado"],
            rows: withdrawal.applications.map((application) => ({
              id: application.originId,
              cells: [
                application.code
                  ? `Prenda #${application.code} · ${application.product ?? "Prenda sin nombre"}`
                  : "Arrastre",
                application.originId,
                ars(application.amount),
              ],
            })),
          },
        }
      : {}),
  };
}

function creditReceipt(credit: AccountCredit): ReceiptContent {
  return {
    title: credit.saleId
      ? "Comprobante de crédito por venta"
      : "Comprobante de crédito de arrastre",
    status: [
      creditStatusLabel(credit),
      ...(credit.corrections?.includes("opening")
        ? ["Arrastre rectificado"]
        : []),
      ...(credit.corrections?.includes("blocked")
        ? ["Pendiente de revisión"]
        : []),
    ].join(" · "),
    fields: [
      ["Proveedora titular", credit.supplierName],
      ["Fecha de acreditación", localDate(credit.creditedAt)],
      [
        "Origen",
        credit.saleId
          ? "Venta de una prenda de la proveedora"
          : "Saldo inicial heredado",
      ],
      ...(credit.saleId ? [["Venta de origen", credit.saleId] as const] : []),
      ...(credit.code
        ? [
            [
              "Prenda",
              `#${credit.code} · ${credit.product ?? "Prenda sin nombre"}`,
            ] as const,
          ]
        : []),
    ],
    amounts: credit.reconciled
      ? [
          ["Acreditado", ars(credit.initial)],
          ["Usado en compras", ars(credit.purchased)],
          ["Retirado", ars(credit.withdrawn)],
          ["Beneficio aplicado", ars(credit.benefit)],
          ["Saldo pendiente", ars(credit.remaining)],
        ]
      : [],
    ...(!credit.reconciled
      ? { note: "Los importes del crédito quedan pendientes de verificación." }
      : {}),
  };
}

function cashReceipt(entry: CashMovement): ReceiptContent {
  const { corrected, pending } = cashMovementStates(entry);
  const { internal, label } = cashAmount(entry);
  return {
    title: "Constancia de movimiento de Caja",
    status: [
      corrected ? "Rectificado" : "Registrado",
      ...(pending ? ["Pendiente de revisión"] : []),
    ].join(" · "),
    fields: [
      ["Tipo de movimiento", cashMovementLabel(entry)],
      ["Fecha y hora", localDate(entry.at)],
      [internal ? "Medio de origen" : "Medio", methodLabel(entry.method)],
      ...(entry.destination
        ? [["Medio de destino", methodLabel(entry.destination)] as const]
        : []),
      ...(entry.actorName ? [["Registró", entry.actorName] as const] : []),
      ...(entry.concept ? [["Concepto", entry.concept] as const] : []),
      ...(entry.partnerName ? [["Socia", entry.partnerName] as const] : []),
      ...(entry.saleId ? [["Venta relacionada", entry.saleId] as const] : []),
      ...(entry.withdrawalId
        ? [["Retiro relacionado", entry.withdrawalId] as const]
        : []),
    ],
    amounts: [[internal ? "Importe trasladado" : "Importe en Caja", label]],
    ...(internal
      ? {
          note: "Traslado entre medios. El total de dinero registrado se mantiene.",
        }
      : {}),
  };
}

function receiptContent(receipt: ManagementReceipt): ReceiptContent {
  switch (receipt.kind) {
    case "sale":
      return saleReceipt(receipt.data);
    case "withdrawal":
      return withdrawalReceipt(receipt.data);
    case "cash":
      return cashReceipt(receipt.data);
    case "credit":
      return creditReceipt(receipt.data);
  }
}

export function ReceiptExport({
  receipt,
}: {
  readonly receipt: ManagementReceipt | null;
}) {
  return (
    <>
      <button
        type="button"
        className="button consult-export"
        disabled={!receipt}
        onClick={() => window.print()}
      >
        Exportar comprobante
      </button>
      {receipt && (
        <PrintableReceipt
          content={receiptContent(receipt)}
          reference={receipt.data.id}
          description="Comprobante interno de gestión · Sin validez fiscal"
        />
      )}
    </>
  );
}
