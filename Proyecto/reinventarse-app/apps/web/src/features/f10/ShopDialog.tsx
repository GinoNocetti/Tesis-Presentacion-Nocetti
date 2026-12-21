import {
  useLayoutEffect,
  useRef,
  type KeyboardEventHandler,
  type ReactNode,
} from "react";
import {
  useBackdropDismiss,
  useDialogPresence,
} from "../../shared/ui/dialog-motion.js";

export function ShopDialog({
  open,
  onClose,
  onExit,
  titleId,
  variant,
  children,
  onKeyDown,
  className = "",
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onExit?: () => void;
  readonly titleId: string;
  readonly variant: "drawer" | "menu" | "viewer" | "confirmation";
  readonly children: ReactNode;
  readonly onKeyDown?: KeyboardEventHandler<HTMLDialogElement>;
  readonly className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { rendered, closing, phase } = useDialogPresence(
    open ? true : null,
    onExit,
    250,
  );
  const visible = rendered !== null;
  const dismiss = useBackdropDismiss<HTMLDialogElement>(
    onClose,
    !closing,
    true,
  );

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!visible || !element) return;
    const returnFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    element.showModal();
    element
      .querySelector<HTMLElement>("[data-initial-focus]")
      ?.focus({ preventScroll: true });
    return () => {
      element.close();
      document.body.style.overflow = previousOverflow;
      if (returnFocus instanceof HTMLElement && returnFocus.isConnected)
        returnFocus.focus({ preventScroll: true });
    };
  }, [visible]);

  if (!visible) return null;
  return (
    <dialog
      ref={dialog}
      className={`shop-dialog shop-dialog--${variant} ${className}`}
      aria-labelledby={titleId}
      data-phase={phase}
      onCancel={(event) => {
        event.preventDefault();
        if (!closing) onClose();
      }}
      onKeyDown={onKeyDown}
      {...dismiss}
    >
      <div className="shop-dialog-inner" inert={closing}>
        {children}
      </div>
    </dialog>
  );
}
