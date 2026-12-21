import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { ShopIcon } from "./ShopIcon.js";
import "./catalog-search.css";

export const catalogInputDelay = 300;

export function normalizeSearchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("es-AR")
    .trim();
}

export function useCatalogSearch(
  value: string,
  commit: (value: string) => void,
) {
  const [draft, setDraft] = useState({ value, text: value });
  if (draft.value !== value) {
    setDraft({
      value,
      text: draft.text.trim() === value ? draft.text : value,
    });
  }
  const text = draft.text;
  const commitSearch = useEffectEvent(commit);
  useEffect(() => {
    const term = text.trim();
    if (term === value) return;
    const timer = window.setTimeout(
      () => commitSearch(term),
      catalogInputDelay,
    );
    return () => window.clearTimeout(timer);
  }, [text, value]);

  return {
    text,
    onChange: (text: string) => setDraft({ value, text }),
    onClear: () => {
      setDraft({ value, text: "" });
      if (value) commit("");
    },
  };
}

export function CatalogSearch({
  text,
  onChange,
  onClear,
  label,
  placeholder,
  maxLength = 120,
  id,
  disabled = false,
}: {
  readonly text: string;
  readonly onChange: (text: string) => void;
  readonly onClear: () => void;
  readonly label: string;
  readonly placeholder: string;
  readonly maxLength?: number;
  readonly id?: string;
  readonly disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="catalog-search-field" role="search" aria-label={label}>
      <ShopIcon name="search" />
      <input
        ref={input}
        id={id}
        disabled={disabled}
        type="search"
        autoComplete="off"
        maxLength={maxLength}
        value={text}
        aria-label={label}
        placeholder={placeholder}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {text && (
        <button
          className="shop-close-button"
          type="button"
          aria-label="Limpiar búsqueda"
          disabled={disabled}
          onClick={() => {
            onClear();
            input.current?.focus();
          }}
        >
          <AdministrativeIconView name="close" />
        </button>
      )}
    </div>
  );
}
