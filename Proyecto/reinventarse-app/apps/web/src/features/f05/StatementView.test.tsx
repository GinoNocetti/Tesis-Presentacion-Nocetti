// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { StatementView } from "./StatementView.js";

it("applies a suggested supplier and amount to the statement as filters change", async () => {
  const supplier = {
    id: "c7f21a9e-410d-4ec0-a199-7c6463f4543e",
    name: "Proveedora de prueba",
    archived: false,
  };
  const fetch = vi.fn(async (input: string) => {
    const { pathname } = new URL(input, "http://localhost");
    return Response.json(
      pathname.endsWith("/statement")
        ? { origins: [], reconciled: true, next: null }
        : { items: [supplier], next: null },
    );
  });
  vi.stubGlobal("fetch", fetch);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const sent = (criteria: Record<string, string | null>) =>
    fetch.mock.calls.some(([input]) => {
      const url = new URL(input, "http://localhost");
      return (
        url.pathname.endsWith("/statement") &&
        Object.entries(criteria).every(
          ([name, value]) => url.searchParams.get(name) === value,
        )
      );
    });

  try {
    render(
      <QueryClientProvider client={client}>
        <StatementView
          account={null}
          accountSupplier={undefined}
          canSeeSales={false}
          canInventory={false}
          canPayout={false}
          openReference={vi.fn()}
        />
      </QueryClientProvider>,
    );
    const filters = screen.getByRole("button", { name: "Filtros de créditos" });
    expect(filters).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(filters);
    expect(
      screen.queryByRole("button", { name: "Buscar créditos" }),
    ).not.toBeInTheDocument();
    const picker = screen.getByRole("combobox", {
      name: "Buscar proveedora por nombre",
    });
    fireEvent.focus(picker);
    fireEvent.click(await screen.findByRole("option", { name: supplier.name }));
    expect(picker).toHaveValue(supplier.name);
    await waitFor(() => expect(sent({ supplierId: supplier.id })).toBe(true));

    const amount = screen.getByLabelText("Importe acreditado");
    fireEvent.change(amount, { target: { value: "ab350,50" } });
    expect(amount).toHaveValue("350,50");
    await waitFor(() =>
      expect(sent({ supplierId: supplier.id, amount: "350.50" })).toBe(true),
    );
    const from = screen.getByLabelText("Desde");
    fireEvent.change(from, { target: { value: "2026-12-01" } });
    await waitFor(() =>
      expect(sent({ from: "2026-12-01", amount: "350.50" })).toBe(true),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Limpiar importe acreditado" }),
    );
    expect(amount).toHaveValue("");
    expect(amount).toHaveFocus();
    await waitFor(() =>
      expect(
        sent({ supplierId: supplier.id, from: "2026-12-01", amount: null }),
      ).toBe(true),
    );
    expect(screen.queryByRole("button", { name: "Limpiar fecha desde" })).not.toBeInTheDocument();
    fireEvent.change(from, { target: { value: "" } });
    expect(from).toHaveValue("");
    await waitFor(() => expect(sent({ from: null, supplierId: supplier.id })).toBe(true));
  } finally {
    cleanup();
    client.clear();
    vi.unstubAllGlobals();
  }
});
