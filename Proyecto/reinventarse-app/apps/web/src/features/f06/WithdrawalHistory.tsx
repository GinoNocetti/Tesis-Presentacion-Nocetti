import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { WithdrawalList } from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { DataGrid, type DataGridColumn } from "../../shared/ui/DataGrid.js";
import { FormField } from "../../shared/ui/FormField.js";
import {
  ViewFormatSelector,
  useViewFormat,
} from "../../shared/ui/ViewFormatSelector.js";
import {
  accountsPath,
  ars,
  localDate,
  methodLabel,
  QueryFeedback,
  useSearchTerm,
} from "../f05/shared.js";
import { withdrawalStatus } from "./WithdrawalDetails.js";
import "./withdrawal-history.css";

const statusIcon = {
  confirmed: "check",
  cancelled: "close",
  protected: "layers",
  uncertain: "restore",
} as const;

export function WithdrawalHistory({
  supplierId,
  onConsult,
}: {
  readonly supplierId: string;
  readonly onConsult: (id: string) => void;
}) {
  const [reference, setReference] = useState("");
  const view = useViewFormat("reinventarse.withdrawal-history.view");
  const { term, searching } = useSearchTerm(reference);
  const history = useQuery({
    queryKey: ["withdrawals", "history", supplierId, term],
    queryFn: ({ signal }) =>
      requestJson<WithdrawalList>(
        `${accountsPath}/${supplierId}/withdrawals${term ? `?${new URLSearchParams({ q: term })}` : ""}`,
        { signal },
      ),
  });
  const items = searching || history.isError ? undefined : history.data?.items;
  const columns: readonly DataGridColumn<WithdrawalList["items"][number]>[] = [
    {
      id: "status",
      label: "Retiro",
      render: (entry) => (
        <>
          <span className="withdrawal-history-status">
            <AdministrativeIconView name={statusIcon[entry.status]} />
            {withdrawalStatus[entry.status]}
          </span>
          {entry.holderCorrected && (
            <p className="account-muted">
              Titular rectificada
              {entry.supplierId !== supplierId && ` · ${entry.supplierName}`}
            </p>
          )}
        </>
      ),
    },
    {
      id: "method",
      label: "Medio",
      render: (entry) => methodLabel(entry.method),
    },
    {
      id: "reference",
      label: "Referencia",
      showCompactLabel: true,
      render: (entry) => (
        <button
          className="movement-reference"
          type="button"
          aria-label={`Consultar retiro ${entry.id.slice(0, 8)}`}
          onClick={() => onConsult(entry.id)}
        >
          Retiro {entry.id.slice(0, 8)}
        </button>
      ),
    },
    {
      id: "date",
      label: "Fecha",
      showCompactLabel: true,
      render: (entry) => (
        <time dateTime={entry.preparedAt}>{localDate(entry.preparedAt)}</time>
      ),
    },
    {
      id: "amount",
      label: "Importe",
      align: "end",
      render: (entry) => <strong>{ars(entry.amount)}</strong>,
    },
  ];
  return (
    <details className="surface-card account-card account-disclosure account-withdrawal-history disclosure-motion">
      <summary>
        <span>Retiros recientes</span>
        <span className="state-pill account-history-limit">Últimos 10</span>
      </summary>
      <div className="economic-panel account-disclosure-body">
        <div className="withdrawal-history-toolbar">
          <FormField
            id="withdrawal-reference"
            type="search"
            label="Buscar por referencia de retiro o corrección"
            placeholder="Escribí una referencia"
            maxLength={36}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
          <ViewFormatSelector {...view} />
        </div>
        {searching ? (
          <p role="status">Buscando retiros…</p>
        ) : (
          <QueryFeedback query={history} />
        )}
        {items && (
          <div data-view-results>
            {items.length ? (
              view.format === "grid" ? (
                <DataGrid
                  label="Grilla de retiros recientes"
                  className="withdrawal-history-grid"
                  columns={columns}
                  rows={items}
                  rowKey={(entry) => entry.id}
                  compactHeading={{ start: "Retiro", end: "Importe" }}
                />
              ) : (
                <ul className="account-withdrawal-grid">
                  {items.map((entry) => (
                    <li className="account-withdrawal-card" key={entry.id}>
                      <div className="account-withdrawal-card-heading">
                        <span
                          className="account-withdrawal-icon"
                          data-status={entry.status}
                        >
                          <AdministrativeIconView
                            name={statusIcon[entry.status]}
                          />
                        </span>
                        <div>
                          <strong>
                            {withdrawalStatus[entry.status]} ·{" "}
                            {ars(entry.amount)}
                          </strong>
                          {entry.holderCorrected && (
                            <p className="account-holder-tag">
                              <span className="state-pill economic-state--withdrawal">
                                Titular rectificada
                              </span>
                            </p>
                          )}
                        </div>
                      </div>
                      {entry.supplierId !== supplierId && (
                        <p>Titular actual · {entry.supplierName}</p>
                      )}
                      <p className="account-muted">
                        {entry.id.slice(0, 8)} ·{" "}
                        <time dateTime={entry.preparedAt}>
                          {localDate(entry.preparedAt)}
                        </time>
                        {" · "}
                        {methodLabel(entry.method)}
                      </p>
                      <button
                        type="button"
                        className="button button--quiet"
                        aria-label={`Consultar retiro ${entry.id.slice(0, 8)}`}
                        onClick={() => onConsult(entry.id)}
                      >
                        Consultar retiro
                      </button>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <p>No hay retiros para esta consulta.</p>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
