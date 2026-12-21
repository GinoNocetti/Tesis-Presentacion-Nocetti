import { useQuery } from "@tanstack/react-query";
import type { InventorySummary as InventorySummaryData } from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { QuerySummaryCards } from "../../shared/ui/QuerySummaryCards.js";

export function InventorySummary() {
  const query = useQuery({
    queryKey: ["f03", "inventory-summary"],
    queryFn: ({ signal }) =>
      requestJson<InventorySummaryData>("/api/v1/inventory/summary", {
        signal,
      }),
  });
  const data = query.data;
  return (
    <QuerySummaryCards
      label="Resumen de inventario"
      query={query}
      emptyMessage={
        data?.total === 0 ? "Todavía no hay prendas registradas." : undefined
      }
      cards={[
        {
          title: "Inventario general",
          width: "compact",
          icon: "layers",
          tone: "brand",
          metrics: [{ label: "Prendas registradas", value: data?.total }],
        },
        {
          title: "Estado de las prendas",
          width: "wide",
          metrics: [
            {
              label: "Disponibles",
              value: data?.available,
              icon: "package-check",
              tone: "success",
            },
            {
              label: "Vendidas",
              value: data?.sold,
              icon: "shopping-bag",
              tone: "info",
            },
            {
              label: "Devueltas",
              value: data?.returned,
              icon: "undo",
              tone: "neutral",
            },
            {
              label: "Donadas",
              value: data?.donated,
              icon: "heart-handshake",
              tone: "violet",
            },
          ],
        },
        {
          title: "Pendientes de gestión",
          icon: "clipboard-list",
          tone: "warning",
          metrics: [
            {
              label: "Sin tarifa",
              value: data?.withoutTariff,
              icon: "tag",
              tone: "critical",
            },
            {
              label: "Aptas para donar",
              value: data?.eligibleForDonation,
              icon: "heart-handshake",
              tone: "warning",
            },
          ],
        },
      ]}
    />
  );
}
