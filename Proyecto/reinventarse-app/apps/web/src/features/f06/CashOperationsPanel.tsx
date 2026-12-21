import { useCallback, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CashOperationResult,
  CashPartners,
  DirectCash,
  StaffCapability,
} from "@reinventarse/contracts";
import { ApiClientError, requestJson } from "../../shared/api-client.js";
import { FormField } from "../../shared/ui/FormField.js";
import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { EditDialog } from "../../shared/ui/AdministrativeUi.js";
import { ConfirmDialog, useFeedback } from "../../shared/ui/Feedback.js";
import {
  ars,
  decimalInput,
  isDecimalAmountDraft,
  methodLabel,
  post,
  QueryFeedback,
} from "../f05/shared.js";

import { cashKinds } from "./cash-presentation.js";
export const cashPermissions = {
  expense: "cash.expense.manage",
  contribution: "cash.contribution.manage",
  "partner-payout": "cash.partnerPayout.manage",
  "internal-transfer": "cash.transfer.manage",
} as const satisfies Record<DirectCash["kind"], StaffCapability>;

type Attempt = { key: string; operation: DirectCash };
const url = "/api/v1/cash/operations";
export function CashOperationsPanel({
  actorId,
  csrf,
  kinds,
}: {
  readonly actorId: string;
  readonly csrf: string;
  readonly kinds: readonly DirectCash["kind"][];
}) {
  const storage = `reinventarse.cash-attempt.${actorId}`;
  const [attempt, setAttempt] = useState<Attempt | null>(() => {
    try {
      return JSON.parse(
        sessionStorage.getItem(storage) ?? "null",
      ) as Attempt | null;
    } catch {
      return null;
    }
  });
  const [kind, setKind] = useState<DirectCash["kind"]>(kinds[0] ?? "expense");
  const [open, setOpen] = useState(Boolean(attempt));
  const [text, setText] = useState("");
  const [method, setMethod] = useState<DirectCash["method"]>("cash");
  const [concept, setConcept] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [error, setError] = useState<string>();
  const { notify } = useFeedback();
  const [canResend, setCanResend] = useState(false);
  const [review, setReview] = useState<DirectCash | null>(null);
  const cancelReview = useCallback(() => setReview(null), []);
  const cache = useQueryClient();
  const related = kind === "contribution" || kind === "partner-payout";
  const partners = useQuery({
    queryKey: ["cash-partners"],
    enabled: open && related && !attempt,
    queryFn: () => requestJson<CashPartners>(`${url}/partners`),
  });
  function persist(next: Attempt | null) {
    setAttempt(next);
    try {
      if (next) sessionStorage.setItem(storage, JSON.stringify(next));
      else sessionStorage.removeItem(storage);
    } catch {
      /* Keep the current tab's attempt available. */
    }
  }
  const mutation = useMutation({
    mutationFn: ({ operation, key, check }: Attempt & { check: boolean }) =>
      check
        ? requestJson<CashOperationResult>(`${url}/attempt`, {
            headers: { "idempotency-key": key },
          })
        : post<CashOperationResult>(url, csrf, operation, key),
    onSuccess: (result) => {
      persist(null);
      setError(undefined);
      setCanResend(false);
      setText("");
      setConcept("");
      setOpen(false);
      notify({
        kind: "success",
        title: "Movimiento registrado.",
        message: `Referencia ${result.id.slice(0, 8)}`,
      });
      void cache.invalidateQueries({ queryKey: ["cash"] });
    },
    onError: (failure, variables) => {
      const absent =
        variables.check &&
        failure instanceof ApiClientError &&
        failure.code === "CASH_ATTEMPT_NOT_FOUND";
      setCanResend(absent);
      setError(failure.message);
      if (
        !variables.check &&
        failure instanceof ApiClientError &&
        ([400, 422].includes(failure.status) ||
          failure.code === "CASH_FUNDS_UNAVAILABLE")
      )
        persist(null);
    },
  });
  const amount = decimalInput(text);
  function prepare() {
    if (amount === null || amount === "0.00") return;
    const value = { amount, method };
    if (kind === "expense")
      setReview({ kind, ...value, concept: concept.trim() });
    else if (kind === "internal-transfer")
      setReview({
        kind,
        ...value,
        destination: method === "cash" ? "transfer" : "cash",
      });
    else setReview({ kind, ...value, partnerId });
  }
  return (
    <>
      <button
        className="button cash-register-trigger"
        type="button"
        aria-label="Registrar movimiento"
        onClick={() => setOpen(true)}
      >
        <span className="cash-toolbar-full-label">Registrar movimiento</span>
        <span className="cash-toolbar-short-label" aria-hidden="true">
          Registrar
        </span>
      </button>
      <EditDialog
        open={open}
        centered
        suspended={Boolean(review)}
        title="Registrar un movimiento"
        onRequestClose={() => {
          if (!mutation.isPending) setOpen(false);
        }}
      >
        <div className="economic-panel cash-register-form">
          {error && (
            <p className="message message--error" role="alert">
              {error}
            </p>
          )}
          {attempt ? (
            <>
              <p>
                Consultá el resultado antes de volver a registrar este
                movimiento. No repitas el pago ni el traslado.
              </p>
              <div className="economic-actions">
                <button
                  className="button"
                  type="button"
                  disabled={mutation.isPending}
                  onClick={() => mutation.mutate({ ...attempt, check: true })}
                >
                  Consultar resultado
                </button>
                {canResend && (
                  <button
                    className="button button--quiet"
                    type="button"
                    disabled={mutation.isPending}
                    onClick={() =>
                      mutation.mutate({ ...attempt, check: false })
                    }
                  >
                    Reenviar el mismo registro
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="cash-register-fields">
                <div className="form-field">
                  <label htmlFor="cash-kind">Tipo de movimiento</label>
                  <FilterDropdown
                    id="cash-kind"
                    data-dialog-initial-focus=""
                    value={kind}
                    onChange={(event) =>
                      setKind(event.target.value as DirectCash["kind"])
                    }
                  >
                    {kinds.map((option) => (
                      <option key={option} value={option}>
                        {cashKinds[option]}
                      </option>
                    ))}
                  </FilterDropdown>
                </div>
                <FormField
                  id="cash-operation-amount"
                  label="Importe"
                  inputMode="decimal"
                  value={text}
                  onClear={() => setText("")}
                  onChange={(event) => {
                    const { value } = event.currentTarget;
                    if (isDecimalAmountDraft(value)) setText(value);
                  }}
                />
                <div className="form-field">
                  <label htmlFor="cash-operation-method">
                    {kind === "internal-transfer" ? "Fondo de origen" : "Medio"}
                  </label>
                  <FilterDropdown
                    id="cash-operation-method"
                    value={method}
                    onChange={(event) =>
                      setMethod(event.target.value as DirectCash["method"])
                    }
                  >
                    <option value="cash">Efectivo</option>
                    <option value="transfer">Transferencia</option>
                  </FilterDropdown>
                </div>
                {kind === "internal-transfer" && (
                  <p>
                    Destino ·{" "}
                    {methodLabel(method === "cash" ? "transfer" : "cash")}
                  </p>
                )}
                {kind === "expense" && (
                  <FormField
                    id="cash-concept"
                    label="Concepto"
                    maxLength={240}
                    value={concept}
                    onClear={() => setConcept("")}
                    onChange={(event) => setConcept(event.target.value)}
                  />
                )}
                {related && (
                  <div className="form-field">
                    <label htmlFor="cash-partner">Socia</label>
                    <FilterDropdown
                      id="cash-partner"
                      value={partnerId}
                      onChange={(event) => setPartnerId(event.target.value)}
                    >
                      <option value="">Elegí una socia</option>
                      {partners.data?.items.map((partner) => (
                        <option key={partner.id} value={partner.id}>
                          {partner.name}
                        </option>
                      ))}
                    </FilterDropdown>
                    <QueryFeedback query={partners} />
                  </div>
                )}
              </div>
              <button
                className="button cash-review-trigger"
                type="button"
                disabled={
                  amount === null ||
                  amount === "0.00" ||
                  (kind === "expense" && !concept.trim()) ||
                  (related && !partnerId)
                }
                onClick={prepare}
              >
                Revisar movimiento
              </button>
            </>
          )}
        </div>
      </EditDialog>
      <ConfirmDialog
        request={
          review
            ? {
                title: cashKinds[review.kind],
                message: `${ars(review.amount)} · ${methodLabel(review.method)}. Confirmá el registro del movimiento ya realizado.`,
                confirmLabel: "Registrar movimiento",
                onConfirm: () => {
                  const next = { key: crypto.randomUUID(), operation: review };
                  setReview(null);
                  setError(undefined);
                  persist(next);
                  mutation.mutate({ ...next, check: false });
                },
              }
            : null
        }
        onCancel={cancelReview}
      />
    </>
  );
}
