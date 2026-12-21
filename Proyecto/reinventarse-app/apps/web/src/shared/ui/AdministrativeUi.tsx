import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import "./context-help.css";
import { ConfirmDialog, type ConfirmationRequest } from "./Feedback.js";
import { useBackdropDismiss, useDialogPresence } from "./dialog-motion.js";

export type AdministrativeIcon =
  | "archive"
  | "campaigns"
  | "cart"
  | "check"
  | "circle-check"
  | "circle-help"
  | "circle-x"
  | "copy"
  | "info"
  | "alert"
  | "close"
  | "chevron-left"
  | "chevron-right"
  | "arrow-up"
  | "arrow-down"
  | "delete"
  | "edit"
  | "filters"
  | "home"
  | "heart-handshake"
  | "inventory"
  | "layers"
  | "mail"
  | "menu"
  | "people"
  | "user-check"
  | "supplier"
  | "tag"
  | "restore"
  | "view"
  | "view-off"
  | "shopping-bag"
  | "banknote"
  | "landmark"
  | "wallet"
  | "arrow-left-right"
  | "package-check"
  | "undo"
  | "clipboard-list"
  | "receipt-text"
  | "arrow-down-left"
  | "arrow-up-right"
  | "calendar-clock"
  | "camera"
  | "calendar-x"
  | "circle-pause"
  | "clock"
  | "circle-check-big"
  | "history"
  | "gift"
  | "clipboard-check"
  | "package-plus"
  | "hand-coins"
  | "tags"
  | "chart-trend"
  | "store"
  | "percent"
  | "contact"
  | "workflow"
  | "folder"
  | "folder-tree"
  | "pie-chart"
  | "layout-grid"
  | "list";

const paths: Record<AdministrativeIcon, ReactNode> = {
  workflow: (
    <>
      <rect x="9" y="2" width="6" height="5" rx="1" />
      <rect x="2" y="17" width="6" height="5" rx="1" />
      <rect x="16" y="17" width="6" height="5" rx="1" />
      <path d="M12 7v5M5 17v-5h14v5" />
    </>
  ),
  folder: (
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
  ),
  "folder-tree": (
    <path d="M3 3v14a2 2 0 0 0 2 2h4M3 8h6m0-3h4l2 2h5v6H9Zm0 11h4l2 2h5v4H9Z" />
  ),
  "pie-chart": (
    <>
      <path d="M12 3v9h9A9 9 0 0 0 12 3Z" />
      <path d="M8.5 4A9 9 0 1 0 20 15.5" />
    </>
  ),
  "layout-grid": (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  list: <path d="M9 6h12M9 12h12M9 18h12M3 6h.01M3 12h.01M3 18h.01" />,
  "package-plus": (
    <path d="m3 7 9-4 9 4-9 4-9-4Zm0 0v10l9 4m0-10v10m9-14v5m-4 6h6m-3-3v6" />
  ),
  "hand-coins": (
    <>
      <circle cx="16.5" cy="6.5" r="3.5" />
      <path d="M2 14h3l3-2h4a2 2 0 0 1 0 4H9m-7 4h14l5-5a1.8 1.8 0 0 0-2.5-2.5L15 16h-3" />
    </>
  ),
  tags: (
    <path d="M3 3h7l9 9-7 7-9-9V3Zm4 4h.01m7-4 8 8a1.5 1.5 0 0 1 0 2l-7 7" />
  ),
  "chart-trend": (
    <path d="m3 16 6-6 4 4 7-8m-5 0h5v5M3 21h2m3 0h2m3 0h2m3 0h2" />
  ),
  store: (
    <path d="M3 10l2-6h14l2 6a3 3 0 0 1-4.5 2.6 3 3 0 0 1-4.5 0 3 3 0 0 1-4.5 0A3 3 0 0 1 3 10Zm2 3v8h14v-8m-9 8v-5h4v5M9 4l-1 6m7-6 1 6" />
  ),
  percent: (
    <>
      <path d="M5 19 19 5" />
      <circle cx="7" cy="7" r="2.75" />
      <circle cx="17" cy="17" r="2.75" />
    </>
  ),
  contact: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="12" cy="10" r="2.5" />
      <path d="M7.5 16a4.5 4.5 0 0 1 9 0" />
    </>
  ),
  camera: (
    <>
      <path d="M4 7h4l2-3h4l2 3h4a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  "calendar-clock": (
    <>
      <path d="M8 3v4m8-4v4M3 10h18m-10 9H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4" />
      <circle cx="17" cy="17" r="4" />
      <path d="M17 15v2l1.2 1" />
    </>
  ),
  "calendar-x": (
    <path d="M8 3v4m8-4v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm5 8 4 4m0-4-4 4" />
  ),
  "circle-pause": (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M10 9v6m4-6v6" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  "circle-check-big": <path d="M21 11v1a9 9 0 1 1-5.4-8.25M8 11l4 4 9-10" />,
  history: <path d="M3 12a9 9 0 1 1 2.7 6.4M3 5v7h7m2-5v5l3 2" />,
  gift: (
    <path d="M3 8h18v4H3V8Zm2 4v8h14v-8m-7-4v12M12 8H8.5a2.5 2.5 0 1 1 2.4-3.2L12 8Zm0 0h3.5a2.5 2.5 0 1 0-2.4-3.2L12 8Z" />
  ),
  "clipboard-check": <path d="M9 5H5v16h14V5h-4M9 3h6v4H9V3Zm0 11 2 2 4-4" />,
  "shopping-bag": <path d="M4 7h16l1 14H3L4 7Zm4 2V6a4 4 0 0 1 8 0v3" />,
  banknote: (
    <>
      <rect x="2.5" y="5.5" width="19" height="13" rx="1.75" />
      <circle cx="12" cy="12" r="2.25" />
      <path d="M6 12h.01M18 12h.01" />
    </>
  ),
  landmark: <path d="m3 9 9-6 9 6H3Zm2 11h14M3 22h18M6 12v5m6-5v5m6-5v5" />,
  wallet: (
    <path d="M20 8V6a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6m18 6h-5a2 2 0 0 0 0 4h5m-5-2h.01" />
  ),
  "arrow-left-right": <path d="M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4" />,
  "package-check": (
    <path d="m3 7 9-4 9 4-9 4-9-4Zm0 0v10l9 4v-10m9-4v5m-14-7 9 4m0 9 2 2 4-4" />
  ),
  undo: <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />,
  "clipboard-list": (
    <path d="M9 5H5v16h14V5h-4M9 3h6v4H9V3Zm0 8h6m-6 4h6m-6 3h4" />
  ),
  "receipt-text": (
    <path d="M5 3l2 2 2-2 3 2 3-2 2 2 2-2v18l-2-2-2 2-3-2-3 2-2-2-2 2V3Zm4 6h6m-6 4h6m-6 4h3" />
  ),
  "arrow-down-left": <path d="M19 5 5 19m0-9v9h9" />,
  "arrow-up-right": <path d="M5 19 19 5m-9 0h9v9" />,
  alert: (
    <>
      <path d="M12 6v7m0 4h.01" />
    </>
  ),
  "arrow-up": <path d="M12 20V4m-6 6 6-6 6 6" />,
  "arrow-down": <path d="M12 4v16m-6-6 6 6 6-6" />,
  archive: (
    <>
      <path d="M3.5 7h17v13h-17z" />
      <path d="M2.5 3.5h19v3.5h-19zM9 11h6" />
    </>
  ),
  campaigns: (
    <>
      <path d="M3 10v4a2 2 0 0 0 2 2h2l2 4h3l-2-5 8-3V6l-8 3H5a2 2 0 0 0-2 1Z" />
      <path d="M18 8.5a4 4 0 0 1 0 7" />
    </>
  ),
  cart: <path d="M2 4h3l3 11h11l3-8H6M9 20h.01M18 20h.01" />,
  check: <path d="m4 12 5 5L20 6" />,
  "circle-check": (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 2.5 2.5L16 9" />
    </>
  ),
  "circle-help": (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9a2.5 2.5 0 1 1 3.9 2.1c-.9.6-1.4 1.2-1.4 2.4m0 3h.01" />
    </>
  ),
  "circle-x": (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m9 9 6 6m0-6-6 6" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 5a1 1 0 0 0-1-1H6a2 2 0 0 0-2 2v9a1 1 0 0 0 1 1" />
    </>
  ),
  info: <path d="M12 7h.01M12 11v6" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  "chevron-left": <path d="m15 18-6-6 6-6" />,
  "chevron-right": <path d="m9 18 6-6-6-6" />,
  delete: (
    <>
      <path d="M4 7h16M10 11v7M14 11v7M6 7l1 14h10l1-14M9 7V4h6v3" />
    </>
  ),
  edit: (
    <>
      <path d="m4 16.5-.8 4.3 4.3-.8L19.8 7.7a2.1 2.1 0 0 0-3-3L4 16.5Z" />
      <path d="m14.8 6.7 3 3" />
    </>
  ),
  filters: (
    <>
      <path d="M3 6h8m4 0h6M3 12h3m4 0h11M3 18h12m4 0h2" />
      <circle cx="13" cy="6" r="2" />
      <circle cx="8" cy="12" r="2" />
      <circle cx="17" cy="18" r="2" />
    </>
  ),
  home: (
    <>
      <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H8v7H4a1 1 0 0 1-1-1z" />
    </>
  ),
  "heart-handshake": (
    <>
      <path d="M19.5 12.5C21 11 22 9.6 22 7.5a4.5 4.5 0 0 0-8-2.8L12 7l-2-2.3A4.5 4.5 0 0 0 2 7.5c0 2.1 1 3.5 2.5 5L12 20l7.5-7.5Z" />
      <path d="m12 7-2.6 2.6a1.5 1.5 0 0 0 0 2.1c.6.6 1.5.6 2.1 0l1.5-1.5 4.9 4.9m-3.4 2.4-1.3-1.3" />
    </>
  ),
  inventory: (
    <>
      <path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z" />
      <path d="M3 7.5V17l9 4 9-4V7.5M12 12v9" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3 9 5-9 5-9-5 9-5Z" />
      <path d="m3 12 9 5 9-5M3 16l9 5 9-5" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m4 7 8 6 8-6" />
    </>
  ),
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  people: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20v-1a6 6 0 0 1 12 0v1M16 5.5a3 3 0 0 1 0 5.8M18 14a5 5 0 0 1 3 4.6V20" />
    </>
  ),
  "user-check": (
    <>
      <circle cx="9" cy="7.5" r="3.5" />
      <path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-10 2 2 4-4" />
    </>
  ),
  supplier: (
    <>
      <path d="M3 10h18v10H3zM2 7l2-4h16l2 4v3H2z" />
      <path d="M8 14a4 4 0 0 0 8 0" />
    </>
  ),
  tag: (
    <>
      <path d="M20.5 13 13 20.5a2.1 2.1 0 0 1-3 0l-7.5-7.5V3h10l8 8a1.4 1.4 0 0 1 0 2Z" />
      <circle cx="7.5" cy="7.5" r="1" />
    </>
  ),
  restore: (
    <>
      <path d="M4 7v5h5M4.5 12a8 8 0 1 0 2-5" />
      <path d="M12 8v4l3 2" />
    </>
  ),
  view: (
    <>
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  "view-off": (
    <>
      <path d="m3 3 18 18M10.5 6.1c.5-.1 1-.1 1.5-.1 6 0 9.5 6 9.5 6a16 16 0 0 1-3.2 3.6M6.2 7.7A17 17 0 0 0 2.5 12s3.5 6 9.5 6c1.5 0 2.8-.4 4-1" />
      <path d="M10 10.5a2.5 2.5 0 0 0 3.5 3.5" />
    </>
  ),
};

export function AdministrativeIconView({
  name,
}: {
  readonly name: AdministrativeIcon;
}) {
  return (
    <svg
      aria-hidden="true"
      className="administrative-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
    >
      {paths[name]}
    </svg>
  );
}

export function IconActionButton({
  icon,
  label,
  disabled = false,
  disabledReason,
  danger = false,
  tone: toneOverride,
  pressed,
  hideTooltipAfterClick = false,
  onClick,
}: {
  readonly icon: AdministrativeIcon;
  readonly label: string;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly danger?: boolean;
  readonly tone?: "edit" | "donate" | "return" | "price" | "sale";
  readonly pressed?: boolean;
  readonly hideTooltipAfterClick?: boolean | "until-next-hover";
  readonly onClick: () => void;
}) {
  const tooltipId = useId();
  const [touchHintOpen, setTouchHintOpen] = useState(false);
  const [tooltipDismissed, setTooltipDismissed] = useState(false);
  const activationPoint = useRef<{ x: number; y: number } | null>(null);
  const isToggle = pressed !== undefined;
  const dismissUntilHover = hideTooltipAfterClick === "until-next-hover";
  const restoreTooltipOnEntry = isToggle || dismissUntilHover;
  const dismissTouchHint = () => {
    setTouchHintOpen(false);
    setTooltipDismissed(true);
  };
  const tooltip = disabled ? (disabledReason ?? label) : label;
  const tone =
    danger || icon === "delete"
      ? "danger"
      : (toneOverride ??
        (icon === "mail"
          ? "mail"
          : icon === "archive" || icon === "restore"
            ? "archive"
            : icon === "edit"
              ? "edit"
              : null));
  return (
    <span
      className={`icon-action-wrap${touchHintOpen ? " icon-action-wrap--hint-open" : ""}`}
      data-tooltip-dismissed={tooltipDismissed || undefined}
      onTouchStartCapture={
        dismissUntilHover && !isToggle
          ? () => {
              setTooltipDismissed(false);
              setTouchHintOpen(true);
            }
          : undefined
      }
      onTouchCancelCapture={dismissUntilHover && !isToggle ? dismissTouchHint : undefined}
      onTouchEndCapture={dismissUntilHover && !isToggle ? dismissTouchHint : undefined}
    >
      <button
        className={`icon-action${tone ? ` icon-action--${tone}` : ""}`}
        type="button"
        aria-label={label}
        aria-describedby={tooltipId}
        aria-pressed={pressed}
        disabled={disabled}
        onPointerDown={
          dismissUntilHover
            ? (event) => {
                // Pointer events keep the fractional coordinates used for hover.
                activationPoint.current = { x: event.clientX, y: event.clientY };
              }
            : undefined
        }
        onClick={(event) => {
          if (hideTooltipAfterClick) {
            if (dismissUntilHover) {
              if (event.detail === 0) activationPoint.current = null;
              setTouchHintOpen(false);
            }
            setTooltipDismissed(true);
          }
          onClick();
        }}
        onPointerMove={
          hideTooltipAfterClick === true && !isToggle
            ? () => setTooltipDismissed(false)
            : undefined
        }
        onPointerEnter={
          restoreTooltipOnEntry
            ? (event) => {
                const point = activationPoint.current;
                if (
                  event.pointerType !== "touch" &&
                  (!point || point.x !== event.clientX || point.y !== event.clientY)
                ) {
                  setTooltipDismissed(false);
                }
              }
            : undefined
        }
        onPointerLeave={
          dismissUntilHover
            ? (event) => {
                if (event.pointerType === "touch") return;
                const point = activationPoint.current;
                if (
                  !point ||
                  point.x !== event.clientX ||
                  point.y !== event.clientY
                ) {
                  activationPoint.current = null;
                  setTooltipDismissed(true);
                }
              }
            : undefined
        }
        onFocus={
          restoreTooltipOnEntry
            ? (event) => {
                if (
                  isToggle ||
                  (event.currentTarget.matches(":focus-visible") &&
                    event.relatedTarget instanceof HTMLElement &&
                    !event.relatedTarget.closest('[aria-modal="true"]'))
                ) {
                  setTooltipDismissed(false);
                }
              }
            : undefined
        }
        onKeyDown={
          hideTooltipAfterClick
            ? (event) => {
                if (restoreTooltipOnEntry && event.key === "Escape")
                  setTooltipDismissed(true);
                if (!restoreTooltipOnEntry && event.key === "Tab")
                  setTooltipDismissed(false);
              }
            : undefined
        }
        onTouchStart={
          isToggle || dismissUntilHover
            ? undefined
            : () => setTouchHintOpen(true)
        }
        onTouchEnd={
          isToggle || dismissUntilHover
            ? undefined
            : () => window.setTimeout(() => setTouchHintOpen(false), 1_400)
        }
      >
        <AdministrativeIconView name={icon} />
      </button>
      <span id={tooltipId} className="icon-action__tooltip" role="tooltip">
        {tooltip}
      </span>
    </span>
  );
}

export function SelectionActionBar({
  selectedCount,
  noun,
  pluralNoun,
  compactCount = false,
  hideEmptyCount = false,
  actions,
  onClear,
  helper,
  search,
}: {
  readonly selectedCount: number;
  readonly noun: string;
  readonly pluralNoun?: string;
  readonly compactCount?: boolean;
  readonly hideEmptyCount?: boolean;
  readonly actions: readonly ReactNode[];
  readonly onClear?: () => void;
  readonly helper?: string | undefined;
  readonly search?: ReactNode;
}) {
  const displayedNoun = selectedCount === 1 ? noun : (pluralNoun ?? `${noun}s`);
  const selectionAdjective = noun.endsWith("o")
    ? selectedCount === 1
      ? "seleccionado"
      : "seleccionados"
    : selectedCount === 1
      ? "seleccionada"
      : "seleccionadas";
  const selectionText = `${selectedCount} ${displayedNoun} ${selectionAdjective}`;
  const showCount = !hideEmptyCount || selectedCount > 0;
  return (
    <div className="selection-action-bar" aria-label={`Acciones de ${noun}`}>
      <div
        className="selection-action-bar__selection"
        hidden={!showCount}
      >
        <strong aria-live="polite">
          {showCount &&
            (compactCount ? (
              <>
                <span className="selection-action-bar__count-full">
                  {selectionText}
                </span>
                <span className="selection-action-bar__count-compact">
                  {selectedCount} {selectionAdjective}
                </span>
              </>
            ) : (
              selectionText
            ))}
        </strong>
        {onClear && selectedCount > 0 ? (
          <button
            className="button button--quiet button--small"
            type="button"
            onClick={onClear}
          >
            Limpiar selección
          </button>
        ) : null}
      </div>
      {search}
      <div className="selection-action-bar__actions">{actions}</div>
      {helper ? (
        <p className="selection-action-bar__helper" role="status">
          {helper}
        </p>
      ) : null}
    </div>
  );
}

export function InfoTooltip({
  label,
  children,
  placeBubble,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly placeBubble?: (
    trigger: HTMLButtonElement,
    bubble: HTMLSpanElement,
  ) => { left: number; top: number };
}) {
  const tooltipId = useId();
  const [mode, setMode] = useState<"closed" | "preview" | "pinned">("closed");
  const [position, setPosition] = useState<{ left: number; top: number }>();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);
  const pointerType = useRef("");
  const hoverExit = useRef<number | undefined>(undefined);
  const open = mode !== "closed";
  useEffect(() => () => window.clearTimeout(hoverExit.current), []);
  function closeAfterHover() {
    window.clearTimeout(hoverExit.current);
    hoverExit.current = window.setTimeout(() => {
      if (document.activeElement !== triggerRef.current)
        setMode((current) => (current === "preview" ? "closed" : current));
    }, 160);
  }
  useLayoutEffect(() => {
    if (!open) return;
    const positionTooltip = () => {
      const trigger = triggerRef.current;
      const bubble = bubbleRef.current;
      if (!trigger || !bubble) return;
      if (placeBubble) {
        setPosition(placeBubble(trigger, bubble));
        return;
      }
      const anchor = trigger.getBoundingClientRect();
      const size = bubble.getBoundingClientRect();
      setPosition({
        left: Math.max(
          8,
          Math.min(anchor.left, window.innerWidth - size.width - 8),
        ),
        top:
          anchor.bottom + size.height + 10 <= window.innerHeight
            ? anchor.bottom + 8
            : Math.max(8, anchor.top - size.height - 8),
      });
    };
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !triggerRef.current?.contains(event.target) &&
        !bubbleRef.current?.contains(event.target)
      )
        setMode("closed");
    };
    positionTooltip();
    document.addEventListener("pointerdown", dismiss);
    window.addEventListener("resize", positionTooltip);
    window.addEventListener("scroll", positionTooltip, true);
    const viewport = placeBubble ? window.visualViewport : null;
    viewport?.addEventListener("resize", positionTooltip);
    viewport?.addEventListener("scroll", positionTooltip);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("resize", positionTooltip);
      window.removeEventListener("scroll", positionTooltip, true);
      viewport?.removeEventListener("resize", positionTooltip);
      viewport?.removeEventListener("scroll", positionTooltip);
    };
  }, [open, placeBubble]);
  return (
    <span className="context-help">
      <button
        ref={triggerRef}
        className="context-help__trigger"
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onPointerEnter={(event) => {
          window.clearTimeout(hoverExit.current);
          pointerType.current = event.pointerType;
          if (event.pointerType === "mouse")
            setMode((current) => (current === "closed" ? "preview" : current));
        }}
        onPointerDown={(event) => {
          pointerType.current = event.pointerType;
        }}
        onPointerLeave={closeAfterHover}
        onFocus={() => {
          if (pointerType.current !== "touch")
            setMode((current) => (current === "closed" ? "preview" : current));
        }}
        onClick={() =>
          setMode((current) => (current === "pinned" ? "closed" : "pinned"))
        }
        onKeyDown={(event) => {
          pointerType.current = "";
          if (event.key === "Escape") {
            event.stopPropagation();
            setMode("closed");
          }
        }}
        onBlur={() => {
          pointerType.current = "";
          setMode("closed");
        }}
      >
        <svg
          viewBox="0 0 20 20"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        >
          <circle cx="10" cy="10" r="7.4" />
          <path d="M10 9v4.2M10 6.6h.01" />
        </svg>
      </button>
      {open &&
        createPortal(
          <span
            ref={bubbleRef}
            id={tooltipId}
            className="context-help__bubble"
            role="tooltip"
            style={position}
            onPointerEnter={() => window.clearTimeout(hoverExit.current)}
            onPointerLeave={closeAfterHover}
          >
            {children}
          </span>,
          document.body,
        )}
    </span>
  );
}

function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => element.getAttribute("aria-hidden") !== "true");
}

export function EditDialog({
  open,
  title,
  description,
  dirty = false,
  centered = false,
  fitVisualViewport = false,
  discardActionsLayout,
  closeLabel = "Cerrar ventana de edición",
  suspended = false,
  onRequestClose,
  children,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly description?: string;
  readonly dirty?: boolean;
  readonly centered?: boolean;
  readonly fitVisualViewport?: boolean;
  readonly discardActionsLayout?: ConfirmationRequest["actionsLayout"];
  readonly closeLabel?: string;
  readonly suspended?: boolean;
  readonly onRequestClose: () => void;
  readonly children: ReactNode | ((requestClose: () => void) => ReactNode);
}) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const current = useMemo(
    () => (open ? { title, description, children } : null),
    [open, title, description, children],
  );
  const {
    rendered: mounted,
    closing,
    phase,
  } = useDialogPresence(current, () => {
    previouslyFocused.current?.focus({ preventScroll: true });
    previouslyFocused.current = null;
  });
  const shown = mounted !== null;
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const backdrop = backdropRef.current;
    if (!fitVisualViewport || !shown || !viewport || !backdrop) return;
    const update = () => {
      backdrop.style.setProperty(
        "--dialog-viewport-height",
        `${viewport.height}px`,
      );
      backdrop.style.height = `${viewport.height}px`;
      backdrop.style.width = `${viewport.width}px`;
      backdrop.style.top = `${viewport.offsetTop}px`;
      backdrop.style.left = `${viewport.offsetLeft}px`;
      backdrop.style.bottom = "auto";
      backdrop.style.right = "auto";
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      backdrop.style.removeProperty("--dialog-viewport-height");
      for (const property of [
        "height",
        "width",
        "top",
        "left",
        "bottom",
        "right",
      ]) {
        backdrop.style.removeProperty(property);
      }
    };
  }, [fitVisualViewport, shown]);
  const [discardConfirmation, setDiscardConfirmation] =
    useState<ConfirmationRequest | null>(null);
  const requestClose = useCallback(() => {
    if (dirty) {
      setDiscardConfirmation({
        title: "Descartar cambios",
        message: "Hay cambios sin guardar. ¿Querés cerrar y descartarlos?",
        confirmLabel: "Descartar cambios",
        risk: "destructive",
        ...(discardActionsLayout ? { actionsLayout: discardActionsLayout } : {}),
        onConfirm: () => {
          setDiscardConfirmation(null);
          onRequestClose();
        },
      });
      return;
    }
    onRequestClose();
  }, [dirty, discardActionsLayout, onRequestClose]);
  const requestCloseRef = useRef(requestClose);

  useEffect(() => {
    requestCloseRef.current = requestClose;
  }, [requestClose]);

  useEffect(() => {
    if (!open || !shown || !dialogRef.current) return;
    if (previouslyFocused.current === null) {
      previouslyFocused.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    }
    const focusable = focusableElements(dialogRef.current);
    const first =
      dialogRef.current.querySelector<HTMLElement>(
        "[data-dialog-initial-focus]",
      ) ??
      focusable.find((element) =>
        ["INPUT", "SELECT", "TEXTAREA"].includes(element.tagName),
      ) ??
      focusable[0];
    first?.focus();
  }, [shown, open]);

  useEffect(() => {
    if (
      !open ||
      !shown ||
      suspended ||
      discardConfirmation ||
      !dialogRef.current
    )
      return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        requestCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = focusableElements(dialogRef.current);
      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      const firstElement = focusable[0]!;
      const lastElement = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [discardConfirmation, shown, open, suspended]);

  const backdropDismiss = useBackdropDismiss<HTMLDivElement>(
    requestClose,
    open && !suspended && !discardConfirmation,
  );

  if (!mounted) return null;
  return (
    <div
      ref={backdropRef}
      className={`dialog-backdrop dialog-backdrop--edit dialog-motion-backdrop${centered ? " dialog-backdrop--centered" : ""}`}
      data-dialog-phase={phase}
      {...backdropDismiss}
      aria-hidden={!open}
    >
      <section
        ref={dialogRef}
        className="edit-dialog dialog-motion"
        data-dialog-phase={phase}
        inert={closing || suspended || Boolean(discardConfirmation)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={mounted.description ? descriptionId : undefined}
        tabIndex={-1}
      >
        <header className="edit-dialog__header">
          <div>
            <h2 id={titleId}>{mounted.title}</h2>
            {mounted.description ? (
              <p id={descriptionId}>{mounted.description}</p>
            ) : null}
          </div>
          <button
            className="icon-action dialog-close"
            type="button"
            aria-label={closeLabel}
            onClick={requestClose}
          >
            <AdministrativeIconView name="close" />
          </button>
        </header>
        <div className="edit-dialog__body">
          {typeof mounted.children === "function"
            ? mounted.children(requestClose)
            : mounted.children}
        </div>
      </section>
      <ConfirmDialog
        request={discardConfirmation}
        onCancel={() => setDiscardConfirmation(null)}
      />
    </div>
  );
}
