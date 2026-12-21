// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import type { OrdersPage } from "@reinventarse/contracts";
import { OrderList } from "./OrderList.js";

it("keeps the order search and filters when changing presentation, and clears an incomplete range", async () => {
  const order = {
    id: "407884bf-7c8c-4d05-b93f-b132c28298e0",
    code: "P-A1B2C3D4E5F6",
    name: "Visitante de prueba",
    createdAt: "2026-12-19T15:15:00Z",
    expiresAt: "2027-01-02T15:15:00Z",
    status: "pending",
    quantity: 2,
    totalCents: 2500000,
    saleId: null,
    mail: "accepted",
  } satisfies OrdersPage["items"][number];
  const fetch = vi.fn(async (input: string) =>
    Response.json(
      input.endsWith("/summary")
        ? { total: 1, pending: 1, completed: 0, partiallyCompleted: 0, discarded: 0, expired: 0, nextExpiry: null }
        : { items: [order], total: 1, next: null },
    ),
  );
  const requests = () =>
    fetch.mock.calls
      .map(([url]) => new URL(url, "http://localhost"))
      .filter(({ pathname }) => pathname === "/api/v1/order-management");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  localStorage.removeItem("reinventarse.orders.view");
  vi.stubGlobal("fetch", fetch);
  try {
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[
          "/gestion/pedidos?estado=pending&codigo=P-A1&compararImporte=between&importe=20000&importeHasta=30000",
        ]}>
          <OrderList actorId="synthetic" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByRole("link", { name: new RegExp(order.code) });
    expect(requests().at(-1)?.searchParams.get("amountMaxCents")).toBe("3000000");
    const before = requests().length;
    fireEvent.click(screen.getByRole("button", { name: "Vista de grilla de datos" }));
    const grid = screen.getByRole("table", { name: "Grilla de pedidos registrados" });
    expect(within(grid).getByRole("link", { name: order.code })).toHaveAttribute(
      "href", `/gestion/pedidos/${order.id}`,
    );
    expect(requests()).toHaveLength(before);
    fireEvent.click(screen.getByRole("button", { name: /^Filtros de detalle$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Limpiar importe original informado hasta" }));
    expect(screen.getByRole("textbox", { name: "Importe original informado desde" })).toHaveValue("20000");
    await waitFor(() => {
      const params = requests().at(-1)?.searchParams;
      expect(params?.has("amountCents")).toBe(false);
      expect(params?.get("status")).toBe("pending");
      expect(params?.get("code")).toBe("P-A1");
    });
    fireEvent.click(screen.getByRole("button", { name: "Limpiar filtros" }));
    await waitFor(() => expect(requests().at(-1)?.searchParams.has("status")).toBe(false));
    expect(screen.getByRole("searchbox", { name: "Código de pedido" })).toHaveValue("P-A1");
  } finally {
    cleanup();
    client.clear();
    localStorage.removeItem("reinventarse.orders.view");
    vi.unstubAllGlobals();
  }
});
