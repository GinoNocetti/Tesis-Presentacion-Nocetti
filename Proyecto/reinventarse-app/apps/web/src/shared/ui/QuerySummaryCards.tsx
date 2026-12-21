import type { UseQueryResult } from "@tanstack/react-query";
import { SummaryCards, type SummaryCardDefinition } from "./SummaryCards.js";

export function QuerySummaryCards({
  query,
  cards,
  label,
  emptyMessage,
  neutralValues = false,
}: {
  readonly query: UseQueryResult;
  readonly cards: readonly SummaryCardDefinition[];
  readonly label: string;
  readonly emptyMessage?: string | undefined;
  readonly neutralValues?: boolean;
}) {
  return (
    <SummaryCards
      proportional
      neutralValues={neutralValues}
      label={label}
      cards={cards}
      loading={!query.data && (query.isPending || query.isFetching)}
      message={
        query.isError ? (
          <div className="summary-cards__message">
            <span role="status">
              {query.data
                ? "No se pudo actualizar el resumen."
                : "No se pudo cargar el resumen."}
            </span>
            <button
              className="button button--quiet button--small"
              type="button"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Reintentar resumen
            </button>
          </div>
        ) : emptyMessage ? (
          <p className="summary-cards__message" role="status">
            {emptyMessage}
          </p>
        ) : undefined
      }
    />
  );
}
