import type { ManagementHome } from "@reinventarse/contracts";
import { Link } from "react-router";
import {
  AdministrativeIconView,
  type AdministrativeIcon,
} from "../../shared/ui/AdministrativeUi.js";
import {
  formatArgentineMoney,
  wholeNumber,
} from "../../shared/ui/format-display.js";
import { managementApi } from "../f10/management-client.js";
import { counted } from "./SalesTrend.js";

const recentDate = new Intl.DateTimeFormat("es-AR", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Argentina/Cordoba",
});

export function RecentSales({
  sales,
  loading,
  open,
}: {
  readonly sales?: ManagementHome["recentSales"] | undefined;
  readonly loading: boolean;
  readonly open: (id: string) => void;
}) {
  return (
    <section
      className="surface-card management-home__panel"
      aria-labelledby="home-recent-title"
    >
      <header className="management-home__section-header">
        <h2 id="home-recent-title">Ventas recientes</h2>
        <Link to="/gestion/ventas?vista=historial">
          Ver todas <AdministrativeIconView name="chevron-right" />
        </Link>
      </header>
      {loading ? (
        <p className="management-home__muted">Cargando ventas…</p>
      ) : sales?.length === 0 ? (
        <p className="management-home__muted">
          Todavía no hay ventas registradas.
        </p>
      ) : sales ? (
        <ul className="management-home__list">
          {sales.map(
            ({
              id,
              item,
              garmentCount,
              supplierCount,
              origin,
              registeredAt,
              total,
            }) => (
              <li key={id}>
                <button
                  type="button"
                  className="management-home__sale-row"
                  onClick={() => open(id)}
                >
                  <span className="management-home__thumbnail">
                    <AdministrativeIconView name="inventory" />
                    {item?.photoId && (
                      <img
                        alt=""
                        loading="lazy"
                        width="44"
                        height="44"
                        src={`${managementApi}/${item.itemId}/photos/${item.photoId}/thumbnail`}
                        onError={(event) => {
                          event.currentTarget.hidden = true;
                        }}
                      />
                    )}
                  </span>
                  <span className="management-home__sale-item">
                    <strong>
                      {item?.name ?? "Venta"}
                      {garmentCount > 1
                        ? ` + ${counted(garmentCount - 1, "prenda", "prendas")}`
                        : ""}
                    </strong>
                    {item && (
                      <small>
                        {item.size ? `Talle ${item.size} · ` : ""}
                        {supplierCount > 1
                          ? counted(supplierCount, "proveedora", "proveedoras")
                          : item.supplier}
                      </small>
                    )}
                    <time dateTime={registeredAt}>
                      {recentDate.format(new Date(registeredAt))}
                    </time>
                  </span>
                  <span className="management-home__sale-total">
                    <strong>{formatArgentineMoney(total)}</strong>
                    <small>
                      {origin === "order" ? "Desde pedido" : "Presencial"}
                    </small>
                  </span>
                </button>
              </li>
            ),
          )}
        </ul>
      ) : null}
    </section>
  );
}

export function ManagementPending({
  data,
}: {
  readonly data?: ManagementHome | undefined;
}) {
  const links: ReadonlyArray<{
    label: string;
    to: string;
    icon: AdministrativeIcon;
    tone: string;
    value: number | undefined;
  }> = [
    {
      label: "Pedidos pendientes",
      to: "/gestion/pedidos?estado=pending",
      icon: "clipboard-list",
      tone: "warning",
      value: data?.pendingOrders,
    },
    {
      label: "Prendas sin fotografías",
      to: "/gestion/catalogo?status=available&photos=missing",
      icon: "camera",
      tone: "warning",
      value: data?.inventory.withoutPhotos,
    },
    {
      label: "Prendas sin publicar",
      to: "/gestion/catalogo?status=unpublished",
      icon: "view",
      tone: "info",
      value: data?.inventory.unpublished,
    },
    {
      label: "Prendas sin tarifa",
      to: "/gestion/inventario?tarifa=sin",
      icon: "tag",
      tone: "critical",
      value: data?.inventory.withoutTariff,
    },
    {
      label: "Prendas aptas para donar",
      to: "/gestion/inventario?donacion=apta",
      icon: "heart-handshake",
      tone: "violet",
      value: data?.inventory.eligibleForDonation,
    },
  ];
  return (
    <section
      className="surface-card management-home__panel management-home__pending"
      aria-labelledby="home-pending-title"
    >
      <header className="management-home__section-header">
        <h2 id="home-pending-title">Pendientes de gestión</h2>
      </header>
      <ul className="management-home__list">
        {links.map(({ label, to, icon, tone, value }) => (
          <li key={label}>
            <Link className="management-home__pending-row" to={to}>
              <span className="management-home__pending-icon" data-tone={tone}>
                <AdministrativeIconView name={icon} />
              </span>
              <span>{label}</span>
              <strong>
                {value === undefined ? (
                  <span aria-label="Dato no disponible">—</span>
                ) : (
                  wholeNumber.format(value)
                )}
              </strong>
              <AdministrativeIconView name="chevron-right" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
