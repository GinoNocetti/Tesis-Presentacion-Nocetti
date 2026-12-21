import { useQuery } from "@tanstack/react-query";
import type { CashMovementSummary as CashMovementSummaryData } from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { QuerySummaryCards } from "../../shared/ui/QuerySummaryCards.js";
import { cashPath } from "./cash-presentation.js";

export function CashMovementSummary({
  filters,
  active,
}: {
  readonly filters: string;
  readonly active: boolean;
}) {
  const query = useQuery({
    queryKey: ["cash", "movement-summary", filters],
    enabled: active,
    queryFn: ({ signal }) =>
      requestJson<CashMovementSummaryData>(`${cashPath}/summary?${filters}`, {
        signal,
      }),
  });
  const data = query.data;
  const difference = data?.difference;
  const differenceTone =
    difference === undefined || difference === "0.00"
      ? "neutral"
      : difference.startsWith("-")
        ? "critical"
        : "info";
  return (
    <QuerySummaryCards
      label="Resumen de movimientos de Caja"
      query={query}
      cards={[
        {
          title: "Ingresos",
          icon: "arrow-down-left",
          tone: "success",
          primary: { label: "Total de ingresos", value: data?.income.total },
          metrics: [
            {
              label: "Efectivo",
              value: data?.income.cash,
              icon: "banknote",
              iconTone: "success",
            },
            {
              label: "Transferencias",
              value: data?.income.transfer,
              icon: "landmark",
              iconTone: "info",
            },
          ],
        },
        {
          title: "Egresos",
          icon: "arrow-up-right",
          tone: "critical",
          primary: { label: "Total de egresos", value: data?.expense.total },
          metrics: [
            {
              label: "Efectivo",
              value: data?.expense.cash,
              icon: "banknote",
              iconTone: "success",
            },
            {
              label: "Transferencias",
              value: data?.expense.transfer,
              icon: "landmark",
              iconTone: "info",
            },
          ],
        },
        {
          title: "Resumen de movimientos",
          tone: differenceTone,
          primary: {
            label: "Diferencia entre ingresos y egresos",
            value: difference,
          },
          metrics: [
            {
              label: "Diferencia",
              description: "Ingresos menos egresos",
              icon: "arrow-left-right",
            },
            {
              label: "Movimientos registrados",
              value: data?.movements,
              icon: "receipt-text",
              tone: "brand",
            },
          ],
        },
      ]}
    />
  );
}
