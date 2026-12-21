import { useRef, type TouchEvent } from "react";

export type Step = -1 | 1;

export function useShopSwipe(move: (step: Step) => void, enabled = true) {
  const active = useRef<{ x: number; y: number } | null>(null);
  const lastSwipe = useRef(-Infinity);
  return {
    lastSwipe,
    handlers: {
      onTouchStart(event: TouchEvent<HTMLElement>) {
        const touch = event.touches[0];
        active.current =
          enabled && event.touches.length === 1 && touch
            ? { x: touch.clientX, y: touch.clientY }
            : null;
      },
      onTouchCancel() {
        active.current = null;
      },
      onTouchEnd(event: TouchEvent<HTMLElement>) {
        const start = active.current;
        const end = event.changedTouches[0];
        active.current = null;
        if (!enabled || !start || !end) return;
        const dx = end.clientX - start.x;
        const dy = end.clientY - start.y;
        if (Math.abs(dx) >= 35 && Math.abs(dx) > Math.abs(dy) * 1.25) {
          lastSwipe.current = performance.now();
          move(dx < 0 ? 1 : -1);
        }
      },
    },
  };
}
