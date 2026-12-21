import type { ReactNode } from "react";
import { AdministrativeIconView } from "./AdministrativeUi.js";
import "./list-panel.css";

export function ListPanelButton({
  id,
  open,
  onToggle,
  children,
  primary = false,
}: {
  readonly id: string;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly children: ReactNode;
  readonly primary?: boolean;
}) {
  return (
    <button
      id={`${id}-toggle`}
      className={`button list-panel-toggle${primary ? "" : " button--quiet"}`}
      type="button"
      aria-expanded={open}
      aria-controls={id}
      onClick={onToggle}
    >
      {!primary && <AdministrativeIconView name="filters" />}
      {children}
    </button>
  );
}

export function ListPanel({
  id,
  open,
  onClose,
  children,
}: {
  readonly id: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <div className="list-workspace__panel" data-open={open}>
      <div>
        <aside
          id={id}
          className="list-panel"
          aria-labelledby={`${id}-toggle`}
          aria-hidden={!open}
          inert={!open}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.stopPropagation();
            onClose();
            document.getElementById(`${id}-toggle`)?.focus();
          }}
        >
          {children}
        </aside>
      </div>
    </div>
  );
}
