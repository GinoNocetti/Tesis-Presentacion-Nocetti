import { useState } from "react";
import { Link } from "react-router";
import { useInfiniteQuery } from "@tanstack/react-query";
import type {
  Correction,
  CorrectionHistory as History,
} from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { localDate, QueryFeedback } from "../f05/shared.js";
import { CorrectionComparison } from "./CorrectionComparison.js";

const labels: Record<string, string> = {
  void: "Anulación documental",
  price: "Precio rectificado",
  exchange: "Cambio de prenda",
  opening: "Arrastre rectificado",
  withdrawal: "Retiro rectificado",
  cash: "Movimiento rectificado",
  blocked: "Corrección bloqueada",
};

export function CorrectionHistory({
  kind,
  id,
  onOpenSale,
  hideEmpty = false,
  summary = "Historial de correcciones",
}: {
  readonly kind: Correction["kind"];
  readonly id: string;
  readonly onOpenSale?: (id: string) => void;
  readonly hideEmpty?: boolean;
  readonly summary?: string;
}) {
  const [opened, setOpened] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const query = useInfiniteQuery({
    queryKey: ["corrections", kind, id],
    enabled: opened || hideEmpty,
    retry: false,
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage: History) => lastPage.next,
    queryFn: ({ signal, pageParam }) =>
      requestJson<History>(
        `/api/v1/corrections/history?${new URLSearchParams({ kind, id, ...(pageParam ? { after: pageParam } : {}) })}`,
        { signal },
      ),
  });
  const entries = query.data?.pages.flatMap((page) => page.items);
  if (hideEmpty && !query.isError && !entries?.length) return null;
  return (
    <details
      className="economic-calculator-disclosure disclosure-motion"
      onToggle={(event) => setOpened(event.currentTarget.open)}
    >
      <summary>{summary}</summary>
      <div className="economic-panel">
        <QueryFeedback query={query} />
        {entries?.length === 0 && (
          <p>Todavía no hay revisiones registradas para esta operación.</p>
        )}
        {!!entries?.length && (
          <ul className="economic-list">
            {(expanded ? entries : entries.slice(0, 3)).map((entry) => (
              <li key={entry.id}>
                <strong className={`state-pill economic-state--${entry.kind}`}>
                  {labels[entry.kind] ?? "Revisión"}
                </strong>
                <span>
                  {localDate(entry.recordedAt)} · {entry.actor} ·{" "}
                  {entry.id.slice(0, 8)}
                </span>
                <span>{entry.reason}</span>
                {!!entry.rows.length && (
                  <CorrectionComparison
                    rows={entry.kind === "blocked"
                      ? entry.rows.map((row) =>
                          row.label === "Revisión" && row.after === "Pendiente de revisión"
                            ? { ...row, label: "Bloqueo", after: "Corrección bloqueada" }
                            : row,
                        )
                      : entry.rows}
                  />
                )}
                {entry.replacementSaleId &&
                  (onOpenSale ? (
                    <button
                      type="button"
                      className="movement-reference"
                      onClick={() => onOpenSale(entry.replacementSaleId!)}
                    >
                      Venta {entry.replacementSaleId.slice(0, 8)} · reemplazo
                    </button>
                  ) : (
                    <Link
                      to={`/gestion/ventas?venta=${entry.replacementSaleId}`}
                    >
                      Venta {entry.replacementSaleId.slice(0, 8)} · reemplazo
                    </Link>
                  ))}
              </li>
            ))}
          </ul>
        )}
        {!!entries && entries.length > 3 && (
          <button
            type="button"
            className="button button--quiet"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Ver revisiones recientes" : "Ver historial completo"}
          </button>
        )}
        {expanded && query.hasNextPage && (
          <button
            type="button"
            className="button button--quiet"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage
              ? "Cargando…"
              : "Cargar revisiones anteriores"}
          </button>
        )}
      </div>
    </details>
  );
}
