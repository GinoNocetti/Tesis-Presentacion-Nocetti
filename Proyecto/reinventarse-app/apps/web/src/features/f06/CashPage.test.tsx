// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { FeedbackProvider } from "../../shared/ui/Feedback.js";
import { CashPage } from "./CashPage.js";

it("keeps the last filtered movements and independent position when dates are invalid", async () => {
  const journal = {
    openingPending: false,
    operationsAvailable: true,
    cash: "9950.00",
    transfer: "3900.00",
    total: "13850.00",
    obligations: "8000.00",
    eligible: "8000.00",
    waiting: "0.00",
    afterObligations: "5850.00",
    openingCash: "12000.00",
    openingTransfer: "3000.00",
    cashIn: "400.00",
    cashOut: "1550.00",
    next: null,
  };
  const fetch = vi.fn(async (url: string) => {
    if (url.includes("/cash/summary")) {
      const expense = url.includes("from=") ? "250.00" : "0.00";
      return Response.json({
        movements: expense === "0.00" ? 0 : 1,
        income: { total: "0.00", transfer: "0.00", cash: "0.00" },
        expense: { total: expense, transfer: "0.00", cash: expense },
        difference: expense === "0.00" ? "0.00" : "-" + expense,
      });
    }
    return new Response(
      JSON.stringify({
        ...journal,
        items: url.includes("from=")
          ? [
              {
                id: "expense",
                kind: "expense",
                method: "cash",
                amount: "-250.00",
                at: "2026-11-20T14:00:00Z",
                concept: "Gasto de prueba",
              },
            ]
          : [],
      }),
    );
  });
  vi.stubGlobal("fetch", fetch);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  try {
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <FeedbackProvider>
            <CashPage
              actorId="reader"
              csrf="synthetic"
              kinds={[]}
              canRead
              canSeeSales={false}
              canPayout={false}
            />
          </FeedbackProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const summary = await screen.findByRole("region", {
      name: "Posición de Caja",
    });
    const money = /13[.]850,00/;
    expect(await within(summary).findByText(money)).toBeVisible();
    fireEvent.click(
      within(summary).getByRole("button", { name: "Ocultar valores" }),
    );
    expect(within(summary).queryByText(money)).not.toBeInTheDocument();
    expect(within(summary).getAllByText("$ ******")).toHaveLength(11);
    expect(within(summary).getAllByText("Importe oculto")).toHaveLength(11);
    const requestsBeforeViewChange = fetch.mock.calls.length;
    fireEvent.click(
      within(summary).getByRole("button", { name: "Vista de grilla de datos" }),
    );
    expect(
      within(summary).getByRole("table", { name: "Situación de Caja" }),
    ).toBeVisible();
    expect(
      within(summary).getByRole("table", { name: "Fondo inicial" }),
    ).toBeVisible();
    expect(within(summary).getAllByText("Importe oculto")).toHaveLength(11);
    expect(within(summary).queryByText(money)).not.toBeInTheDocument();
    expect(localStorage.getItem("reinventarse.cash-position.view")).toBe(
      "grid",
    );
    expect(localStorage.getItem("reinventarse:cash:visibility:reader")).toBe(
      "hidden",
    );
    expect(fetch).toHaveBeenCalledTimes(requestsBeforeViewChange);
    expect(
      within(summary).getByRole("link", { name: "Ver fondo inicial" }),
    ).toHaveAttribute("href", "/gestion/fondo-inicial");
    fireEvent.click(
      within(summary).getByRole("button", { name: "Mostrar valores" }),
    );
    expect(
      within(summary).getByRole("row", { name: /Dinero registrado/ }),
    ).toHaveTextContent(money);
    fireEvent.click(
      within(summary).getByRole("button", { name: "Vista de tarjetas" }),
    );
    expect(within(summary).getByText(money)).toBeVisible();
    const movements = screen.getByRole("button", { name: "Movimientos" });
    fireEvent.click(movements);
    const filters = screen.getByRole("button", {
      name: "Filtros de movimientos",
    });
    expect(filters).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(filters);
    expect(
      screen.queryByRole("button", { name: "Buscar movimientos" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Registrar movimiento" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Registrar un movimiento" }),
    ).toBeNull();
    fireEvent.change(screen.getByLabelText("Desde"), {
      target: { value: "2026-11-20" },
    });
    expect(await screen.findByText("Gasto de prueba")).toBeVisible();
    const movementSummary = screen.getByRole("region", {
      name: "Resumen de movimientos de Caja",
    });
    expect(await within(movementSummary).findByText("−$250")).toBeVisible();
    await screen.findByRole("heading", { name: "Movimientos de dinero" });
    const requests = fetch.mock.calls.length;
    const listRequests = () =>
      fetch.mock.calls.filter(([url]) => !url.includes("/cash/summary")).length;
    const originalListRequests = listRequests();
    fireEvent.click(
      screen.getByRole("button", { name: "Vista de grilla de datos" }),
    );
    const grid = screen.getByRole("table", {
      name: "Grilla de movimientos de Caja",
    });
    expect(within(grid).getByText("Gasto de prueba")).toBeVisible();
    expect(
      within(grid).getByText("−$ 250,00").closest("[data-cash-tone]"),
    ).toHaveAttribute("data-cash-tone", "out");
    expect(listRequests()).toBe(originalListRequests);
    expect(localStorage.getItem("reinventarse.cash-movements.view")).toBe(
      "grid",
    );
    fireEvent.click(screen.getByRole("button", { name: "Vista de tarjetas" }));
    expect(
      screen.queryByRole("table", { name: "Grilla de movimientos de Caja" }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Hasta"), {
      target: { value: "2026-11-19" },
    });
    const error = "La fecha Desde debe ser anterior o igual a Hasta.";
    expect(screen.queryByText(error)).toBeNull();
    fireEvent.blur(screen.getByLabelText("Hasta"));
    expect(screen.getByRole("alert")).toHaveTextContent(error);
    expect(screen.getAllByText(error)).toHaveLength(1);
    expect(screen.getByLabelText("Desde")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByLabelText("Hasta")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByText("Gasto de prueba")).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(requests);
    fireEvent.click(screen.getByRole("button", { name: "Caja" }));
    expect(movementSummary).not.toBeVisible();
    expect(within(summary).getByText(money)).toBeVisible();
    expect(within(summary).getByText("Obligaciones monetarias")).toBeVisible();
    fireEvent.click(movements);
    expect(screen.getByText("Gasto de prueba")).toBeVisible();
    expect(listRequests()).toBe(originalListRequests);
    fireEvent.change(screen.getByLabelText("Hasta"), {
      target: { value: "2026-11-20" },
    });
    expect(screen.getByLabelText("Desde")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("Hasta")).not.toHaveAttribute("aria-invalid");
    expect(await screen.findByText("Gasto de prueba")).toBeVisible();
    const minimumAmount = screen.getByLabelText("Importe mínimo");
    fireEvent.change(minimumAmount, { target: { value: "ab250,50" } });
    expect(minimumAmount).toHaveValue("250,50");
    await waitFor(() => {
      expect(
        fetch.mock.calls.some(([url]) => url.includes("minimumAmount=250.50")),
      ).toBe(true);
    });
    fireEvent.click(screen.getByRole("button", { name: "Limpiar importe mínimo" }));
    expect(minimumAmount).toHaveValue("");
    expect(minimumAmount).toHaveFocus();
    expect(screen.getByLabelText("Hasta")).toHaveValue("2026-11-20");
  } finally {
    cleanup();
    localStorage.removeItem("reinventarse.cash-position.view");
    localStorage.removeItem("reinventarse:cash:visibility:reader");
    localStorage.removeItem("reinventarse.cash-movements.view");
    client.clear();
    vi.unstubAllGlobals();
  }
});
