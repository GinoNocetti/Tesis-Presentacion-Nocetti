import { useQuery } from "@tanstack/react-query";
import type { AccountStatementSummary } from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { QuerySummaryCards } from "../../shared/ui/QuerySummaryCards.js";
import { wholeNumber } from "../../shared/ui/format-display.js";
import { accountsPath } from "./shared.js";

export function StatementSummary({ criteria }: { readonly criteria: string }) {
  const query = useQuery({
    queryKey: ["supplier-accounts", "statement-summary", criteria],
    staleTime: 0,
    refetchOnWindowFocus: true,
    queryFn: ({ signal }) =>
      requestJson<AccountStatementSummary>(
        `${accountsPath}/statement/summary?${criteria}`,
        { signal },
      ),
  });
  const data = query.data;
  const noCredits =
    data && data.active + data.spent + data.reversed + data.incomplete === 0;
  return (
    <QuerySummaryCards
      neutralValues
      query={query}
      label="Resumen de rendición"
      emptyMessage={noCredits ? "La consulta no incluye créditos." : undefined}
      cards={[
        {
          title: "Situación de las proveedoras",
          icon: "people",
          tone: "brand",
          note: "Según las cuentas completas.",
          metrics: [
            {
              label: "Con saldo pendiente",
              value: data?.suppliersWithBalance,
              icon: "wallet",
              tone: "warning",
            },
            {
              label: "Sin saldo pendiente",
              value: data?.suppliersWithoutBalance,
              icon: "circle-check",
              tone: "success",
            },
          ],
        },
        {
          title: "Situación de los créditos",
          icon: "clipboard-check",
          tone: "info",
          ...(data?.incomplete
            ? {
                note: `Historial incompleto: ${wholeNumber.format(data.incomplete)}.`,
              }
            : {}),
          metrics: [
            {
              label: "Con saldo pendiente",
              value: data?.active,
              icon: "clock",
              tone: "warning",
            },
            {
              label: "Agotados",
              value: data?.spent,
              icon: "circle-check",
              tone: "success",
            },
            {
              label: "Anulados",
              value: data?.reversed,
              icon: "circle-x",
              tone: "critical",
            },
          ],
        },
        {
          title: "Saldo pendiente",
          width: "wide",
          icon: "wallet",
          tone: "warning",
          ...(data?.outstanding === null
            ? { note: "Hay saldos pendientes con historial incompleto." }
            : {}),
          metrics: [
            {
              label: "Total pendiente",
              value: data?.outstanding ?? undefined,
              icon: "wallet",
              tone: "brand",
            },
            {
              label: "Habilitado para retiro",
              value: data?.withdrawable ?? undefined,
              icon: "circle-check",
              tone: "success",
            },
            {
              label: "Aún no habilitado",
              value: data?.waiting ?? undefined,
              icon: "calendar-clock",
              tone: "warning",
            },
          ],
        },
      ]}
    />
  );
}
