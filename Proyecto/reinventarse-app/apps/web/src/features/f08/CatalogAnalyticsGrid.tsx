import { useId, useState } from "react";
import type { CatalogAnalytics } from "@reinventarse/contracts";
import { DataGrid, type DataGridColumn } from "../../shared/ui/DataGrid.js";
import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { PageNavigation } from "../../shared/ui/PageNavigation.js";
import { catalogItemShare } from "./catalog-report-model.js";
import { integer, statuses } from "./report-model.js";
import { ReportTooltip } from "./ReportTooltip.js";

const pageSize = 10;
const title = "Detalle de prendas más consultadas";
type Item = CatalogAnalytics["items"][number];
const garmentName = (item: Item) =>
  item.label
    ? item.label.replace(/^#\d+(?:\s*·\s*|$)/, "") || "Prenda sin nombre"
    : "Prenda sin identificar";

export function CatalogAnalyticsGrid({ data }: { data: CatalogAnalytics }) {
  const orderId = useId();
  const [requestedPage, setPage] = useState(1);
  const [order, setOrder] = useState("views-desc");
  const totalPages = Math.max(1, Math.ceil(data.items.length / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const ordered =
    order === "views-desc"
      ? data.items
      : data.items.toSorted((left, right) => {
          if (order === "views-asc") return left.views - right.views;
          const byName = garmentName(left).localeCompare(
            garmentName(right),
            "es-AR",
            { numeric: true },
          );
          return order === "name-asc" ? byName : -byName;
        });
  const rows = ordered.slice(offset, offset + pageSize);
  const columns: DataGridColumn<Item>[] = [
    {
      id: "item",
      label: "Prenda",
      showCompactLabel: true,
      render: garmentName,
    },
    {
      id: "category",
      label: "Categoría actual",
      showCompactLabel: true,
      render: (item) =>
        item.category ??
        (item.inventoryStatus ? "Sin categoría" : "Sin vínculo"),
    },
    {
      id: "views",
      label: "Vistas",
      align: "end",
      showCompactLabel: true,
      render: (item) => integer.format(item.views),
    },
    {
      id: "share",
      label: "% de vistas del período",
      align: "end",
      showCompactLabel: true,
      render: (item) =>
        data.views ? catalogItemShare.format(item.views / data.views) : "—",
    },
    {
      id: "status",
      label: "Estado actual",
      showCompactLabel: true,
      render: (item) =>
        item.inventoryStatus
          ? statuses[item.inventoryStatus]
          : "Sin vínculo con inventario",
    },
  ];
  return (
    <section className="reports-card reports-table-card">
      <div className="reports-card-heading">
        <h3>{title}</h3>
        <ReportTooltip label={"Sobre " + title}>
          El porcentaje se calcula sobre todas las vistas del período. La
          categoría y el estado provienen del inventario actual.
        </ReportTooltip>
      </div>
      {totalPages > 1 && (
        <div className="reports-table-controls">
          <label htmlFor={orderId}>Ordenar por</label>
          <FilterDropdown
            id={orderId}
            value={order}
            onChange={(event) => {
              setOrder(event.currentTarget.value);
              setPage(1);
            }}
          >
            <option value="views-desc">Más vistas</option>
            <option value="views-asc">Menos vistas</option>
            <option value="name-asc">Prenda A a Z</option>
            <option value="name-desc">Prenda Z a A</option>
          </FilterDropdown>
        </div>
      )}
      {rows.length ? (
        <DataGrid
          label={title}
          columns={columns}
          rows={rows}
          rowKey={(item) => item.id}
          compactHeading={{ start: "Prenda", end: "Vistas del período" }}
          className="reports-catalog-grid"
          wide
        />
      ) : (
        <p className="reports-state" role="status">
          No hay prendas identificadas para este período.
        </p>
      )}
      {totalPages > 1 && (
        <div className="reports-table-controls reports-table-pagination">
          <span>
            {offset + 1}–{offset + rows.length} de{" "}
            {integer.format(data.items.length)} prendas
          </span>
          <PageNavigation
            page={page}
            totalPages={totalPages}
            onPrevious={page > 1 ? () => setPage(page - 1) : undefined}
            onNext={page < totalPages ? () => setPage(page + 1) : undefined}
          />
        </div>
      )}
    </section>
  );
}
