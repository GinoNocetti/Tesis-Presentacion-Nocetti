// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { ListPanel, ListPanelButton } from "./ListPanel.js";

afterEach(cleanup);

it("keeps the form draft, hides controls from interaction and restores trigger focus", () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <ListPanelButton
          id="filters"
          open={open}
          onToggle={() => setOpen(!open)}
        >
          Filtros
        </ListPanelButton>
        <ListPanel id="filters" open={open} onClose={() => setOpen(false)}>
          <label>
            Referencia interna
            <input />
          </label>
        </ListPanel>
      </>
    );
  }
  render(<Harness />);
  const button = screen.getByRole("button", { name: "Filtros" });
  const input = screen.getByLabelText("Referencia interna");
  const panel = document.getElementById("filters");
  expect(panel).toHaveAttribute("inert");
  fireEvent.click(button);
  expect(panel).not.toHaveAttribute("inert");
  fireEvent.change(input, { target: { value: "Borrador sintético" } });
  input.focus();
  fireEvent.keyDown(input, { key: "Escape" });
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(button);
  expect(input).toHaveValue("Borrador sintético");
});
