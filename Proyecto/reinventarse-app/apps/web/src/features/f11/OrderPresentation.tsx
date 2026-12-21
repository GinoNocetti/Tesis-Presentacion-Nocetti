import { useRef, useState } from "react";
import type { OrderMailState, OrderStatus } from "@reinventarse/contracts";
import { formatOrderDateTime } from "@reinventarse/contracts";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { useFeedback } from "../../shared/ui/Feedback.js";

export const orderStatusLabels: Record<OrderStatus, string> = {
  pending: "Pendiente",
  completed: "Concretado",
  partially_completed: "Concretado parcialmente",
  discarded: "Descartado",
  expired: "Vencido",
};

export function OrderDate({ value }: { readonly value: string }) {
  return <time dateTime={value}>{formatOrderDateTime(new Date(value))}</time>;
}

export function OrderBadge({ status }: { readonly status: OrderStatus }) {
  return (
    <span className="order-badge" data-status={status}>
      {orderStatusLabels[status]}
    </span>
  );
}

export const visitorMailStatus: Record<
  OrderMailState,
  { title: string; text: string }
> = {
  accepted: {
    title: "Correo de confirmación enviado",
    text: "El servicio aceptó el mensaje. Si todavía no lo ves, podés usar el código de arriba.",
  },
  pending: {
    title: "Correo en camino",
    text: "El envío sigue pendiente. Ya podés guardar el código del pedido.",
  },
  failed: {
    title: "El correo no pudo enviarse",
    text: "Tu pedido quedó registrado. Guardá el código para presentarlo en el local.",
  },
  uncertain: {
    title: "Correo sin confirmar",
    text: "El pedido quedó registrado. Guardá el código si el mensaje no aparece en tu bandeja.",
  },
};

export function CopyOrderCode({ code }: { readonly code: string }) {
  const { notify } = useFeedback();
  const [manualCopy, setManualCopy] = useState(false);
  const manual = useRef<HTMLInputElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setManualCopy(false);
      notify({
        kind: "info",
        title: "Código copiado",
        message: "Ya podés guardarlo o compartirlo.",
        recentOnly: true,
        dismissible: false,
      });
    } catch {
      setManualCopy(true);
      requestAnimationFrame(() => manual.current?.select());
    }
  }
  return (
    <>
      <button
        className="shop-order-button shop-order-button--info"
        type="button"
        aria-label={`Copiar código ${code}`}
        onClick={() => void copy()}
      >
        <AdministrativeIconView name="copy" /> Copiar código
      </button>
      {manualCopy && (
        <label className="shop-order-manual-copy">
          Copiá el código
          <input
            ref={manual}
            readOnly
            value={code}
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      )}
    </>
  );
}
