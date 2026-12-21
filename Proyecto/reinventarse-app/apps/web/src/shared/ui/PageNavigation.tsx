import { AdministrativeIconView } from "./AdministrativeUi.js";

export function PageNavigation({
  page,
  totalPages,
  onPrevious,
  onNext,
  label = "Paginación de resultados",
}: {
  readonly page: number;
  readonly totalPages?: number;
  readonly onPrevious?: (() => void) | undefined;
  readonly onNext?: (() => void) | undefined;
  readonly label?: string;
}) {
  return (
    <nav className="page-navigation" aria-label={label}>
      <button
        type="button"
        className="button button--quiet button--small"
        aria-label="Página anterior"
        disabled={!onPrevious}
        onClick={onPrevious}
      >
        <AdministrativeIconView name="chevron-left" />
      </button>
      <span aria-current="page" aria-live="polite">
        {totalPages === undefined
          ? `Página ${page}`
          : `${page} / ${totalPages}`}
      </span>
      <button
        type="button"
        className="button button--quiet button--small"
        aria-label="Página siguiente"
        disabled={!onNext}
        onClick={onNext}
      >
        <AdministrativeIconView name="chevron-right" />
      </button>
    </nav>
  );
}
