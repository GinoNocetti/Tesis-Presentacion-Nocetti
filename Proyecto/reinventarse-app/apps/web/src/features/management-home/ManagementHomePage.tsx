import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import type {
  AdminSessionActor,
  ManagementHome,
} from "@reinventarse/contracts";
import { Link } from "react-router";
import { requestJson } from "../../shared/api-client.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import {
  SummaryCards,
  type SummaryCardDefinition,
} from "../../shared/ui/SummaryCards.js";
import { MovementConsultation } from "../f05/MovementConsultation.js";
import { useMovementConsultation } from "../f05/movement-consultation.js";
import { ManagementPending, RecentSales } from "./HomeLists.js";
import { counted, SalesTrend } from "./SalesTrend.js";
import "./management-home.css";

const timeZone = "America/Argentina/Cordoba";
const todayFormatter = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "full",
  timeZone,
});
const hourFormatter = new Intl.DateTimeFormat("es-AR", {
  hour: "numeric",
  hourCycle: "h23",
  timeZone,
});

export function ManagementHomePage({
  actor,
  csrf,
}: {
  readonly actor: AdminSessionActor;
  readonly csrf: string;
}) {
  const home = useQuery({
    queryKey: ["management-home", actor.id],
    queryFn: ({ signal }) =>
      requestJson<ManagementHome>("/api/v1/management/home", { signal }),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 60_000,
  });
  const consultation = useMovementConsultation();
  const saleScroll = useRef<number | null>(null);

  function openSale(id: string) {
    saleScroll.current = window.scrollY;
    consultation.open({ kind: "venta", id });
  }

  function restoreSaleScroll() {
    const top = saleScroll.current;
    saleScroll.current = null;
    if (top !== null) {
      requestAnimationFrame(() => window.scrollTo({ top, behavior: "instant" }));
    }
  }
  const data = home.isError ? undefined : home.data;
  const date = data ? new Date(data.asOf) : new Date();
  const hour = Number(hourFormatter.format(date));
  const greeting =
    hour >= 6 && hour < 12
      ? "Buen día"
      : hour >= 12 && hour < 20
        ? "Buenas tardes"
        : "Buenas noches";
  const today = data?.salesByDay.at(-1);
  const cards: SummaryCardDefinition[] = [
    {
      title: "Ventas de hoy",
      icon: "receipt-text",
      tone: "brand",
      primary: { label: "Importe vigente", value: today?.amount },
      metrics: [],
      ...(today
        ? {
            note: counted(
              today.count,
              "venta registrada",
              "ventas registradas",
            ),
          }
        : {}),
    },
    {
      title: "Prendas disponibles",
      icon: "inventory",
      tone: "info",
      primary: {
        label: "Cantidad disponible",
        value: data?.inventory.available,
      },
      metrics: [],
      note: "En inventario",
    },
    {
      title: "Pedidos pendientes",
      icon: "clipboard-list",
      tone: "warning",
      primary: { label: "Cantidad pendiente", value: data?.pendingOrders },
      metrics: [],
      note: "Pendientes de concretar",
    },
    {
      title: "Saldos por retirar",
      icon: "wallet",
      tone: "violet",
      primary: {
        label: "Importe habilitado",
        value: data?.withdrawable?.amount,
      },
      metrics: [],
      ...(data
        ? {
            note: data.withdrawable
              ? counted(
                  data.withdrawable.suppliers,
                  "proveedora con saldo habilitado",
                  "proveedoras con saldo habilitado",
                )
              : "Hay créditos pendientes de verificar.",
          }
        : {}),
    },
  ];
  return (
    <section
      className="management-home"
      aria-labelledby="management-home-title"
    >
      <header className="management-home__welcome">
        <div>
          <h1 id="management-home-title">
            <span className="visually-hidden">Inicio de Gestión. </span>
            {greeting}
            {actor.displayName ? `, ${actor.displayName}` : ""}
          </h1>
          <time dateTime={data?.today ?? date.toISOString()}>
            {todayFormatter.format(date)}
          </time>
        </div>
        <Link className="button button--quiet" to="/gestion/ventas">
          <AdministrativeIconView name="cart" /> Nueva venta
        </Link>
      </header>
      {home.isError && (
        <div className="notice-card management-home__error" role="alert">
          No pudimos consultar los datos de Inicio.
          <button
            className="button button--quiet button--small"
            type="button"
            disabled={home.isFetching}
            onClick={() => void home.refetch()}
          >
            Reintentar
          </button>
        </div>
      )}
      <SummaryCards
        label="Indicadores generales"
        cards={cards}
        loading={home.isPending}
        neutralValues
      />
      <SalesTrend daily={data?.salesByDay} loading={home.isPending} />
      <div className="management-home__bottom">
        <RecentSales
          sales={data?.recentSales}
          loading={home.isPending}
          open={openSale}
        />
        <ManagementPending data={data} />
      </div>
      <MovementConsultation
        {...consultation}
        onClosed={restoreSaleScroll}
        csrf={csrf}
        canSeeSales
        canInventory
        canStatement
        canPayout
        canAdjust
        withinStatement={false}
        inlineWithdrawal={false}
      />
    </section>
  );
}
