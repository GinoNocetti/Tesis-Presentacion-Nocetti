import type { ReactNode } from "react";
import { InfoTooltip } from "../../shared/ui/AdministrativeUi.js";

function placeBubble(trigger: HTMLButtonElement, bubble: HTMLSpanElement) {
  const edge = 8;
  const viewport = window.visualViewport;
  const viewLeft = viewport?.offsetLeft ?? 0;
  const viewTop = viewport?.offsetTop ?? 0;
  const width = Math.min(
    viewport?.width ?? Infinity,
    document.documentElement.clientWidth,
  );
  const height = Math.min(
    viewport?.height ?? Infinity,
    document.documentElement.clientHeight,
  );
  const left = viewLeft + edge;
  const top = viewTop + edge;
  const right = viewLeft + width - edge;
  const bottom = viewTop + height - edge;

  bubble.style.boxSizing = "border-box";
  bubble.style.maxWidth = `min(19rem, ${Math.max(0, right - left)}px)`;
  bubble.style.maxHeight = `${Math.max(0, bottom - top)}px`;
  bubble.style.overflowY = "auto";
  bubble.style.overscrollBehavior = "contain";
  bubble.style.overflowWrap = "break-word";

  const anchor = trigger.getBoundingClientRect();
  const size = bubble.getBoundingClientRect();
  const clampX = (x: number) => Math.max(left, Math.min(x, right - size.width));
  const clampY = (y: number) =>
    Math.max(top, Math.min(y, bottom - size.height));
  const alignedLeft = clampX(
    anchor.left + size.width <= right ? anchor.left : anchor.right - size.width,
  );
  const below = anchor.bottom + edge;
  const above = anchor.top - edge - size.height;

  if (below + size.height <= bottom)
    return { left: alignedLeft, top: clampY(below) };
  if (above >= top) return { left: alignedLeft, top: clampY(above) };

  const next = anchor.right + edge;
  const previous = anchor.left - edge - size.width;
  if (next + size.width <= right || previous >= left)
    return {
      left: clampX(next + size.width <= right ? next : previous),
      top: clampY(anchor.top),
    };

  return { left: alignedLeft, top: clampY(below) };
}

export function ReportTooltip({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <InfoTooltip label={label} placeBubble={placeBubble}>
      {children}
    </InfoTooltip>
  );
}
