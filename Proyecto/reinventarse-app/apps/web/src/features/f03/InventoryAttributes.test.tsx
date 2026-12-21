// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  InventoryAttributes,
  availableInventorySize,
} from "./InventoryAttributes.js";
import { physicalColorSample } from "../../shared/ui/physical-colors.js";

afterEach(cleanup);

it("offers a single canonical color and keeps azul and celeste distinct", () => {
  render(
    <InventoryAttributes
      id="item"
      color="Azul"
      size=""
      classification={["Camisas"]}
      onColor={vi.fn()}
      onSize={vi.fn()}
    />,
  );
  const color = screen.getByRole("combobox", {
    name: "Color físico (opcional)",
  });
  expect(
    within(color).getAllByRole("option", { name: /^azul$/iu }),
  ).toHaveLength(1);
  expect(
    within(color).getByRole("option", { name: "Celeste" }),
  ).toBeInTheDocument();
  expect(physicalColorSample(" AZUL ")).toBe(physicalColorSample("Azul"));
  expect(physicalColorSample("Azul")).not.toBe(physicalColorSample("Celeste"));
  expect(physicalColorSample("Gama sin definición")).toBeUndefined();
});

it("keeps optional and historical fields and restricts new sizes to the classification", () => {
  const onSize = vi.fn();
  render(
    <InventoryAttributes
      id="edit"
      color="AZUL"
      size="ML"
      historicalColor="AZUL"
      historicalSize="ML"
      classification={["Calzado"]}
      onColor={vi.fn()}
      onSize={onSize}
    />,
  );
  const color = screen.getByRole("combobox", {
    name: "Color físico (opcional)",
  });
  const size = screen.getByRole("combobox", { name: "Talle (opcional)" });
  expect(color).toHaveValue("AZUL");
  expect(size).toHaveValue("ML");
  expect(within(size).queryByRole("option", { name: /^M$/u })).toBeNull();
  fireEvent.change(size, { target: { value: "38" } });
  expect(onSize).toHaveBeenCalledWith("38");
  expect(availableInventorySize("", ["Calzado"])).toBe(true);
  expect(availableInventorySize("12 meses", ["Ropa", "Infantil"])).toBe(true);
  expect(availableInventorySize("42", ["Pantalones"])).toBe(true);
  expect(availableInventorySize("Único", ["Accesorios"])).toBe(true);
  expect(availableInventorySize("ML", ["Camisas"])).toBe(false);
});
