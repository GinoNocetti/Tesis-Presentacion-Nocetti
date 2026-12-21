import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBackdropDismiss, useDialogPresence } from "./dialog-motion.js";
import { AdministrativeIconView } from "./AdministrativeUi.js";

export function ImageViewer({
  photo,
  onClose,
  position = 1,
  total = 1,
  onNavigate,
}: {
  readonly photo: {
    readonly src: string;
    readonly alt: string;
    readonly file?: File;
  } | null;
  readonly onClose: () => void;
  readonly position?: number;
  readonly total?: number;
  readonly onNavigate?: (step: -1 | 1) => void;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const snapshot = useMemo(
    () => (photo ? { ...photo, position, total, onNavigate } : null),
    [photo, position, total, onNavigate],
  );
  const [zoom, setZoom] = useState<1 | 2>(1);
  const scroll = useRef<HTMLDivElement>(null);
  const { rendered, closing, phase } = useDialogPresence(snapshot, () => {
    setZoom(1);
    previous.current?.focus({ preventScroll: true });
    previous.current = null;
  });
  const visible = rendered !== null;
  const file = rendered?.file;
  const [preview, setPreview] = useState<{ file: File; src: string } | null>(
    null,
  );

  useEffect(() => {
    if (!file) return;
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result === "string")
        setPreview({ file, src: reader.result });
    });
    reader.readAsDataURL(file);
    return () => reader.abort();
  }, [file]);

  useLayoutEffect(() => {
    if (!visible) return;
    const focused = document.activeElement;
    previous.current = focused instanceof HTMLElement ? focused : null;
    closeButton.current?.focus();
  }, [visible]);

  useLayoutEffect(() => {
    const viewport = scroll.current;
    if (!viewport || !visible) return;
    viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
    viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
  }, [zoom, visible, position]);

  function navigate(step: -1 | 1) {
    setZoom(1);
    onNavigate?.(step);
  }

  useEffect(() => {
    if (!photo) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        const buttons = Array.from(
          controls.current?.querySelectorAll<HTMLButtonElement>(
            'button:not(:disabled), [tabindex="0"]',
          ) ?? [],
        );
        if (buttons.length === 0) return;
        const index = buttons.findIndex(
          (button) => button === document.activeElement,
        );
        const next =
          index === -1 && event.shiftKey
            ? buttons.length - 1
            : (index + (event.shiftKey ? -1 : 1) + buttons.length) %
              buttons.length;
        buttons[next]?.focus();
      }
      if (
        onNavigate &&
        event.target !== scroll.current &&
        (event.key === "ArrowLeft" || event.key === "ArrowRight")
      ) {
        event.preventDefault();
        if (event.key === "ArrowLeft" && position > 1) {
          setZoom(1);
          onNavigate(-1);
        }
        if (event.key === "ArrowRight" && position < total) {
          setZoom(1);
          onNavigate(1);
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [photo, onClose, onNavigate, position, total]);

  const backdropDismiss = useBackdropDismiss<HTMLDivElement>(
    onClose,
    !closing && Boolean(photo),
  );
  if (!rendered) return null;
  return createPortal(
    <div
      className="f03-photo-viewer dialog-motion-backdrop"
      data-dialog-phase={phase}
      role="dialog"
      aria-modal="true"
      aria-label={rendered.alt}
      {...backdropDismiss}
    >
      <div
        className="f03-photo-viewer__frame dialog-motion"
        data-dialog-phase={phase}
        inert={closing}
      >
        <div ref={controls} className="f03-photo-viewer__content">
          <div
            ref={scroll}
            className="f03-photo-viewer__viewport"
            data-zoomed={zoom > 1}
            tabIndex={zoom > 1 ? 0 : undefined}
            aria-label={
              zoom > 1 ? "Foto ampliada, área desplazable" : undefined
            }
          >
            <img
              src={
                file && preview?.file === file
                  ? preview.src
                  : rendered.src || undefined
              }
              alt={rendered.alt}
            />
          </div>
          <div className="f03-photo-viewer__actions">
            <button
              className="button button--quiet"
              type="button"
              aria-label={zoom === 1 ? "Ampliar foto" : "Reducir foto"}
              aria-pressed={zoom === 2}
              onClick={() => setZoom(zoom === 1 ? 2 : 1)}
            >
              {zoom === 1 ? "Ampliar" : "Reducir"}
            </button>
            {rendered.total > 1 && rendered.onNavigate ? (
              <>
                <span className="f03-photo-viewer__position" aria-live="polite">
                  {rendered.position} de {rendered.total}
                </span>
                <button
                  className="button button--quiet"
                  type="button"
                  onClick={() => navigate(-1)}
                  disabled={rendered.position <= 1}
                  aria-label="Foto anterior"
                >
                  <AdministrativeIconView name="chevron-left" />
                </button>
                <button
                  className="button button--quiet"
                  type="button"
                  onClick={() => navigate(1)}
                  disabled={rendered.position >= rendered.total}
                  aria-label="Foto siguiente"
                >
                  <AdministrativeIconView name="chevron-right" />
                </button>
              </>
            ) : null}
            <button
              ref={closeButton}
              className="button f03-photo-viewer__close dialog-close"
              type="button"
              aria-label="Cerrar imagen"
              onClick={onClose}
            >
              <AdministrativeIconView name="close" />
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
