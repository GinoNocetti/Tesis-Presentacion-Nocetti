import type { ReactNode } from "react";
import { useDialogPresence } from "./dialog-motion.js";
import "./expandable-panel.css";

export function ExpandablePanel({
  id,
  content,
}: {
  readonly id?: string;
  readonly content: ReactNode | null;
}) {
  const { rendered, closing } = useDialogPresence(content, undefined, 300);
  if (rendered === null) return null;
  return (
    <div
      id={id}
      className="expandable-panel"
      data-expanded={!closing}
      inert={closing}
    >
      <div>{rendered}</div>
    </div>
  );
}
