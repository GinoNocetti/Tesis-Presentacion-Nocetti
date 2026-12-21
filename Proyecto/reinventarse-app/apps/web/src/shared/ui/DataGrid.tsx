import type { Key, ReactNode } from "react";
import "./data-grid.css";

export type DataGridColumn<Row> = {
  readonly id: string;
  readonly label: string;
  readonly align?: "end";
  readonly showCompactLabel?: boolean;
  readonly render: (row: Row) => ReactNode;
};

export type DataGridRowGroup<Row> = {
  readonly heading: string;
  readonly rows: readonly Row[];
};

export function DataGrid<Row>({
  label,
  columns,
  rows,
  rowKey,
  className,
  compactHeading,
  wide = false,
  rowGroups,
}: {
  readonly label: string;
  readonly columns: readonly DataGridColumn<Row>[];
  readonly rowKey: (row: Row) => Key;
  readonly className?: string;
  readonly compactHeading?: { readonly start: string; readonly end: string };
  readonly wide?: boolean;
} & (
  | { readonly rows: readonly Row[]; readonly rowGroups?: never }
  | {
      readonly rows?: never;
      readonly rowGroups: readonly DataGridRowGroup<Row>[];
    }
)) {
  const groups: readonly { heading?: string; rows: readonly Row[] }[] =
    rowGroups ?? [{ rows: rows ?? [] }];
  return (
    <div
      className={`data-grid${compactHeading ? " data-grid--compact" : ""}${wide ? " data-grid--wide" : ""}${className ? ` ${className}` : ""}`}
    >
      {compactHeading && (
        <div className="data-grid__compact-heading" aria-hidden="true">
          <span>{compactHeading.start}</span>
          <span>{compactHeading.end}</span>
        </div>
      )}
      <table role="table" className="data-grid__table" aria-label={label}>
        <thead role="rowgroup">
          <tr role="row">
            {columns.map(({ id, label, align }) => (
              <th
                key={id}
                data-column={id}
                data-align={align}
                role="columnheader"
                scope="col"
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        {groups.map(({ heading, rows }) => (
          <tbody key={heading ?? ""} role="rowgroup">
            {heading && (
              <tr role="row" className="data-grid__group-heading">
                <th scope="rowgroup" colSpan={columns.length} role="rowheader">
                  {heading}
                </th>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={rowKey(row)} role="row">
                {columns.map(
                  ({ id, label, align, showCompactLabel, render }, index) => {
                    const Cell = index === 0 ? "th" : "td";
                    return (
                      <Cell
                        key={id}
                        scope={index === 0 ? "row" : undefined}
                        role={index === 0 ? "rowheader" : "cell"}
                        data-column={id}
                        data-align={align}
                      >
                        {showCompactLabel && (
                          <span
                            className="data-grid__cell-label"
                            aria-hidden="true"
                          >
                            {label}
                          </span>
                        )}
                        <div className="data-grid__cell-value">
                          {render(row)}
                        </div>
                      </Cell>
                    );
                  },
                )}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
