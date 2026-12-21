import type { AccountMovements } from "@reinventarse/contracts";
import { Fragment } from "react";
import {
  AdministrativeIconView,
  type AdministrativeIcon,
} from "../../shared/ui/AdministrativeUi.js";
import { DataGrid, type DataGridColumn } from "../../shared/ui/DataGrid.js";
import { ars, localDate, WrappedArs } from "./shared.js";
import {
  creditReferenceLabel,
  type MovementReference,
} from "./movement-consultation.js";
import "./account-movement-grid.css";

export const movementLabels = {
  opening: "Arrastre",
  credit: "Crédito por venta",
  purchase: "Compra con saldo",
  withdrawal: "Retiro",
};

type Entry = AccountMovements["items"][number];
const movementIcons = {
  opening: "history",
  credit: "tag",
  purchase: "shopping-bag",
  withdrawal: "banknote",
} satisfies Record<Entry["kind"], AdministrativeIcon>;

type GridMovement = {
  readonly entry: Entry;
  readonly applications: Entry[];
};
type MovementAccess = {
  readonly canSeeSales: boolean;
  readonly canPayout: boolean;
  readonly canStatement: boolean;
  readonly openReference: (detail: MovementReference) => void;
};

function garmentDetail(entry: Entry) {
  return entry.code
    ? `Prenda #${entry.code} · ${entry.product ?? "Prenda sin nombre"}`
    : null;
}

function MovementReferences({
  entry,
  canSeeSales,
  canPayout,
  canStatement,
  openReference,
  empty = null,
  applications = [entry],
}: MovementAccess & {
  readonly entry: Entry;
  readonly empty?: string | null;
  readonly applications?: readonly Entry[];
}) {
  const credits = new Map<
    string,
    { id: string; account: string; kind: Entry["originKind"] }
  >();
  if (canStatement) {
    for (const application of applications) {
      if (application.originId && application.supplierId) {
        const key = `${application.supplierId}/${application.originId}`;
        if (!credits.has(key)) {
          credits.set(key, {
            id: application.originId,
            account: application.supplierId,
            kind: application.originKind,
          });
        }
      }
    }
  }
  if (!entry.saleId && !entry.withdrawalId && credits.size === 0) return empty;
  return (
    <div className="movement-reference-list">
      {entry.saleId &&
        (canSeeSales ? (
          <button
            type="button"
            className="movement-reference"
            onClick={() => openReference({ kind: "venta", id: entry.saleId! })}
          >
            Venta {entry.saleId.slice(0, 8)}
          </button>
        ) : (
          <span>Venta {entry.saleId.slice(0, 8)}</span>
        ))}
      {entry.withdrawalId &&
        (canPayout ? (
          <button
            type="button"
            className="movement-reference"
            onClick={() =>
              openReference({ kind: "retiro", id: entry.withdrawalId! })
            }
          >
            Retiro {entry.withdrawalId.slice(0, 8)}
          </button>
        ) : (
          <span>Retiro {entry.withdrawalId.slice(0, 8)}</span>
        ))}
      {[...credits].map(([key, { id, account, kind }]) => (
        <button
          key={key}
          type="button"
          className="movement-reference"
          onClick={() => openReference({ kind: "credito", id, account })}
        >
          {creditReferenceLabel(id, kind)}
        </button>
      ))}
    </div>
  );
}

function MovementNotes({ entry }: { readonly entry: Entry }) {
  return (
    <>
      {entry.corrected && (
        <span className="state-pill economic-state--opening">
          Corrección registrada
        </span>
      )}
      {entry.pendingCorrection && (
        <span className="state-pill economic-state--blocked">
          Pendiente de revisión
        </span>
      )}
      {entry.resultingBalance && (
        <p>Saldo resultante {ars(entry.resultingBalance)}</p>
      )}
      {entry.benefit !== "0.00" && <p>Beneficio {ars(entry.benefit)}</p>}
    </>
  );
}

function groupPageMovements(entries: readonly Entry[]): GridMovement[] {
  const groups = new Map<string, GridMovement>();
  for (const entry of entries) {
    const operation =
      entry.kind === "purchase" ? entry.saleId : entry.withdrawalId;
    const key =
      entry.supplierId &&
      operation &&
      (entry.kind === "purchase" || entry.kind === "withdrawal")
        ? `${entry.kind}/${entry.supplierId}/${operation}`
        : entry.id;
    const group = groups.get(key);
    if (group) {
      group.applications.push(entry);
    } else {
      groups.set(key, { entry, applications: [entry] });
    }
  }
  return [...groups.values()];
}

function GridAmount({ amount }: { readonly amount: string }) {
  return (
    <strong className="movement-grid__amount">
      <WrappedArs amount={amount} />
    </strong>
  );
}

function MovementCard({
  entry,
  general,
  canSeeSales,
  canPayout,
  canStatement,
  openReference,
}: MovementAccess & {
  readonly entry: Entry;
  readonly general: boolean;
}) {
  return (
    <li className="movement-card">
      {general && <strong>{entry.supplierName}</strong>}
      <p>
        <strong>
          {movementLabels[entry.kind]} ·{" "}
          <span className="movement-amount">{ars(entry.amount)}</span>
        </strong>
      </p>
      <p>
        <time dateTime={entry.at}>{localDate(entry.at)}</time>
        {entry.code && ` · ${garmentDetail(entry)}`}
      </p>
      <MovementReferences
        {...{ entry, canSeeSales, canPayout, canStatement, openReference }}
      />
      <MovementNotes entry={entry} />
    </li>
  );
}

export function AccountMovementResults({
  format,
  entries,
  general,
  ...access
}: MovementAccess & {
  readonly format: "cards" | "grid";
  readonly entries: readonly Entry[];
  readonly general: boolean;
}) {
  if (format === "cards") {
    return (
      <ul className="movements-cards">
        {entries.map((entry) => (
          <MovementCard
            key={entry.id}
            entry={entry}
            general={general}
            {...access}
          />
        ))}
      </ul>
    );
  }

  const columns: readonly DataGridColumn<GridMovement>[] = [
    {
      id: "supplier",
      label: "Proveedora",
      render: ({ entry }) => entry.supplierName ?? "—",
    },
    {
      id: "kind",
      label: "Tipo de movimiento",
      render: ({ entry }) => (
        <span className="movement-grid__kind">
          <AdministrativeIconView name={movementIcons[entry.kind]} />
          {movementLabels[entry.kind]}
        </span>
      ),
    },
    {
      id: "detail",
      label: "Detalle",
      render: ({ entry, applications }) => (
        <div className="movement-grid__detail">
          {applications.length > 1 && <p>{applications.length} aplicaciones</p>}
          {applications.map((entry) => (
            <Fragment key={entry.id}>
              {entry.code && <p>{garmentDetail(entry)}</p>}
              <MovementNotes entry={entry} />
            </Fragment>
          ))}
          {applications.length === 1 &&
            !entry.code &&
            !entry.corrected &&
            !entry.pendingCorrection &&
            !entry.resultingBalance &&
            entry.benefit === "0.00" && (
              <span className="movement-grid__empty-detail">—</span>
            )}
        </div>
      ),
    },
    {
      id: "references",
      label: "Referencias",
      showCompactLabel: true,
      render: ({ entry, applications }) => (
        <MovementReferences
          entry={entry}
          applications={applications}
          empty="—"
          {...access}
        />
      ),
    },
    {
      id: "date",
      label: "Fecha",
      showCompactLabel: true,
      render: ({ entry }) => (
        <time dateTime={entry.at}>
          {localDate(entry.at).replace(/([ap]\.)\s(m\.)/g, "$1\u00a0$2")}
        </time>
      ),
    },
    {
      id: "amount",
      label: "Importe",
      align: "end",
      render: ({ applications }) => (
        <div className="movement-grid__detail">
          {applications.map((entry) => (
            <GridAmount key={entry.id} amount={entry.amount} />
          ))}
        </div>
      ),
    },
  ];

  return (
    <DataGrid
      className="movement-grid"
      label="Grilla de movimientos de saldos"
      compactHeading={{ start: "Movimiento", end: "Importe" }}
      columns={columns}
      rows={groupPageMovements(entries)}
      rowKey={({ entry }) => entry.id}
    />
  );
}
