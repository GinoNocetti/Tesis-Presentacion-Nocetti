import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { OrderItemLimit, type RecoveredOrder } from "@reinventarse/contracts";
import { useQuery } from "@tanstack/react-query";
import { validCode } from "../f10/catalog-client.js";
import { ordersConfig } from "./orders-client.js";

const cartKey = "reinventarse.shop.cart.v1";
const confirmedKey = "reinventarse.shop.last-confirmed.v1";
type Selection = { codes: string[]; names: Record<string, string> };
type ReviewedRequest = { token: string; edited: boolean };
type ConfirmedOrder = Pick<RecoveredOrder, "code" | "codes" | "createdAt"> & {
  active: boolean;
};
type CartState = ReturnType<typeof useCartState>;
export const CartContext = createContext<CartState | null>(null);
export const useCart = () => useContext(CartContext);

function validatedCodes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(
    (code): code is string => typeof code === "string" && validCode(code),
  ))].slice(0, OrderItemLimit);
}

function loadSelection(): Selection {
  try {
    const value = JSON.parse(localStorage.getItem(cartKey) ?? "null") as
      | Partial<Selection>
      | string[]
      | null;
    const codes = validatedCodes(Array.isArray(value) ? value : value?.codes);
    const saved = Array.isArray(value) ? undefined : value?.names;
    const names: Selection["names"] = {};
    for (const code of codes) {
      const name = saved?.[code];
      if (typeof name === "string" && name.trim()) names[code] = name;
    }
    return { codes, names };
  } catch {
    return { codes: [], names: {} };
  }
}

function loadConfirmed(): ConfirmedOrder | null {
  try {
    const order = JSON.parse(localStorage.getItem(confirmedKey) ?? "null") as
      | ConfirmedOrder
      | null;
    if (
      order && typeof order.code === "string" &&
      /^P-[A-F0-9]{12}$/u.test(order.code) &&
      Number.isFinite(Date.parse(order.createdAt)) &&
      typeof order.active === "boolean"
    ) {
      const codes = validatedCodes(order.codes);
      if (codes.length) return { ...order, codes };
    }
  } catch {
    // The current tab can still remember a confirmation.
  }
  return null;
}

export function useCartState() {
  const [selection, setSelection] = useState(loadSelection);
  const [lastOrder, setLastOrder] = useState(loadConfirmed);
  const [reviewedRequest, setReviewedRequest] = useState<ReviewedRequest | null>(null);
  const [storageError, setStorageError] = useState(false);
  const current = useRef(selection);
  const latestOrder = useRef(lastOrder);
  const config = useQuery({
    queryKey: ["shop", "orders-config"],
    queryFn: ({ signal }) => ordersConfig(signal),
    retry: false,
    staleTime: 60_000,
  });

  const markReviewedRequestEdited = useCallback(() => {
    setReviewedRequest((previous) =>
      previous && !previous.edited ? { ...previous, edited: true } : previous,
    );
  }, []);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (!event.key || event.key === cartKey) {
        const next = loadSelection();
        const before = current.current.codes;
        if (
          before.length !== next.codes.length ||
          before.some((code) => !next.codes.includes(code))
        ) markReviewedRequestEdited();
        current.current = next;
        setSelection(next);
      }
      if (!event.key || event.key === confirmedKey) {
        latestOrder.current = loadConfirmed();
        setLastOrder(latestOrder.current);
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [markReviewedRequestEdited]);

  const save = useCallback((next: Selection) => {
    current.current = next;
    setSelection(next);
    try {
      localStorage.setItem(cartKey, JSON.stringify(next));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, []);

  const saveConfirmed = useCallback((order: ConfirmedOrder) => {
    latestOrder.current = order;
    setLastOrder(order);
    try {
      localStorage.setItem(confirmedKey, JSON.stringify(order));
    } catch {
      // The current tab still remembers the confirmation.
    }
  }, []);

  const markConfirmed = useCallback(({ code, codes, createdAt }: RecoveredOrder) => {
    const previous = latestOrder.current;
    if (previous && (previous.code === code || previous.createdAt > createdAt))
      return;
    saveConfirmed({ code, codes, createdAt, active: true });
  }, [saveConfirmed]);

  const rememberNames = useCallback((items: readonly { code: string; name: string }[]) => {
    const { codes, names } = current.current;
    const updated = { ...names };
    for (const { code, name } of items) {
      if (codes.includes(code) && name) updated[code] = name;
    }
    if (codes.some((code) => updated[code] !== names[code]))
      save({ codes, names: updated });
  }, [save]);

  function changeSelection(next: Selection) {
    save(next);
    markReviewedRequestEdited();
    const previous = latestOrder.current;
    if (previous?.active) saveConfirmed({ ...previous, active: false });
  }

  return {
    ...selection,
    lastOrder,
    reviewedRequest,
    setReviewedRequest,
    markConfirmed,
    rememberNames,
    storageError,
    accepting: config.data?.accepting === true,
    checkingConfig: config.isPending,
    configError: config.isError,
    reloadConfig: config.refetch,
    add(code: string, name?: string | null) {
      const { codes, names } = current.current;
      if (codes.includes(code)) {
        if (name) rememberNames([{ code, name }]);
        return true;
      }
      if (codes.length >= OrderItemLimit) return false;
      changeSelection({
        codes: [...codes, code],
        names: name ? { ...names, [code]: name } : names,
      });
      return true;
    },
    remove(removed: readonly string[]) {
      const { codes, names } = current.current;
      const remaining = codes.filter((code) => !removed.includes(code));
      if (remaining.length === codes.length) return;
      changeSelection({
        codes: remaining,
        names: Object.fromEntries(remaining.flatMap((code) => names[code] ? [[code, names[code]]] : [])),
      });
    },
  };
}
