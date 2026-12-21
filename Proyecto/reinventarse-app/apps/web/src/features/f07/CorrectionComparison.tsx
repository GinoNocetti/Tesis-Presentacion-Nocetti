import type { CorrectionPreview } from "@reinventarse/contracts";
import { ars } from "../f05/shared.js";

export function CorrectionComparison({
  rows,
}: {
  readonly rows: CorrectionPreview["rows"];
}) {
  return (
    <table
      className="correction-comparison"
      aria-label="Comparación antes y después"
    >
      <thead>
        <tr>
          <th scope="col">Concepto</th>
          <th scope="col">Antes</th>
          <th scope="col">Después</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ label, before, after, monetary }) => (
          <tr
            key={label}
            className={
              before === after ? "correction-comparison__unchanged" : undefined
            }
          >
            <th scope="row">{label}</th>
            <td>{monetary ? ars(before) : before}</td>
            <td>{monetary ? ars(after) : after}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
