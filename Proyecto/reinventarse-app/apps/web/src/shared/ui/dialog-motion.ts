import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";

// Leave a frame for paint after the 180 ms CSS animation.
const exitMs = 200;

export function useBackdropDismiss<ElementType extends HTMLElement>(
  dismiss: () => void,
  enabled = true,
  native = false,
) {
  const startedOutside = useRef(false);

  function isOutside(event: MouseEvent<ElementType>) {
    if (event.target !== event.currentTarget) return false;
    if (!native) return true;
    const { left, top, right, bottom } =
      event.currentTarget.getBoundingClientRect();
    return (
      event.clientX < left ||
      event.clientX > right ||
      event.clientY < top ||
      event.clientY > bottom
    );
  }

  return {
    onPointerDown(event: PointerEvent<ElementType>) {
      startedOutside.current =
        enabled && event.button === 0 && isOutside(event);
    },
    onPointerCancel() {
      startedOutside.current = false;
    },
    onClick(event: MouseEvent<ElementType>) {
      const outsideClick = startedOutside.current && isOutside(event);
      startedOutside.current = false;
      if (!enabled || !outsideClick) return;
      event.stopPropagation();
      dismiss();
    },
  };
}

export function useDialogPresence<T>(
  value: T | null,
  onExit?: () => void,
  exitDuration = exitMs,
) {
  const [retained, setRetained] = useState(value);
  if (value !== null && value !== retained) setRetained(value);
  const onExitRef = useRef(onExit);
  useLayoutEffect(() => {
    onExitRef.current = onExit;
  }, [onExit]);
  const closing = value === null && retained !== null;

  useEffect(() => {
    if (!closing) return;
    const reduced = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const timer = window.setTimeout(
      () => {
        setRetained(null);
        onExitRef.current?.();
      },
      reduced ? 0 : exitDuration,
    );
    return () => window.clearTimeout(timer);
  }, [closing, exitDuration]);

  return {
    rendered: value ?? retained,
    closing,
    phase: closing ? "closing" : "open",
  };
}
