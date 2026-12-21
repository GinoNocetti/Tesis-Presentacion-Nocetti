import { useState } from "react";

export function useAmountVisibility(storageKey: string) {
  const [masked, setMasked] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === "hidden";
    } catch {
      return false;
    }
  });

  function toggleValues() {
    const next = !masked;
    setMasked(next);
    try {
      localStorage.setItem(storageKey, next ? "hidden" : "visible");
    } catch {
      // Keep the current preference in memory when storage is unavailable.
    }
  }

  return { masked, toggleValues };
}
