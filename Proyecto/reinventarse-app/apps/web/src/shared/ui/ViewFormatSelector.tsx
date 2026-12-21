import { useState } from "react";
import {
  IconActionButton,
  type AdministrativeIcon,
} from "./AdministrativeUi.js";
import "./view-format-selector.css";

type ViewFormat = "cards" | "grid";
const options = [
  { value: "cards", icon: "layout-grid", label: "Vista de tarjetas" },
  { value: "grid", icon: "list", label: "Vista de grilla de datos" },
] as const satisfies readonly {
  value: ViewFormat;
  icon: AdministrativeIcon;
  label: string;
}[];

export function useViewFormat(storageKey: string) {
  const [format, setFormat] = useState<ViewFormat>(() => {
    try {
      return localStorage.getItem(storageKey) === "grid" ? "grid" : "cards";
    } catch {
      return "cards";
    }
  });
  function selectFormat(next: ViewFormat) {
    if (next === format) return;
    setFormat(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // El selector sigue funcionando en esta sesión si el navegador bloquea el almacenamiento.
    }
  }
  return { format, selectFormat };
}

export function ViewFormatSelector({
  format,
  selectFormat,
}: {
  readonly format: ViewFormat;
  readonly selectFormat: (value: ViewFormat) => void;
}) {
  return (
    <div
      className="view-format-selector"
      role="group"
      aria-label="Formato de visualización"
    >
      {options.map(({ value, icon, label }) => (
        <IconActionButton
          key={value}
          icon={icon}
          label={label}
          pressed={value === format}
          hideTooltipAfterClick
          onClick={() => selectFormat(value)}
        />
      ))}
    </div>
  );
}
