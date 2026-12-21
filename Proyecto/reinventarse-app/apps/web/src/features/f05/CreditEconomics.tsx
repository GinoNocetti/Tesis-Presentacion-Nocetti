import type { AccountCredit } from "@reinventarse/contracts";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import type { MovementReference } from "./movement-consultation.js";
import { ars, WrappedArs } from "./shared.js";
import "./credit-economics.css";

type CreditAmounts = Pick<
  AccountCredit,
  | "economics"
  | "reconciled"
  | "purchased"
  | "withdrawn"
  | "benefit"
  | "remaining"
>;

export const creditFigures = [
  { id: "original", label: "Crédito original" },
  { id: "used", label: "Crédito utilizado" },
  { id: "purchased", label: "Usado en compras" },
  { id: "withdrawn", label: "Retirado" },
  { id: "benefit", label: "Beneficio aplicado" },
  { id: "remaining", label: "Pendiente" },
] as const;

export function CreditAmount({
  credit,
  field,
}: {
  readonly credit: CreditAmounts;
  readonly field: (typeof creditFigures)[number]["id"];
}) {
  const value =
    field === "original"
      ? credit.economics?.original
      : field === "used"
        ? credit.economics?.used
        : credit.reconciled
          ? credit[field]
          : null;
  return value == null ? (
    <span className="credit-amount-unavailable">
      {field === "original" ? "Sin dato histórico" : "Sin verificar"}
    </span>
  ) : (
    <strong className="credit-amount">
      <WrappedArs amount={value} />
    </strong>
  );
}

export function CreditFigures({ credit }: { readonly credit: CreditAmounts }) {
  return (
    <dl className="credit-figures">
      {creditFigures.map(({ id, label }) => (
        <div key={id} data-figure={id}>
          <dt>{label}</dt>
          <dd>
            <CreditAmount credit={credit} field={id} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function CreditStatusNotice({
  credit,
  status,
  openReference,
}: {
  readonly credit: CreditAmounts;
  readonly status: "active" | "spent" | "reversed" | "incomplete";
  readonly openReference: (reference: MovementReference) => void;
}) {
  const reversal = credit.economics?.reversal;
  if (status === "spent") {
    return (
      <div className="credit-status-note" data-tone="success">
        <AdministrativeIconView name="circle-check" />
        <p>
          {credit.economics?.used && credit.economics.used !== "0.00"
            ? "Este crédito se utilizó por completo y ya no tiene saldo pendiente."
            : "Este crédito ya no tiene saldo pendiente."}
        </p>
      </div>
    );
  }
  if (status !== "reversed") return null;
  const replacement = reversal?.replacementSaleId;
  return (
    <div
      className="credit-status-note"
      data-tone={reversal?.kind === "void" ? "error" : "info"}
    >
      <AdministrativeIconView
        name={reversal?.kind === "void" ? "alert" : "info"}
      />
      <div>
        <p>
          {reversal?.kind === "void"
            ? "Este crédito fue revertido debido a la anulación de la venta que lo originó."
            : reversal?.kind === "exchange"
              ? "Este crédito perdió vigencia debido al cambio de la prenda."
              : "Este crédito fue revertido. El motivo no está disponible en el historial."}
        </p>
        {reversal?.amount != null && (
          <p>
            Importe revertido · <strong>{ars(reversal.amount)}</strong>
          </p>
        )}
        {replacement && (
          <button
            type="button"
            className="movement-reference"
            onClick={() => openReference({ kind: "venta", id: replacement })}
          >
            Venta de reemplazo {replacement.slice(0, 8)}
          </button>
        )}
      </div>
    </div>
  );
}
