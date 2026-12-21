import { useQuery } from "@tanstack/react-query";
import type { CampaignSummary as CampaignCounts } from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { QuerySummaryCards } from "../../shared/ui/QuerySummaryCards.js";

export function CampaignSummary() {
  const query = useQuery({
    queryKey: ["f03", "campaign-summary"],
    staleTime: 0,
    refetchOnWindowFocus: true,
    queryFn: ({ signal }) =>
      requestJson<CampaignCounts>("/api/v1/pricing/campaigns/summary", {
        signal,
      }),
  });
  const data = query.data;
  return (
    <QuerySummaryCards
      label="Resumen de promociones"
      query={query}
      emptyMessage={
        data?.total === 0 ? "Todavía no hay campañas registradas." : undefined
      }
      cards={[
        {
          title: "Total de campañas",
          width: "compact",
          icon: "campaigns",
          tone: "brand",
          metrics: [{ label: "Campañas registradas", value: data?.total }],
        },
        {
          title: "Estado de las promociones",
          width: "wide",
          metrics: [
            {
              label: "Activas",
              value: data?.active,
              icon: "circle-check",
              tone: "success",
            },
            {
              label: "Futuras",
              value: data?.future,
              icon: "calendar-clock",
              tone: "info",
            },
            {
              label: "Pasadas",
              value: data?.past,
              icon: "calendar-x",
              tone: "neutral",
            },
            {
              label: "Inactivas",
              value: data?.inactive,
              icon: "circle-pause",
              tone: "warning",
            },
          ],
        },
      ]}
    />
  );
}
