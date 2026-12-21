// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImageViewer } from "./ImageViewer.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const photo = {
  src: "data:image/jpeg;base64,c3ludGhldGlj",
  alt: "Fotografía sintética",
};

describe("ImageViewer", () => {
  it("shows an enlarged image and closes by button, Escape, or backdrop", () => {
    const onClose = vi.fn();
    render(<ImageViewer photo={photo} onClose={onClose} />);

    expect(
      screen.getByRole("dialog", { name: "Fotografía sintética" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Fotografía sintética" }),
    ).toHaveAttribute("src", "data:image/jpeg;base64,c3ludGhldGlj");
    const closeButton = screen.getByRole("button", { name: "Cerrar imagen" });
    expect(closeButton).toHaveClass("f03-photo-viewer__close");
    fireEvent.keyDown(document, { key: "Tab" });
    const zoom = screen.getByRole("button", { name: "Ampliar foto" });
    expect(zoom).toHaveFocus();
    fireEvent.click(zoom);
    expect(
      screen.getByRole("button", { name: "Reducir foto" }),
    ).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(closeButton);
    expect(onClose).toHaveBeenCalledTimes(2);

    const backdrop = screen.getByRole("dialog");
    const image = screen.getByRole("img", { name: "Fotografía sintética" });
    fireEvent.pointerDown(image, { button: 0 });
    fireEvent.click(image);
    fireEvent.pointerDown(image, { button: 0 });
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.pointerDown(backdrop, { button: 0 });
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("navigates the photo sequence by button or arrow key", () => {
    const onNavigate = vi.fn();
    const { rerender } = render(
      <ImageViewer
        photo={photo}
        onClose={vi.fn()}
        position={1}
        total={3}
        onNavigate={onNavigate}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Foto anterior" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Foto siguiente" }));
    expect(onNavigate).toHaveBeenCalledWith(1);
    rerender(
      <ImageViewer
        photo={photo}
        onClose={vi.fn()}
        position={2}
        total={3}
        onNavigate={onNavigate}
      />,
    );
    fireEvent.keyDown(document, { key: "ArrowLeft" });
    expect(onNavigate).toHaveBeenLastCalledWith(-1);
  });

  it("retains the image through the exit and restores focus", () => {
    vi.useFakeTimers();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Abrir foto
          </button>
          <ImageViewer
            photo={open ? photo : null}
            onClose={() => setOpen(false)}
          />
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Abrir foto" });
    opener.focus();
    fireEvent.click(opener);
    const viewer = screen.getByRole("dialog");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(viewer).toHaveAttribute("data-dialog-phase", "closing");
    act(() => vi.advanceTimersByTime(150));
    expect(viewer).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(75));
    expect(viewer).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
