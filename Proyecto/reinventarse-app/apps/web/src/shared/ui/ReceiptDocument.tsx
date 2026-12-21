import { createPortal } from "react-dom";
import "./receipt-document.css";

type Fields = readonly (readonly [label: string, value: string])[];

export type ReceiptContent = {
  readonly title: string;
  readonly status: string;
  readonly fields: Fields;
  readonly amounts: Fields;
  readonly note?: string;
  readonly items?: {
    readonly title: string;
    readonly columns: readonly string[];
    readonly rows: readonly {
      readonly id: string;
      readonly cells: readonly string[];
    }[];
  };
};

type ReceiptProps = {
  readonly content: ReceiptContent;
  readonly reference: string;
  readonly description?: string;
  readonly className?: string;
};

function ReceiptFields({
  fields,
  totals = false,
}: {
  readonly fields: Fields;
  readonly totals?: boolean;
}) {
  return (
    <dl className={totals ? "receipt-amounts" : "receipt-metadata"}>
      {fields.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ReceiptDocument({
  content,
  reference,
  description,
  className,
  printOnly = false,
}: ReceiptProps & {
  readonly printOnly?: boolean;
}) {
  const { items } = content;
  return (
    <article
      className={`receipt-document${printOnly ? " receipt-document--print" : ""}${className ? ` ${className}` : ""}`}
    >
      <header>
        <strong className="receipt-brand">Reinventarse</strong>
        <h1>{content.title}</h1>
        {description && <p>{description}</p>}
      </header>
      <ReceiptFields
        fields={[
          ["Referencia", reference],
          ["Estado", content.status],
          ...content.fields,
        ]}
      />
      {content.amounts.length > 0 && (
        <ReceiptFields fields={content.amounts} totals />
      )}
      {content.note && <p className="receipt-note">{content.note}</p>}
      {items && items.rows.length > 0 && (
        <section>
          <h2>{items.title}</h2>
          <table>
            <thead>
              <tr>
                {items.columns.map((column) => (
                  <th key={column} scope="col">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.rows.map(({ id, cells }) => (
                <tr key={id}>
                  {cells.map((value, index) => (
                    <td key={items.columns[index]}>{value}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </article>
  );
}

export function PrintableReceipt(props: ReceiptProps) {
  return createPortal(<ReceiptDocument {...props} printOnly />, document.body);
}
