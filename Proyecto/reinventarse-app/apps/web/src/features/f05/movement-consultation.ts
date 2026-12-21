import { useMemo } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import type { CreditOriginKind } from "@reinventarse/contracts";

export type MovementReference =
  | { readonly kind: "venta" | "retiro" | "caja"; readonly id: string }
  | { readonly kind: "credito"; readonly id: string; readonly account: string };

export const consultationTitles = {
  venta: "Detalle de venta",
  retiro: "Retiro de saldo",
  credito: "Detalle de crédito",
  caja: "Detalle de movimiento de Caja",
};

export function creditReferenceLabel(id: string, kind?: CreditOriginKind) {
  const name =
    kind === "sale"
      ? "Crédito por venta"
      : kind === "opening"
        ? "Crédito de arrastre"
        : "Crédito";
  return `${name} ${id.slice(0, 8)}`;
}

type ConsultationHistory = {
  readonly anchored: boolean;
  readonly trail: readonly MovementReference[];
};

const detailKeys = ["detalle", "referencia", "titular"];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function referenceFrom(params: URLSearchParams): MovementReference | null {
  const legacyCredit = !params.has("detalle") && params.get("credito");
  const legacySale = !params.has("detalle") && params.get("venta");
  const kind = legacyCredit
    ? "credito"
    : legacySale
      ? "venta"
      : params.get("detalle");
  const id = (
    legacyCredit ||
    legacySale ||
    params.get("referencia")
  )?.toLowerCase();
  if (!id || !uuid.test(id)) return null;
  if (kind === "venta" || kind === "retiro" || kind === "caja")
    return { kind, id };
  const account = (
    params.get("titular") ?? params.get("cuenta")
  )?.toLowerCase();
  return kind === "credito" && account && uuid.test(account)
    ? { kind, id, account }
    : null;
}

export const referenceKey = (ref: MovementReference) =>
  `${ref.kind}:${ref.kind === "credito" ? ref.account : ""}:${ref.id}`;

export function useMovementConsultation() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const [params, setParams] = useSearchParams();
  const detail = useMemo(() => referenceFrom(params), [params]);
  const history = (
    state as { movementConsultation?: ConsultationHistory } | null
  )?.movementConsultation;
  const trail = history?.trail ?? [];

  function open(
    next: MovementReference,
    { replaceWithdrawalIntent = false } = {},
  ) {
    const replace = replaceWithdrawalIntent && params.has("retiro");
    if (!replace && detail && referenceKey(next) === referenceKey(detail))
      return;
    const parentIndex = trail.findIndex(
      (entry) => referenceKey(entry) === referenceKey(next),
    );
    if (!replace && parentIndex >= 0) {
      void navigate(parentIndex - trail.length);
      return;
    }
    const changed = new URLSearchParams(params);
    if (replace) changed.delete("retiro");
    changed.set("detalle", next.kind);
    changed.set("referencia", next.id);
    changed.delete("titular");
    if (next.kind === "credito") changed.set("titular", next.account);
    setParams(changed, {
      replace,
      preventScrollReset: true,
      state: {
        movementConsultation: {
          anchored:
            !replace &&
            (detail ? Boolean(history?.anchored) : !params.has("detalle")),
          trail: !replace && detail ? [...trail, detail] : [],
        } satisfies ConsultationHistory,
      },
    });
  }

  function close() {
    if (history?.anchored) {
      void navigate(-1 - trail.length);
      return;
    }
    const changed = new URLSearchParams(params);
    detailKeys.forEach((key) => changed.delete(key));
    if (changed.has("credito")) {
      changed.delete("credito");
      changed.set("vista", "rendicion");
    }
    if (changed.has("venta")) {
      changed.delete("venta");
      changed.set("vista", "historial");
    }
    setParams(changed, { replace: true, preventScrollReset: true });
  }

  return {
    visible:
      params.has("detalle") || params.has("credito") || params.has("venta"),
    detail,
    previous: trail.at(-1),
    open,
    close,
    back: () => void navigate(-1),
  };
}
