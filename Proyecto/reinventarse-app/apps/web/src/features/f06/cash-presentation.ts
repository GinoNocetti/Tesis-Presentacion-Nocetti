import type { CashMovementKind, CashPosition } from "@reinventarse/contracts";
import { ars } from "../f05/shared.js";

export type CashMovement = CashPosition["items"][number];
export const cashPath = "/api/v1/cash";
export const cashKinds = {
  sale: "Cobro de venta",
  withdrawal: "Retiro de proveedora",
  expense: "Gasto",
  contribution: "Aporte de socia",
  "partner-payout": "Retiro de socia",
  "internal-transfer": "Traslado interno",
} satisfies Record<CashMovementKind, string>;

export function cashMovementLabel(entry: CashMovement) {
  if (entry.kind) return cashKinds[entry.kind];
  if (entry.saleId) return cashKinds.sale;
  if (entry.withdrawalId) return cashKinds.withdrawal;
  return "Movimiento de Caja";
}

export function cashAmount(entry: CashMovement) {
  const negative = entry.amount.startsWith("-");
  const internal =
    entry.kind === "internal-transfer" || Boolean(entry.destination);
  const tone =
    internal || entry.amount === "0.00" ? "neutral" : negative ? "out" : "in";
  const prefix = tone === "in" ? "+" : "";
  return {
    label: `${prefix}${ars(entry.amount)}`,
    prefix,
    tone,
    internal,
  };
}

export function cashMovementStates(entry: CashMovement) {
  return {
    corrected:
      entry.corrections?.some(
        (kind) => kind === "cash" || kind === "withdrawal",
      ) ?? false,
    pending: entry.corrections?.includes("blocked") ?? false,
  };
}
