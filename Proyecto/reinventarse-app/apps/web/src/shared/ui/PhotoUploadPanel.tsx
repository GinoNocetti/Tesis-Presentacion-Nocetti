import { useId, type ReactNode } from "react";
import { AdministrativeIconView } from "./AdministrativeUi.js";
import "./photo-upload-panel.css";

export function PhotoUploadPanel({
  children,
  hint,
  mobileLayout,
  onDropFiles,
}: {
  readonly children: ReactNode;
  readonly hint: ReactNode;
  readonly mobileLayout?: "columns" | "stack";
  readonly onDropFiles: (files: readonly File[]) => void;
}) {
  const hintId = useId();
  return (
    <div
      className="photo-upload-panel"
      data-mobile-layout={mobileLayout}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const files = Array.from(event.dataTransfer.files);
        if (files.length) onDropFiles(files);
      }}
    >
      <AdministrativeIconView name="arrow-up" />
      <div
        className="photo-upload-panel__actions"
        role="group"
        aria-label="Carga de fotos"
        aria-describedby={hintId}
      >
        {children}
      </div>
      <small id={hintId}>{hint}</small>
    </div>
  );
}
