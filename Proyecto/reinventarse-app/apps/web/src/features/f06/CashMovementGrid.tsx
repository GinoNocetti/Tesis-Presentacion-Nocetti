import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { DataGrid, type DataGridColumn } from "../../shared/ui/DataGrid.js";
import { localDate, methodLabel, WrappedArs } from "../f05/shared.js";
import { CashMovementBadges } from "./CashMovementDetail.js";
import {
  cashAmount,
  cashMovementLabel,
  type CashMovement,
} from "./cash-presentation.js";
import "./cash-movement-grid.css";

export function CashMovementGrid({
  entries,
  openMovement,
}: {
  readonly entries: readonly CashMovement[];
  readonly openMovement: (id: string) => void;
}) {
  const columns: readonly DataGridColumn<CashMovement>[] = [
    {
      id: "kind",
      label: "Tipo de movimiento",
      render: (entry) => (
        <>
          <strong>{cashMovementLabel(entry)}</strong>
          <div className="cash-entries-badges">
            <CashMovementBadges entry={entry} />
          </div>
        </>
      ),
    },
    {
      id: "method",
      label: "Medio",
      render: (entry) => (
        <span className="cash-grid__method">
          <AdministrativeIconView
            name={
              entry.destination
                ? "arrow-left-right"
                : entry.method === "cash"
                  ? "banknote"
                  : "landmark"
            }
          />
          <span>
            {methodLabel(entry.method)}
            {entry.destination && ` → ${methodLabel(entry.destination)}`}
          </span>
        </span>
      ),
    },
    {
      id: "concept",
      label: "Concepto / Detalle",
      render: (entry) =>
        entry.concept || entry.partnerName ? (
          <div className="cash-grid__concept">
            {entry.concept && <p>{entry.concept}</p>}
            {entry.partnerName && <p>Socia · {entry.partnerName}</p>}
          </div>
        ) : (
          <span className="cash-grid__empty">—</span>
        ),
    },
    {
      id: "reference",
      label: "Referencia",
      showCompactLabel: true,
      render: (entry) => (
        <button
          className="movement-reference"
          type="button"
          onClick={() => openMovement(entry.id)}
        >
          {entry.id.slice(0, 8)}
        </button>
      ),
    },
    {
      id: "date",
      label: "Fecha",
      showCompactLabel: true,
      render: (entry) => (
        <time dateTime={entry.at}>
          {localDate(entry.at).replace(/([ap]\.)\s(m\.)/g, "$1\u00a0$2")}
        </time>
      ),
    },
    {
      id: "actor",
      label: "Registrado por",
      render: (entry) =>
        entry.actorName ? (
          <>
            <span className="cash-grid__actor-prefix">Registró </span>
            {entry.actorName}
          </>
        ) : (
          <span className="cash-grid__empty">—</span>
        ),
    },
    {
      id: "amount",
      label: "Importe",
      align: "end",
      render: (entry) => {
        const { prefix, tone } = cashAmount(entry);
        return (
          <strong data-cash-tone={tone}>
            <WrappedArs amount={entry.amount} prefix={prefix} />
          </strong>
        );
      },
    },
  ];
  return (
    <DataGrid
      className="cash-movement-grid"
      label="Grilla de movimientos de Caja"
      compactHeading={{ start: "Movimiento", end: "Importe" }}
      columns={columns}
      rows={entries}
      rowKey={(entry) => entry.id}
    />
  );
}
