import { useQuery } from "@tanstack/react-query";
import { QuerySummaryCards } from "../../shared/ui/QuerySummaryCards.js";
import { fetchOrderSummary } from "./orders-client.js";

export function OrderSummary({ actorId }: { readonly actorId: string }) {
  const query = useQuery({
    queryKey: ["orders", actorId, "summary"],
    queryFn: ({ signal }) => fetchOrderSummary(signal),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) => {
      if (state.status !== "success") return false;
      const expiry = state.data?.nextExpiry;
      return expiry
        ? Math.max(1_000, Math.min(60_000, Date.parse(expiry) - Date.now()))
        : 60_000;
    },
  });
  const data = query.data;
  return (
    <QuerySummaryCards
      label="Resumen de pedidos"
      query={query}
      emptyMessage={
        data?.total === 0 ? "Todavía no hay pedidos registrados." : undefined
      }
      cards={[
        {
          title: "Total de pedidos",
          width: "compact",
          icon: "clipboard-list",
          tone: "brand",
          metrics: [{ label: "Pedidos registrados", value: data?.total }],
        },
        {
          title: "Estado de los pedidos",
          width: "wide",
          metrics: [
            {
              label: "Pendientes",
              value: data?.pending,
              icon: "clock",
              tone: "warning",
            },
            {
              label: "Concretados",
              value: data?.completed,
              icon: "circle-check",
              tone: "success",
            },
            {
              label: "Concretados parcialmente",
              value: data?.partiallyCompleted,
              icon: "circle-check-big",
              tone: "info",
            },
            {
              label: "Descartados",
              value: data?.discarded,
              icon: "circle-x",
              tone: "critical",
            },
            {
              label: "Vencidos",
              value: data?.expired,
              icon: "calendar-x",
              tone: "neutral",
            },
          ],
        },
      ]}
    />
  );
}
