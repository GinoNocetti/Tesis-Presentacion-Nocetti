import { AdministrativeIconView } from "./AdministrativeUi.js";

export function ClearFieldButton({
  controlId,
  label,
  onClear,
  desktopOnly = false,
}: {
  readonly controlId: string;
  readonly label: string;
  readonly onClear: () => void;
  readonly desktopOnly?: boolean;
}) {
  return (
    <button
      className={`form-field__clear${desktopOnly ? " form-field__clear--desktop" : ""}`}
      type="button"
      aria-label={label}
      onClick={() => {
        onClear();
        document.getElementById(controlId)?.focus();
      }}
    >
      <AdministrativeIconView name="close" />
    </button>
  );
}
