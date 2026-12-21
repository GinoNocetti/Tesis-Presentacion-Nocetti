import type { Withdrawal } from "@reinventarse/contracts";
import { Link } from "react-router";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { useSession } from "../security/session-context.js";
import { ars, localDate, methodLabel } from "../f05/shared.js";
import { creditReferenceLabel } from "../f05/movement-consultation.js";

export const withdrawalStatus = {
  protected: "Retiro protegido",
  uncertain: "Entrega incierta · revisión de Socia",
  confirmed: "Retiro confirmado",
  cancelled: "Retiro cancelado",
};

export function WithdrawalDetails({
  withdrawal,
  featured = false,
  consultation = false,
  onOpenCredit,
}: {
  readonly withdrawal: Withdrawal;
  readonly featured?: boolean;
  readonly consultation?: boolean;
  readonly onOpenCredit?: (id: string, account: string) => void;
}) {
  const { applications, resolution } = withdrawal;
  const { session } = useSession();
  const canSeeStatement =
    session?.actor.role === "socia" ||
    session?.actor.capabilities.includes("supplierAccount.statement");
  const applicationList = (
    <div className="withdrawal-application-list">
      <p>
        {applications.length}{" "}
        {applications.length === 1 ? "aplicación" : "aplicaciones"} en los
        créditos de la cuenta
      </p>
      <ul>
        {applications.map(({ originId, originKind, amount, code, product }) => (
          <li key={originId}>
            {code
              ? `Prenda #${code} · ${product ?? "Prenda sin nombre"}`
              : "Arrastre"}{" "}
            ·{" "}
            {canSeeStatement && onOpenCredit ? (
              <button
                className="movement-reference"
                type="button"
                onClick={() => onOpenCredit(originId, withdrawal.supplierId)}
              >
                {creditReferenceLabel(originId, originKind)}
              </button>
            ) : canSeeStatement ? (
              <Link
                to={`/gestion/saldos?cuenta=${withdrawal.supplierId}&credito=${originId}`}
              >
                {creditReferenceLabel(originId, originKind)}
              </Link>
            ) : (
              <span title={originId}>
                {creditReferenceLabel(originId, originKind)}
              </span>
            )}{" "}
            · {ars(amount)}
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <div className="economic-panel">
      {featured ? (
        <div
          className="account-withdrawal-identity"
          data-status={withdrawal.status}
        >
          <AdministrativeIconView name="layers" />
          <div>
            <strong>{withdrawal.supplierName}</strong>
            <p>
              <strong>{ars(withdrawal.amount)}</strong> ·{" "}
              {methodLabel(withdrawal.method)}
            </p>
          </div>
        </div>
      ) : (
        <strong
          role="status"
          className={
            consultation ? "state-pill consult-withdrawal-status" : undefined
          }
          data-status={consultation ? withdrawal.status : undefined}
        >
          {withdrawalStatus[withdrawal.status]}
        </strong>
      )}
      {withdrawal.holderCorrected && (
        <span className="state-pill economic-state--withdrawal">
          Titular rectificada
        </span>
      )}
      {consultation ? (
        <div className="consult-withdrawal-summary">
          <strong>{withdrawal.supplierName}</strong>
          <strong>{ars(withdrawal.amount)}</strong>
          <strong>{methodLabel(withdrawal.method)}</strong>
        </div>
      ) : (
        !featured && (
          <p>
            {withdrawal.supplierName} · {ars(withdrawal.amount)} ·{" "}
            {methodLabel(withdrawal.method)}
          </p>
        )
      )}
      <p>
        Referencia del retiro{" "}
        <span title={withdrawal.id}>
          {consultation ? withdrawal.id : withdrawal.id.slice(0, 8)}
        </span>
      </p>
      {withdrawal.resolvedAt && (
        <p>Resolución {localDate(withdrawal.resolvedAt)}</p>
      )}
      {resolution?.actorName && <p>Resolvió {resolution.actorName}</p>}
      {resolution?.note && <p>Qué verificaste: {resolution.note}</p>}
      {applications.length ? (
        consultation ? (
          <details
            className="economic-calculator-disclosure consult-disclosure disclosure-motion"
            open
          >
            <summary>Aplicaciones del retiro</summary>
            {applicationList}
          </details>
        ) : (
          applicationList
        )
      ) : (
        withdrawal.status === "cancelled" && (
          <p>Sin aplicaciones en los créditos de la cuenta.</p>
        )
      )}
    </div>
  );
}
