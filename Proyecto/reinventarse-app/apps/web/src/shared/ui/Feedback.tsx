import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useBackdropDismiss, useDialogPresence } from "./dialog-motion.js";

export type NoticeKind = "success" | "error" | "warning" | "info";

export interface NoticeInput {
  readonly kind: NoticeKind;
  readonly title: string;
  readonly message: string;
  readonly persistent?: boolean;
  readonly dismissible?: boolean;
  readonly recentOnly?: boolean;
  readonly dedupeKey?: string;
}

interface Notice extends NoticeInput {
  readonly id: string;
  readonly exiting?: boolean;
  readonly displaced?: boolean;
}

interface FeedbackContextValue {
  readonly notify: (notice: NoticeInput) => void;
  readonly dismiss: (id: string) => void;
}

const FeedbackContext = createContext<FeedbackContextValue | null>(null);
let nextNoticeId = 0;

export function useFeedback(): FeedbackContextValue {
  const value = useContext(FeedbackContext);
  if (!value) throw new Error("useFeedback requiere FeedbackProvider.");
  return value;
}

export function FeedbackProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const timers = useRef(new Map<string, number>());
  const noticeIdsByKey = useRef(new Map<string, string>());
  const keysByNoticeId = useRef(new Map<string, string>());
  const recentIds = useRef<string[]>([]);
  const displacedId = useRef<string | undefined>(undefined);

  const remove = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    timers.current.delete(id);
    const key = keysByNoticeId.current.get(id);
    if (key) noticeIdsByKey.current.delete(key);
    keysByNoticeId.current.delete(id);
    recentIds.current = recentIds.current.filter((entry) => entry !== id);
    if (displacedId.current === id) displacedId.current = undefined;
    setNotices((current) => current.filter((notice) => notice.id !== id));
  }, []);

  const dismiss = useCallback(
    (id: string, displaced = false) => {
      const timer = timers.current.get(id);
      if (timer !== undefined) window.clearTimeout(timer);
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        remove(id);
        return;
      }
      setNotices((current) =>
        current.map((notice) =>
          notice.id === id ? { ...notice, exiting: true, displaced } : notice,
        ),
      );
      timers.current.set(
        id,
        window.setTimeout(() => remove(id), 180),
      );
    },
    [remove],
  );

  const notify = useCallback(
    (input: NoticeInput) => {
      const recent = input.recentOnly && !input.persistent;
      const key =
        input.dedupeKey ?? `${input.kind}:${input.title}:${input.message}`;
      if (!recent && noticeIdsByKey.current.has(key)) return;

      const id = `notice-${++nextNoticeId}`;
      if (recent) {
        if (recentIds.current.length === 2) {
          const oldest = recentIds.current.shift()!;
          if (displacedId.current) remove(displacedId.current);
          displacedId.current = oldest;
          dismiss(oldest, true);
        }
        recentIds.current.push(id);
        setNotices((current) => [{ ...input, id }, ...current]);
      } else {
        noticeIdsByKey.current.set(key, id);
        keysByNoticeId.current.set(id, key);
        setNotices((current) => [...current, { ...input, id }]);
      }
      const dismissalDelay = input.persistent
        ? 8_000
        : input.kind === "error" || input.kind === "warning"
          ? 5_000
          : 3_500;
      timers.current.set(
        id,
        window.setTimeout(() => dismiss(id), dismissalDelay),
      );
    },
    [dismiss, remove],
  );

  useEffect(
    () => () => {
      for (const timer of timers.current.values()) window.clearTimeout(timer);
      timers.current.clear();
    },
    [],
  );

  return (
    <FeedbackContext.Provider value={{ notify, dismiss }}>
      {children}
      <div className="notice-stack" aria-label="Notificaciones">
        {notices.map((notice) => (
          <section
            key={notice.id}
            className={`notice notice--${notice.kind}${notice.exiting ? " notice--exiting" : ""}`}
            data-recent-notice={
              notice.recentOnly && !notice.persistent ? "" : undefined
            }
            data-displaced-notice={notice.displaced ? "" : undefined}
            aria-hidden={notice.displaced || undefined}
            data-auto-dismiss-only={
              notice.dismissible === false && !notice.persistent
                ? ""
                : undefined
            }
            role={
              notice.kind === "error" || notice.kind === "warning"
                ? "alert"
                : "status"
            }
            aria-live={notice.kind === "error" ? "assertive" : "polite"}
            aria-atomic="true"
          >
            <div>
              <strong>{notice.title}</strong>
              <p>{notice.message}</p>
            </div>
            {(notice.dismissible !== false || notice.persistent) && (
              <button
                className="button button--quiet button--small"
                type="button"
                aria-label={`Cerrar notificación: ${notice.title}`}
                disabled={notice.exiting}
                onClick={() => dismiss(notice.id)}
              >
                Cerrar
              </button>
            )}
          </section>
        ))}
      </div>
    </FeedbackContext.Provider>
  );
}

export interface ConfirmationRequest {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly risk?: "standard" | "destructive";
  readonly actionsLayout?: "columns" | "columns-mobile";
  readonly onConfirm: () => void;
}

export function ConfirmDialog({
  request,
  onCancel,
  showClose = false,
}: {
  readonly request: ConfirmationRequest | null;
  readonly onCancel: () => void;
  readonly showClose?: boolean;
}) {
  const titleId = useId();
  const messageId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const {
    rendered: renderedRequest,
    closing,
    phase,
  } = useDialogPresence(request, () => {
    previousFocusRef.current?.focus({ preventScroll: true });
    previousFocusRef.current = null;
  });
  const shown = renderedRequest !== null;
  useLayoutEffect(() => {
    if (!shown) return;
    const focused = document.activeElement;
    previousFocusRef.current = focused instanceof HTMLElement ? focused : null;
    cancelRef.current?.focus();
  }, [shown]);

  useEffect(() => {
    if (!request) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [request, onCancel]);

  const backdropDismiss = useBackdropDismiss<HTMLDivElement>(
    onCancel,
    !closing && Boolean(request),
  );
  if (!renderedRequest) return null;
  return createPortal(
    <div
      className="dialog-backdrop dialog-motion-backdrop"
      data-dialog-phase={phase}
      {...backdropDismiss}
    >
      <section
        ref={dialogRef}
        className={`confirm-dialog confirm-dialog--${renderedRequest.risk ?? "standard"} dialog-motion${renderedRequest.actionsLayout ? ` confirm-dialog--${renderedRequest.actionsLayout}` : ""}`}
        data-dialog-phase={phase}
        inert={closing}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        tabIndex={-1}
      >
        {showClose ? (
          <header className="confirm-dialog-heading">
            <h2 id={titleId}>{renderedRequest.title}</h2>
            <button
              className="icon-action dialog-close"
              type="button"
              aria-label="Cerrar confirmación"
              title="Cerrar confirmación"
              onClick={onCancel}
            >
              <span aria-hidden="true">×</span>
            </button>
          </header>
        ) : (
          <h2 id={titleId}>{renderedRequest.title}</h2>
        )}
        <p id={messageId}>{renderedRequest.message}</p>
        <div className="f03-actions">
          <button
            ref={cancelRef}
            className="button button--cancel"
            type="button"
            onClick={onCancel}
          >
            {renderedRequest.cancelLabel ?? "Cancelar"}
          </button>
          <button
            className={
              renderedRequest.risk === "destructive"
                ? "button button--danger"
                : "button"
            }
            type="button"
            onClick={renderedRequest.onConfirm}
          >
            {renderedRequest.confirmLabel}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
