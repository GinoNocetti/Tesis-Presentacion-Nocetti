// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EditDialog,
  IconActionButton,
  InfoTooltip,
  SelectionActionBar,
} from "./AdministrativeUi.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("shared administrative controls", () => {
  it("announces selection count and explains disabled icon actions", () => {
    render(
      <SelectionActionBar
        selectedCount={0}
        noun="proveedora"
        helper="Elegí una ficha para habilitar las acciones."
        actions={[
          <IconActionButton
            key="delete"
            icon="delete"
            label="Eliminar definitivamente"
            disabled
            disabledReason="Se debe revisar la elegibilidad."
            onClick={() => undefined}
          />,
        ]}
      />,
    );

    expect(screen.getByLabelText("Acciones de proveedora")).toHaveTextContent(
      "0 proveedoras seleccionadas",
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Elegí una ficha para habilitar las acciones.",
    );
    const deleteButton = screen.getByRole("button", {
      name: "Eliminar definitivamente",
    });
    expect(deleteButton).toBeDisabled();
    expect(deleteButton).not.toHaveAttribute("title");
    const tooltip = screen.getByRole("tooltip");
    expect(deleteButton).toHaveAttribute("aria-describedby", tooltip.id);
    expect(tooltip).toHaveTextContent("Se debe revisar la elegibilidad.");
  });

  it("can omit the selection count until a record is selected", () => {
    const toolbar = (selectedCount: number) => (
      <SelectionActionBar
        selectedCount={selectedCount}
        noun="proveedora"
        hideEmptyCount
        actions={[]}
      />
    );
    const { rerender } = render(toolbar(0));
    expect(screen.queryByText("0 proveedoras seleccionadas")).not.toBeInTheDocument();

    rerender(toolbar(1));
    expect(screen.getByText("1 proveedora seleccionada")).toBeVisible();

    rerender(toolbar(0));
    expect(screen.queryByText("1 proveedora seleccionada")).not.toBeInTheDocument();
  });

  it("hides an action tooltip when focus returns from a confirmation", () => {
    render(
      <>
        <IconActionButton
          icon="archive"
          label="Archivar"
          hideTooltipAfterClick="until-next-hover"
          onClick={() => undefined}
        />
        <section role="alertdialog" aria-modal="true">
          <button type="button">Cancelar</button>
        </section>
      </>,
    );

    const action = screen.getByRole("button", { name: "Archivar" });
    const wrapper = action.parentElement;
    fireEvent.click(action);
    expect(wrapper).toHaveAttribute("data-tooltip-dismissed");

    act(() => {
      screen.getByRole("button", { name: "Cancelar" }).focus();
      action.focus();
    });
    expect(action).toHaveFocus();
    expect(wrapper).toHaveAttribute("data-tooltip-dismissed");

    fireEvent.pointerOver(action);
    expect(wrapper).not.toHaveAttribute("data-tooltip-dismissed");

    fireEvent.pointerOut(action, { relatedTarget: document.body });
    expect(action).toHaveFocus();
    expect(wrapper).toHaveAttribute("data-tooltip-dismissed");
  });

  it("opens and closes an informational tooltip on touch or keyboard activation", () => {
    render(
      <InfoTooltip label="Ayuda sobre la selección">
        La selección solo incluye la página visible.
      </InfoTooltip>,
    );
    const trigger = screen.getByRole("button", {
      name: "Ayuda sobre la selección",
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "La selección solo incluye la página visible.",
    );
  });

  it("closes a disabled action tooltip on release or touch cancellation", () => {
    render(
      <IconActionButton
        icon="arrow-up"
        label="Mover antes"
        disabled
        hideTooltipAfterClick="until-next-hover"
        onClick={() => undefined}
      />,
    );
    const action = screen.getByRole("button", { name: "Mover antes" });
    const wrapper = action.parentElement;
    fireEvent.touchStart(action);
    expect(wrapper).toHaveClass("icon-action-wrap--hint-open");
    fireEvent.touchEnd(action);
    expect(wrapper).not.toHaveClass("icon-action-wrap--hint-open");
    expect(wrapper).toHaveAttribute("data-tooltip-dismissed");
    fireEvent.touchStart(action);
    fireEvent.touchCancel(action);
    expect(wrapper).not.toHaveClass("icon-action-wrap--hint-open");
    expect(wrapper).toHaveAttribute("data-tooltip-dismissed");
  });

  it("keeps focus in a controlled field while the parent rerenders the draft", async () => {
    function Harness() {
      const [draft, setDraft] = useState("");
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button">Abrir edición</button>
          <EditDialog
            open={open}
            title="Editar prenda"
            dirty={draft.length > 0}
            onRequestClose={() => setOpen(false)}
          >
            <label>
              Categoría
              <select aria-label="Categoría">
                <option value="">Sin categoría</option>
              </select>
            </label>
            <label>
              Nombre de la prenda
              <input
                aria-label="Nombre de la prenda"
                value={draft}
                onChange={(event) => setDraft(event.currentTarget.value)}
              />
            </label>
          </EditDialog>
        </>
      );
    }

    render(<Harness />);
    const category = screen.getByRole("combobox", { name: "Categoría" });
    const name = screen.getByRole("textbox", {
      name: "Nombre de la prenda",
    });
    await waitFor(() => expect(category).toHaveFocus());

    name.focus();
    fireEvent.change(name, { target: { value: "Camisa" } });

    expect(name).toHaveFocus();
    expect(name).toHaveValue("Camisa");
  });

  it("traps focus and asks before discarding dirty edits", async () => {
    const onRequestClose = vi.fn();
    render(
      <>
        <button type="button">Abrir edición</button>
        <EditDialog
          open
          title="Editar ficha"
          dirty
          onRequestClose={onRequestClose}
        >
          <input aria-label="Nombre de prueba" autoFocus />
          <button type="button">Guardar cambios</button>
        </EditDialog>
      </>,
    );

    const input = screen.getByRole("textbox", { name: "Nombre de prueba" });
    const close = screen.getByRole("button", {
      name: "Cerrar ventana de edición",
    });
    expect(input).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      await screen.findByRole("alertdialog", { name: "Descartar cambios" }),
    ).toBeInTheDocument();
    const confirmation = screen.getByRole("alertdialog", {
      name: "Descartar cambios",
    });
    const confirmationBackdrop = confirmation.parentElement!;
    fireEvent.pointerDown(confirmationBackdrop, { button: 0 });
    fireEvent.click(confirmationBackdrop);
    expect(onRequestClose).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );

    const editBackdrop = screen.getByRole("dialog").parentElement!;
    close.focus();
    fireEvent.pointerDown(input, { button: 0 });
    fireEvent.click(editBackdrop);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    fireEvent.pointerDown(editBackdrop, { button: 0 });
    fireEvent.click(editBackdrop);
    await screen.findByRole("alertdialog", { name: "Descartar cambios" });
    fireEvent.click(screen.getByRole("button", { name: "Descartar cambios" }));
    expect(onRequestClose).toHaveBeenCalledOnce();
  });

  it("keeps the edit dialog mounted through its exit transition and restores focus", async () => {
    vi.useFakeTimers();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          <EditDialog
            open={open}
            title="Editar ficha"
            onRequestClose={() => setOpen(false)}
          >
            <button type="button">Guardar</button>
          </EditDialog>
        </>
      );
    }

    const { container } = render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    act(() => vi.advanceTimersByTime(20));
    const closeButton = screen.getByRole("button", {
      name: "Cerrar ventana de edición",
    });
    fireEvent.click(closeButton);
    expect(container.querySelector('[role="dialog"]')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(240));
    expect(container.querySelector('[role="dialog"]')).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();
  });
});
