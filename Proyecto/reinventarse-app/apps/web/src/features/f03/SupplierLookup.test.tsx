// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Supplier } from "@reinventarse/contracts";
import { SupplierLookup } from "./SupplierLookup.js";

afterEach(cleanup);

const supplierOne: Supplier = {
  id: "c7f21a9e-410d-4ec0-a199-7c6463f4543e",
  name: "Flor sintética",
  email: null,
  phone: null,
  donationConsent: "unknown",
  archivedAt: null,
  createdAt: "2026-11-12T12:00:00.000Z",
  updatedAt: "2026-11-12T12:00:00.000Z",
  version: 1,
};

const supplierTwo: Supplier = {
  ...supplierOne,
  id: "d7f21a9e-410d-4ec0-a199-7c6463f4543e",
};

function renderLookup({
  query = "",
  data = {
    data: [supplierOne, supplierTwo],
    page: 1,
    pageSize: 20,
    total: 2,
  },
}: {
  readonly query?: string;
  readonly data?: {
    readonly data: Supplier[];
    readonly page: number;
    readonly pageSize: number;
    readonly total: number;
  };
} = {}) {
  const onQueryChange = vi.fn();
  const onSelect = vi.fn();
  const onPageChange = vi.fn();
  const onRetry = vi.fn();
  render(
    <SupplierLookup
      id="supplier-lookup"
      label="Proveedora"
      hint="Buscá por nombre o identificador único."
      placeholder="Buscar proveedora"
      query={query}
      selectedSupplier={null}
      data={data}
      isLoading={false}
      isError={false}
      allowAll
      getOptionLabel={(supplier) => supplier.name + " · ID " + supplier.id}
      onQueryChange={onQueryChange}
      onSelect={onSelect}
      onPageChange={onPageChange}
      onRetry={onRetry}
    />,
  );
  return { onQueryChange, onSelect, onPageChange, onRetry };
}

describe("F03 supplier lookup", () => {
  it("keeps homonyms distinct by ID and supports keyboard selection", () => {
    const { onSelect, onQueryChange } = renderLookup();
    const input = screen.getByLabelText("Proveedora");
    fireEvent.focus(input);

    const options = screen.getAllByRole("option", {
      name: /Flor sintética/,
    });
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveTextContent(`ID ${supplierOne.id}`);
    expect(options[1]).toHaveTextContent(`ID ${supplierTwo.id}`);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onSelect).toHaveBeenCalledWith(supplierOne);
    expect(onQueryChange).toHaveBeenCalledWith("");
  });

  it("keeps server pagination and reports empty search results", () => {
    const { onPageChange } = renderLookup({
      query: "sin coincidencia",
      data: { data: [], page: 1, pageSize: 20, total: 0 },
    });
    const input = screen.getByLabelText("Proveedora");
    fireEvent.focus(input);

    expect(
      screen.getByText("No hay proveedoras que coincidan."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Página siguiente" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Filtro actual: Todas las proveedoras."),
    ).toBeInTheDocument();
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it("requests the next server page without selecting a partial match", () => {
    const { onPageChange, onQueryChange } = renderLookup({
      data: { data: [supplierOne], page: 1, pageSize: 20, total: 21 },
    });
    const input = screen.getByLabelText("Proveedora");
    fireEvent.change(input, { target: { value: "Flor" } });
    fireEvent.focus(input);
    fireEvent.click(screen.getByRole("button", { name: "Página siguiente" }));

    expect(onQueryChange).toHaveBeenCalledWith("Flor");
    expect(onPageChange).toHaveBeenCalledWith(2);
  });
});
