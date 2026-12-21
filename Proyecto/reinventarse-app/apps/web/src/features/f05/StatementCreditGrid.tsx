import type { AccountStatementList } from "@reinventarse/contracts";
import { Link } from "react-router";
import {
  IconActionButton,
} from "../../shared/ui/AdministrativeUi.js";
import { DataGrid, type DataGridColumn } from "../../shared/ui/DataGrid.js";
import { OriginLabel } from "./AccountOverview.js";
import { CreditAmount, creditFigures } from "./CreditEconomics.js";
import {
  creditReferenceLabel,
  type MovementReference,
} from "./movement-consultation.js";
import { localDate } from "./shared.js";
import "./statement-credit-grid.css";

type Credit = AccountStatementList["origins"][number];
type OpenReference = (reference: MovementReference) => void;
export const statementStatuses = {
  active: "Vigente",
  spent: "Agotado",
  reversed: "Revertido",
  incomplete: "Historial incompleto",
};

export function StatementCreditStates({ credit }: { readonly credit: Credit }) {
  const { status, appliedCorrections, pendingCorrections } = credit;
  const rectified = appliedCorrections > 0 && status !== "reversed";
  return (
    <div className="statement-credit-states">
      {(status !== "active" || !rectified) && (
        <span className="state-pill" data-state={status}>
          {statementStatuses[status]}
        </span>
      )}
      {rectified && (
        <span className="state-pill" data-state="corrected">
          Rectificado
        </span>
      )}
      {pendingCorrections > 0 && (
        <span className="state-pill economic-state--blocked">
          Pendiente de revisión
        </span>
      )}
    </div>
  );
}

export function StatementCreditGrid({
  credits,
  canSeeSales,
  canInventory,
  canPayout,
  openReference,
}: {
  readonly credits: readonly Credit[];
  readonly canSeeSales: boolean;
  readonly canInventory: boolean;
  readonly canPayout: boolean;
  readonly openReference: OpenReference;
}) {
  const creditReference = (credit: Credit) =>
    openReference({
      kind: "credito",
      id: credit.id,
      account: credit.supplierId,
    });
  function operationReference(
    kind: "venta" | "retiro",
    id: string,
    label: string,
  ) {
    if (kind === "venta" ? !canSeeSales : !canPayout)
      return <span>{label}</span>;
    return (
      <button
        type="button"
        className="movement-reference"
        onClick={() => openReference({ kind, id })}
      >
        {label}
      </button>
    );
  }
  const columns: readonly DataGridColumn<Credit>[] = [
    {
      id: "supplier",
      label: "Proveedora",
      render: (credit) => (
        <div className="statement-grid__supplier">
          <span>{credit.supplierName}</span>
          <span className="statement-grid__header-balance" aria-hidden="true">
            <CreditAmount credit={credit} field="remaining" />
          </span>
        </div>
      ),
    },
    {
      id: "origin",
      label: "Origen / Prenda",
      render: (credit) => (
        <div className="statement-grid__origin">
          <span>
            {credit.saleId ? "Crédito por venta" : "Saldo inicial heredado"}
          </span>
          {credit.saleId && (
            <p>
              <OriginLabel origin={credit} />
            </p>
          )}
        </div>
      ),
    },
    {
      id: "references",
      label: "Referencias",
      showCompactLabel: true,
      render: (credit) => {
        const replacement = credit.economics?.reversal?.replacementSaleId;
        return (
          <div className="movement-reference-list">
            <button
              type="button"
              className="movement-reference"
              onClick={() => creditReference(credit)}
            >
              {creditReferenceLabel(
                credit.id,
                credit.saleId ? "sale" : "opening",
              )}
            </button>
            {credit.saleId &&
              operationReference(
                "venta",
                credit.saleId,
                `Venta ${credit.saleId.slice(0, 8)}`,
              )}
            {canInventory && credit.itemId && (
              <Link
                className="movement-reference"
                to={`/gestion/inventario?prenda=${credit.itemId}`}
              >
                Ver ficha de la prenda
              </Link>
            )}
            {replacement &&
              operationReference(
                "venta",
                replacement,
                `Venta de reemplazo ${replacement.slice(0, 8)}`,
              )}
            {credit.applications.map(({ id, saleId, withdrawalId }) => (
              <div key={id}>
                {saleId
                  ? operationReference(
                      "venta",
                      saleId,
                      `Venta ${saleId.slice(0, 8)}`,
                    )
                  : withdrawalId &&
                    operationReference(
                      "retiro",
                      withdrawalId,
                      `Retiro ${withdrawalId.slice(0, 8)}`,
                    )}
              </div>
            ))}
          </div>
        );
      },
    },
    {
      id: "date",
      label: "Fecha",
      showCompactLabel: true,
      render: (credit) => (
        <time dateTime={credit.creditedAt}>
          {localDate(credit.creditedAt).replace(
            /([ap]\.)\s(m\.)/g,
            "$1\u00a0$2",
          )}
        </time>
      ),
    },
    {
      id: "status",
      label: "Estado",
      render: (credit) => <StatementCreditStates credit={credit} />,
    },
    {
      id: "detail",
      label: "Detalle",
      render: (credit) => (
        <IconActionButton
          icon="view"
          label="Ver detalle del crédito"
          hideTooltipAfterClick="until-next-hover"
          onClick={() => creditReference(credit)}
        />
      ),
    },
    ...creditFigures.map(({ id, label }): DataGridColumn<Credit> => ({
      id,
      label,
      align: "end",
      showCompactLabel: true,
      render: (credit) => <CreditAmount credit={credit} field={id} />,
    })),
  ];
  return (
    <DataGrid
      wide
      className="statement-credit-grid"
      label="Grilla de créditos de Rendición"
      compactHeading={{ start: "Crédito", end: "Pendiente" }}
      columns={columns}
      rows={credits}
      rowKey={(credit) => credit.id}
    />
  );
}
