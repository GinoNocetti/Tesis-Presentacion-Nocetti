import { useQuery } from "@tanstack/react-query";
import type { SupplierSummary as SupplierSummaryData } from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import {
  SummaryCards,
  type SummaryCardDefinition,
} from "../../shared/ui/SummaryCards.js";

export function SupplierSummary() {
  const summary = useQuery({
    queryKey: ["f03", "supplier-summary"],
    queryFn: ({ signal }) =>
      requestJson<SupplierSummaryData>("/api/v1/suppliers/summary", { signal }),
  });
  const data = summary.data;
  const cards: SummaryCardDefinition[] = [
    {
      title: "Total de proveedoras",
      icon: "people",
      tone: "brand",
      metrics: [{ label: "Registradas en el sistema", value: data?.total }],
    },
    {
      title: "Estado de las proveedoras",
      metrics: [
        {
          label: "Activas",
          value: data?.active,
          icon: "user-check",
          tone: "brand",
        },
        {
          label: "Archivadas",
          value: data?.archived,
          icon: "archive",
          tone: "neutral",
        },
      ],
    },
    {
      title: "Consentimiento de donación",
      icon: "heart-handshake",
      tone: "brand",
      metrics: [
        {
          label: "Aceptan",
          value: data?.acceptsDonation,
          icon: "circle-check",
          tone: "success",
        },
        {
          label: "No aceptan",
          value: data?.declinesDonation,
          icon: "circle-x",
          tone: "critical",
        },
        {
          label: "Sin informar",
          value: data?.unknownDonationConsent,
          icon: "circle-help",
          tone: "warning",
        },
      ],
    },
  ];

  return (
    <SummaryCards
      label="Resumen de proveedoras"
      cards={cards}
      loading={summary.isPending || (!data && summary.isFetching)}
      message={
        summary.isError ? (
          <p className="summary-cards__message" role="status">
            {data
              ? "No se pudo actualizar el resumen."
              : "No se pudo cargar el resumen."}
            <button
              className="button button--quiet button--small"
              type="button"
              disabled={summary.isFetching}
              onClick={() => void summary.refetch()}
            >
              Reintentar
            </button>
          </p>
        ) : data?.total === 0 ? (
          <p className="summary-cards__message" role="status">
            Todavía no hay proveedoras registradas.
          </p>
        ) : undefined
      }
    />
  );
}
