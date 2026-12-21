import { useQuery } from "@tanstack/react-query";
import type { SaleHistorySummary as SaleHistorySummaryData } from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { QuerySummaryCards } from "../../shared/ui/QuerySummaryCards.js";
import { salesPath } from "./shared.js";

export function SaleHistorySummary({
  filters,
  active,
}: {
  readonly filters: string;
  readonly active: boolean;
}) {
  const query = useQuery({
    queryKey: ["sales", "summary", filters],
    enabled: active,
    queryFn: ({ signal }) =>
      requestJson<SaleHistorySummaryData>(`${salesPath}/summary?${filters}`, {
        signal,
      }),
  });
  const data = query.data;
  return (
    <QuerySummaryCards
      label="Indicadores del historial de ventas"
      query={query}
      emptyMessage={
        data?.sales === 0 ? "La consulta no registra ventas." : undefined
      }
      cards={[
        {
          title: "Resumen de ventas",
          icon: "shopping-bag",
          tone: "brand",
          width: "wide",
          metrics: [
            { label: "Ventas registradas", value: data?.sales },
            { label: "Prendas vendidas", value: data?.garments },
            { label: "Importe vigente total", value: data?.amount },
          ],
        },
        {
          title: "Medios de cobro",
          width: "wide",
          note: "Ventas vigentes por modalidad",
          metrics: [
            {
              label: "Efectivo",
              value: data?.cash,
              icon: "banknote",
              tone: "success",
            },
            {
              label: "Transferencia",
              value: data?.transfer,
              icon: "landmark",
              tone: "info",
            },
            {
              label: "Saldo",
              value: data?.balance,
              icon: "wallet",
              tone: "warning",
            },
            {
              label: "Mixto",
              value: data?.mixed,
              icon: "arrow-left-right",
              tone: "violet",
            },
          ],
        },
      ]}
    />
  );
}
