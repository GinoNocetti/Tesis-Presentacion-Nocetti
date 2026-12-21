// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConfirmDialog,
  FeedbackProvider,
  useFeedback,
  type ConfirmationRequest,
} from "./Feedback.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function NoticeTrigger() {
  const { notify } = useFeedback();
  return (
    <button
      type="button"
      onClick={() => {
        notify({
          kind: "error",
          title: "No guardado",
          message: "Revisá el dato.",
        });
        notify({
          kind: "error",
          title: "No guardado",
          message: "Revisá el dato.",
        });
      }}
    >
      Mostrar error
    </button>
  );
}

describe("shared accessible feedback", () => {
  it("keeps the two newest opted-in notices and leaves other notices visible", () => {
    vi.useFakeTimers();
    function Trigger() {
      const { notify } = useFeedback();
      return (
        <button
          type="button"
          onClick={() => {
            notify({
              kind: "warning",
              title: "Revisar",
              message: "Requiere acción",
              persistent: true,
            });
            for (const title of ["Una", "Dos", "Tres", "Cuatro"]) {
              notify({
                kind: "success",
                title,
                message: "",
                recentOnly: true,
                dismissible: false,
              });
            }
          }}
        >
          Mostrar avisos
        </button>
      );
    }
    render(
      <FeedbackProvider>
        <Trigger />
      </FeedbackProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Mostrar avisos" }));
    expect(
      screen.getAllByRole("status").map((notice) => notice.textContent),
    ).toEqual(["Cuatro", "Tres"]);
    expect(screen.queryByText("Una")).not.toBeInTheDocument();
    expect(screen.getByText("Dos").closest("section")).toHaveClass(
      "notice--exiting",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Requiere acción");
    act(() => vi.advanceTimersByTime(180));
    expect(screen.queryByText("Dos")).not.toBeInTheDocument();
  });

  it("deduplicates errors and animates manual dismissal", () => {
    vi.useFakeTimers();
    render(
      <FeedbackProvider>
        <NoticeTrigger />
      </FeedbackProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Mostrar error" }));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByText("Revisá el dato.")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Cerrar notificación: No guardado" }),
    );
    expect(screen.getByRole("alert")).toHaveClass("notice--exiting");
    act(() => vi.advanceTimersByTime(180));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("removes successful notifications after a short announcement window", () => {
    vi.useFakeTimers();
    function Trigger() {
      const { notify } = useFeedback();
      return (
        <button
          type="button"
          onClick={() =>
            notify({ kind: "success", title: "Guardado", message: "Listo." })
          }
        >
          Guardar
        </button>
      );
    }
    render(
      <FeedbackProvider>
        <Trigger />
      </FeedbackProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(screen.getByRole("status")).toHaveTextContent("Listo.");
    act(() => vi.advanceTimersByTime(3_500));
    expect(screen.getByRole("status")).toHaveClass("notice--exiting");
    act(() => vi.advanceTimersByTime(180));
    expect(screen.queryByText("Listo.")).not.toBeInTheDocument();
  });

  it("auto-dismisses an extended error notice after a finite recovery window", () => {
    vi.useFakeTimers();
    function Trigger() {
      const { notify } = useFeedback();
      return (
        <button
          type="button"
          onClick={() =>
            notify({
              kind: "error",
              title: "No se pudo guardar",
              message: "El formulario conserva los datos.",
              persistent: true,
            })
          }
        >
          Guardar
        </button>
      );
    }
    render(
      <FeedbackProvider>
        <Trigger />
      </FeedbackProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(8_000));
    expect(screen.getByRole("alert")).toHaveClass("notice--exiting");
    act(() => vi.advanceTimersByTime(180));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("supports automatic-only dismissal while keeping the control for persistent notices", () => {
    vi.useFakeTimers();
    function Trigger() {
      const { notify } = useFeedback();
      return (
        <button
          type="button"
          onClick={() => {
            notify({
              kind: "success",
              title: "Fotos guardadas",
              message: "",
              dismissible: false,
            });
            notify({
              kind: "error",
              title: "Revisá la operación",
              message: "Consultá el estado.",
              dismissible: false,
              persistent: true,
            });
          }}
        >
          Mostrar avisos
        </button>
      );
    }
    render(
      <FeedbackProvider>
        <Trigger />
      </FeedbackProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Mostrar avisos" }));
    expect(screen.getByRole("status")).toHaveTextContent("Fotos guardadas");
    expect(
      screen.queryByRole("button", {
        name: "Cerrar notificación: Fotos guardadas",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Cerrar notificación: Revisá la operación",
      }),
    ).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(3_680));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Consultá el estado.");
  });

  it("traps keyboard focus, starts at the safe action, and cancels on Escape", () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    const request: ConfirmationRequest = {
      title: "Eliminar ficha",
      message: "Se quitará la ficha aislada.",
      confirmLabel: "Eliminar",
      risk: "destructive",
      onConfirm,
    };
    render(<ConfirmDialog request={request} onCancel={onCancel} />);

    const cancel = screen.getByRole("button", { name: "Cancelar" });
    const confirm = screen.getByRole("button", { name: "Eliminar" });
    expect(screen.getByRole("alertdialog")).toHaveAttribute(
      "aria-modal",
      "true",
    );
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(confirm).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
