import type { CashPosition } from "@reinventarse/contracts";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "react-router";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { DataGrid, type DataGridColumn } from "../../shared/ui/DataGrid.js";
import {
  ViewFormatSelector,
  useViewFormat,
} from "../../shared/ui/ViewFormatSelector.js";
import { useAmountVisibility } from "../../shared/use-amount-visibility.js";
import { QueryFeedback, ars, WrappedArs } from "../f05/shared.js";
import "./cash-summary-grid.css";

type CashFigure = readonly [
  label: string,
  amount: string | null,
  emphasized?: boolean,
];

function CashFigureValue({
  value,
  masked,
  wrap = false,
}: {
  readonly value: string | null;
  readonly masked: boolean;
  readonly wrap?: boolean;
}) {
  if (value === null) return "Pendiente";
  if (masked)
    return (
      <>
        <span aria-hidden="true">$ ******</span>
        <span className="visually-hidden">Importe oculto</span>
      </>
    );
  return wrap ? <WrappedArs amount={value} /> : ars(value);
}

function CashFigures({
  items,
  masked,
  className,
}: {
  readonly items: readonly CashFigure[];
  readonly masked: boolean;
  readonly className: string;
}) {
  return (
    <dl className={`cash-figures ${className}`}>
      {items.map(([label, value]) => (
        <div className="surface-card cash-figure" key={label}>
          <dt>{label}</dt>
          <dd>
            <CashFigureValue value={value} masked={masked} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function CashSummaryContent({
  data,
  format,
  masked,
}: {
  readonly data: CashPosition;
  readonly format: "cards" | "grid";
  readonly masked: boolean;
}) {
  const availability: readonly CashFigure[] = [
    ["Dinero registrado", data.total, true],
    ["Efectivo", data.cash],
    ["Transferencias", data.transfer],
  ];
  const obligations: readonly CashFigure[] = [
    ["Obligaciones monetarias", data.obligations],
    ["Parte retirable", data.eligible],
    ["Parte en espera", data.waiting],
    ["Caja después de obligaciones", data.afterObligations, true],
  ];
  const opening: readonly CashFigure[] = [
    [
      "Fondo inicial en efectivo",
      data.openingPending ? null : (data.openingCash ?? null),
    ],
    [
      "Fondo inicial en transferencias",
      data.openingPending ? null : (data.openingTransfer ?? null),
    ],
    ["Entradas registradas", data.cashIn ?? null],
    ["Salidas registradas", data.cashOut ?? null],
  ];
  const columns: readonly DataGridColumn<CashFigure>[] = [
    {
      id: "concept",
      label: "Concepto",
      render: ([label, , emphasized]) =>
        emphasized ? (
          <strong className="cash-summary-grid__emphasis">{label}</strong>
        ) : (
          label
        ),
    },
    {
      id: "amount",
      label: "Importe",
      align: "end",
      render: ([, value]) => (
        <strong>
          <CashFigureValue value={value} masked={masked} wrap />
        </strong>
      ),
    },
  ];
  const gridProps = {
    columns,
    className: "cash-summary-grid",
    rowKey: ([label]: CashFigure) => label,
  };
  return (
    <div
      className="cash-summary-groups"
      id="cash-summary-amounts"
      data-view-results
    >
      {data.openingPending && (
        <p role="status">
          El fondo inicial está pendiente. Los importes de Caja incluyen solo
          los movimientos registrados.
        </p>
      )}
      {format === "cards" ? (
        <>
          <CashFigures
            masked={masked}
            className="cash-figures--money"
            items={availability}
          />
          <CashFigures
            masked={masked}
            className="cash-figures--four"
            items={obligations}
          />
        </>
      ) : (
        <DataGrid
          {...gridProps}
          label="Situación de Caja"
          rowGroups={[
            { heading: "Disponibilidad de dinero", rows: availability },
            { heading: "Obligaciones monetarias", rows: obligations },
          ]}
        />
      )}
      <section
        className="cash-opening"
        aria-labelledby="cash-opening-heading"
        data-view-results
      >
        <div className="cash-section-header">
          <h2 id="cash-opening-heading">Fondo inicial</h2>
          <Link className="button button--quiet" to="/gestion/fondo-inicial">
            <AdministrativeIconView name="layers" /> Ver fondo inicial{" "}
            <AdministrativeIconView name="chevron-right" />
          </Link>
        </div>
        {data.operationsAvailable &&
          (format === "cards" ? (
            <CashFigures
              masked={masked}
              className="cash-figures--four"
              items={opening}
            />
          ) : (
            <DataGrid {...gridProps} label="Fondo inicial" rows={opening} />
          ))}
      </section>
    </div>
  );
}

export function CashSummary({
  actorId,
  position,
}: {
  readonly actorId: string;
  readonly position: UseQueryResult<CashPosition>;
}) {
  const { masked, toggleValues } = useAmountVisibility(
    `reinventarse:cash:visibility:${actorId}`,
  );
  const { format, selectFormat } = useViewFormat(
    "reinventarse.cash-position.view",
  );
  const data = position.isError ? undefined : position.data;
  return (
    <section className="cash-summary" aria-labelledby="cash-position-heading">
      <div className="cash-section-header cash-section-header--visibility">
        <h2 id="cash-position-heading" className="visually-hidden">
          Posición de Caja
        </h2>
        {data && (
          <>
            <div className="cash-summary-format">
              <span aria-hidden="true">Vista</span>
              <ViewFormatSelector format={format} selectFormat={selectFormat} />
            </div>
            <button
              type="button"
              className="button button--quiet"
              aria-controls="cash-summary-amounts"
              onClick={toggleValues}
            >
              <AdministrativeIconView name={masked ? "view-off" : "view"} />
              {masked ? "Mostrar valores" : "Ocultar valores"}
            </button>
          </>
        )}
      </div>
      <QueryFeedback query={position} />
      {data && (
        <CashSummaryContent data={data} format={format} masked={masked} />
      )}
    </section>
  );
}
