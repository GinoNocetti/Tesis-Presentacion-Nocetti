import { CorrectionHistory } from "../f07/CorrectionHistory.js";
import { CorrectionPanel } from "../f07/CorrectionPanel.js";
import type { MovementReference } from "../f05/movement-consultation.js";
import { localDate, methodLabel } from "../f05/shared.js";
import {
  cashAmount,
  cashMovementLabel,
  cashMovementStates,
  type CashMovement,
} from "./cash-presentation.js";

export function CashMovementBadges({
  entry,
}: {
  readonly entry: CashMovement;
}) {
  const { corrected, pending } = cashMovementStates(entry);
  return (
    <>
      {corrected && (
        <span className="state-pill economic-state--cash">Rectificado</span>
      )}
      {pending && (
        <span className="state-pill economic-state--blocked">
          Pendiente de revisión
        </span>
      )}
    </>
  );
}

export function CashMovementDetail({
  entry,
  canSeeSales,
  canPayout,
  correctionCsrf,
  open,
}: {
  readonly entry: CashMovement;
  readonly canSeeSales: boolean;
  readonly canPayout: boolean;
  readonly correctionCsrf?: string | undefined;
  readonly open: (ref: MovementReference) => void;
}) {
  const { label, tone, internal } = cashAmount(entry);
  const { saleId, withdrawalId } = entry;
  const direct = !saleId && !withdrawalId;
  const hasCorrections = Boolean(entry.corrections?.length);
  return (
    <>
      <div className="cash-entries-badges">
        <span className="state-pill cash-kind-pill">
          {cashMovementLabel(entry)}
        </span>
        <CashMovementBadges entry={entry} />
      </div>
      <dl className="economic-figures cash-detail-figures">
        <div>
          <dt>{internal ? "Importe trasladado" : "Importe en Caja"}</dt>
          <dd data-cash-tone={tone}>{label}</dd>
        </div>
        <div>
          <dt>{internal ? "Medios del traslado" : "Medio"}</dt>
          <dd>
            {methodLabel(entry.method)}
            {entry.destination && ` → ${methodLabel(entry.destination)}`}
          </dd>
        </div>
        <div>
          <dt>Fecha y hora</dt>
          <dd>
            <time dateTime={entry.at}>{localDate(entry.at)}</time>
          </dd>
        </div>
      </dl>
      {internal && (
        <p>Traslado entre medios. El total de dinero registrado se mantiene.</p>
      )}
      <p className="consult-reference-text">
        Referencia del movimiento · <strong>{entry.id}</strong>
      </p>
      {entry.concept && <p>Concepto · {entry.concept}</p>}
      {entry.partnerName && <p>Socia · {entry.partnerName}</p>}
      {entry.actorName && <p>Registró · {entry.actorName}</p>}
      {saleId && (
        <div className="cash-related-operation">
          <div>
            <strong>Venta relacionada</strong>
            <span>Venta {saleId.slice(0, 8)}</span>
          </div>
          {canSeeSales && (
            <button
              className="button button--quiet"
              type="button"
              onClick={() => open({ kind: "venta", id: saleId })}
            >
              Ver venta
            </button>
          )}
        </div>
      )}
      {withdrawalId && (
        <div className="cash-related-operation">
          <div>
            <strong>Retiro relacionado</strong>
            <span>Retiro {withdrawalId.slice(0, 8)}</span>
          </div>
          <button
            className="button button--quiet"
            type="button"
            onClick={() => open({ kind: "retiro", id: withdrawalId })}
          >
            Ver retiro
          </button>
        </div>
      )}
      {direct && hasCorrections && (
        <CorrectionHistory kind="cash" id={entry.id} />
      )}
      {withdrawalId && canPayout && hasCorrections && (
        <CorrectionHistory kind="withdrawal" id={withdrawalId} />
      )}
      {saleId && canSeeSales && (
        <CorrectionHistory
          kind="void"
          id={saleId}
          hideEmpty
          summary="Historial de correcciones de la venta"
          onOpenSale={(id) => open({ kind: "venta", id })}
        />
      )}
      {direct && correctionCsrf && (
        <div className="consult-actions">
          <CorrectionPanel
            csrf={correctionCsrf}
            target={{
              kind: "cash",
              id: entry.id,
              amount: entry.amount.replace(/^-/, ""),
              method: entry.method,
            }}
          />
        </div>
      )}
    </>
  );
}
