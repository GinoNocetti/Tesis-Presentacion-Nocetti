import { useQuery } from "@tanstack/react-query";
import type { AccountMovementSummary } from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { QuerySummaryCards } from "../../shared/ui/QuerySummaryCards.js";

export function AccountMovementsSummary({
  path,
  criteria,
}: {
  readonly path: string;
  readonly criteria: string;
}) {
  const query = useQuery({
    queryKey: ["supplier-accounts", "movement-summary", path, criteria],
    staleTime: 0,
    queryFn: ({ signal }) =>
      requestJson<AccountMovementSummary>(`${path}/summary?${criteria}`, {
        signal,
      }),
  });
  const data = query.data;
  return (
    <QuerySummaryCards
      neutralValues
      label="Resumen de movimientos de saldos"
      query={query}
      emptyMessage={
        data?.movements === 0
          ? "La consulta no registra movimientos."
          : undefined
      }
      cards={[
        {
          title: "Acreditaciones",
          icon: "wallet",
          tone: "success",
          primary: { label: "Total acreditado", value: data?.credited },
          metrics: [
            {
              label: "Créditos por ventas",
              value: data?.saleCredits,
              icon: "tag",
              tone: "success",
            },
            {
              label: "Saldos anteriores incorporados",
              value: data?.openingCredits,
              icon: "history",
              tone: "info",
            },
          ],
        },
        {
          title: "Compras con saldo",
          icon: "shopping-bag",
          tone: "warning",
          primary: {
            label: "Cubierto con saldo y beneficio",
            value: data?.covered,
          },
          metrics: [
            {
              label: "Saldo utilizado",
              value: data?.debited,
              icon: "wallet",
              tone: "success",
            },
            {
              label: "Beneficio aplicado",
              value: data?.benefit,
              icon: "gift",
              tone: "warning",
            },
          ],
        },
        {
          title: "Resumen de movimientos",
          icon: "receipt-text",
          tone: "brand",
          primary: { label: "Operaciones registradas", value: data?.movements },
          metrics: [
            {
              label: "Dinero retirado por proveedoras",
              value: data?.withdrawals,
              icon: "banknote",
              tone: "info",
            },
          ],
        },
      ]}
    />
  );
}
