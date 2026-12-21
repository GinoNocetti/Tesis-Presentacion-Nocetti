import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import type {
  PrepareWithdrawal,
  ResolveWithdrawal,
  Withdrawal,
} from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { ClearFieldButton } from "../../shared/ui/ClearFieldButton.js";
import { ConfirmDialog, useFeedback } from "../../shared/ui/Feedback.js";
import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { FormField } from "../../shared/ui/FormField.js";
import {
  ars,
  decimalInput,
  isDecimalAmountDraft,
  methodLabel,
  post,
  QueryFeedback,
} from "../f05/shared.js";

import { WithdrawalDetails, withdrawalStatus } from "./WithdrawalDetails.js";
import { WithdrawalHistory } from "./WithdrawalHistory.js";

export function WithdrawalPanel({
  supplierId,
  csrf,
  isSocia,
  intentId,
  children,
  onOpenCredit,
  onConsultWithdrawal,
  onShowWithdrawalResult,
}: {
  readonly supplierId?: string | null;
  readonly intentId?: string | null;
  readonly csrf: string;
  readonly isSocia: boolean;
  readonly children?: ReactNode;
  readonly onOpenCredit?: (id: string, account: string) => void;
  readonly onConsultWithdrawal: (id: string) => void;
  readonly onShowWithdrawalResult: (id: string) => void;
}) {
  const [text, setText] = useState("");
  const [method, setMethod] = useState<PrepareWithdrawal["method"]>("cash");
  const selected = intentId ?? null;
  const [fresh, setFresh] = useState<{ id: string; until: string } | null>(
    null,
  );
  const [confirm, setConfirm] = useState<
    "prepare" | ResolveWithdrawal["decision"] | null
  >(null);
  const [note, setNote] = useState("");
  const cancelConfirmation = useCallback(() => setConfirm(null), []);
  const [issue, setIssue] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [, setParams] = useSearchParams();
  const cache = useQueryClient();
  const { notify } = useFeedback();
  const base = `/api/v1/supplier-accounts/${supplierId}/withdrawals`;
  const active = useQuery({
    queryKey: ["withdrawals", "active", supplierId],
    enabled: Boolean(supplierId),
    queryFn: ({ signal }) =>
      requestJson<{ intent: Withdrawal | null }>(`${base}/active`, { signal }),
  });
  const record = useQuery({
    queryKey: ["withdrawals", "detail", selected, "payout"],
    enabled: Boolean(selected),
    queryFn: ({ signal }) =>
      requestJson<Withdrawal>(`/api/v1/withdrawals/${selected}`, { signal }),
    refetchInterval: selected ? 6000 : false,
  });
  const withdrawal = selected ? record.data : active.data?.intent;
  const settled =
    withdrawal?.status === "confirmed" || withdrawal?.status === "cancelled"
      ? withdrawal
      : null;

  function selectWithdrawal(id: string) {
    setParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        params.set("retiro", id);
        return params;
      },
      { replace: true },
    );
  }

  useEffect(() => {
    if (selected) heading.current?.focus();
  }, [selected]);

  useEffect(() => {
    if (!selected || !settled) return;
    cache.setQueryData<{ intent: Withdrawal | null }>(
      ["withdrawals", "active", supplierId],
      (current) =>
        current?.intent?.id === settled.id ? { intent: null } : current,
    );
    for (const key of ["supplier-accounts", "cash", "sales"])
      void cache.invalidateQueries({ queryKey: [key] });
    onShowWithdrawalResult(settled.id);
  }, [cache, onShowWithdrawalResult, selected, settled, supplierId]);

  const mayDeliver =
    withdrawal?.status === "protected" &&
    !record.isError &&
    fresh?.id === withdrawal.id;
  const amount = decimalInput(text);
  const valid = amount !== null && amount !== "0.00";

  async function refreshStatus() {
    setFresh(null);
    const result = await (selected ? record.refetch() : active.refetch());
    if (result.isSuccess) setIssue(null);
    notify({
      kind: result.isSuccess ? "success" : "error",
      title: result.isSuccess
        ? "Estado del retiro consultado"
        : "No se pudo consultar el retiro",
      message: result.isSuccess
        ? "La información del retiro está actualizada."
        : "Reintentá la consulta antes de entregar dinero.",
      dedupeKey: "withdrawal-status",
    });
  }

  useEffect(() => {
    if (!fresh) return;
    const timer = window.setTimeout(
      () => setFresh(null),
      Math.max(0, Date.parse(fresh.until) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [fresh]);

  const mutation = useMutation({
    mutationFn: (action: NonNullable<typeof confirm>) => {
      const key = crypto.randomUUID();
      return action === "prepare"
        ? post<Withdrawal>(base, csrf, { amount, method }, key)
        : post<Withdrawal>(
            `/api/v1/withdrawals/${withdrawal?.id}/resolution`,
            csrf,
            { decision: action, ...(note.trim() ? { note: note.trim() } : {}) },
            key,
          );
    },
    onSuccess: (data, action) => {
      cache.setQueryData(["withdrawals", "detail", data.id, "payout"], data);
      if (supplierId === data.supplierId) {
        cache.setQueryData<{ intent: Withdrawal | null }>(
          ["withdrawals", "active", supplierId],
          (current) => {
            if (current?.intent && current.intent.id !== data.id) return current;
            return {
              intent:
                data.status === "protected" || data.status === "uncertain"
                  ? data
                  : null,
            };
          },
        );
      }
      if (data.status === "protected") selectWithdrawal(data.id);
      else onShowWithdrawalResult(data.id);
      setFresh(
        action === "prepare" && data.mayDeliver
          ? { id: data.id, until: data.deliveryUntil }
          : null,
      );
      setIssue(null);
      setText("");
      setNote("");
      if (data.status === "confirmed" || data.status === "cancelled")
        notify({
          kind: "success",
          title:
            data.status === "confirmed"
              ? "Entrega registrada"
              : "Cancelación registrada",
          message: `Referencia ${data.id.slice(0, 8)}`,
        });
      for (const key of ["withdrawals", "supplier-accounts", "cash", "sales"])
        void cache.invalidateQueries({ queryKey: [key] });
    },
    onError: (error) => {
      setFresh(null);
      setIssue(error.message);
      void active.refetch();
      if (selected) void record.refetch();
    },
  });
  const open =
    withdrawal?.status === "protected" || withdrawal?.status === "uncertain";
  const canResolve = withdrawal?.status !== "uncertain" || isSocia;
  const showingOperation = Boolean(open || (selected && !settled));
  const operation = (
    <section
      className="surface-card account-card economic-panel account-withdrawal-operation"
      aria-label="Retiro de saldo"
    >
      <div className="account-withdrawal-heading">
        <h2 ref={heading} tabIndex={-1}>
          {open && withdrawal
            ? withdrawalStatus[withdrawal.status]
            : showingOperation
              ? "Retiro de saldo"
              : "Preparar retiro"}
        </h2>
        {open && (
          <button
            className="button button--quiet"
            type="button"
            disabled={mutation.isPending}
            onClick={() => void refreshStatus()}
          >
            Consultar estado del retiro
          </button>
        )}
      </div>
      {selected && !settled ? (
        <QueryFeedback query={record} />
      ) : (
        <QueryFeedback query={active} />
      )}
      {issue && (
        <p className="message message--error" role="alert">
          {issue} Consultá el estado antes de entregar dinero.
        </p>
      )}
      {open && withdrawal ? (
        <>
          <WithdrawalDetails
            withdrawal={withdrawal}
            featured
            {...(onOpenCredit ? { onOpenCredit } : {})}
          />
          <p
            className="account-callout"
            data-withdrawal-notice={withdrawal.status}
          >
            {mayDeliver
              ? "Protección confirmada. Si todavía no entregaste dinero, verificá que el medio y el importe coincidan antes de hacerlo."
              : "Verificá qué pasó con la entrega. Si ya entregaste dinero, no lo entregues otra vez."}
          </p>
          {canResolve ? (
            <>
              {withdrawal.status === "uncertain" && (
                <FormField
                  id="withdrawal-review-note"
                  label="Qué verificaste"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  maxLength={240}
                >
                  {note && (
                    <ClearFieldButton
                      controlId="withdrawal-review-note"
                      label="Limpiar verificación"
                      onClear={() => setNote("")}
                    />
                  )}
                </FormField>
              )}
              <div
                className="account-delivery-actions"
                data-review={withdrawal.status === "uncertain" || undefined}
                role="group"
                aria-label="Resolver la entrega de dinero"
              >
                <button
                  className="button"
                  type="button"
                  disabled={
                    mutation.isPending ||
                    (withdrawal.status === "uncertain" && !note.trim())
                  }
                  onClick={() => setConfirm("delivered")}
                >
                  Confirmar dinero ya entregado
                </button>
                <button
                  className="button button--quiet"
                  type="button"
                  disabled={
                    mutation.isPending ||
                    (withdrawal.status === "uncertain" && !note.trim())
                  }
                  onClick={() => setConfirm("not-delivered")}
                >
                  Cancelar con certeza de no entrega
                </button>
                {withdrawal.status === "protected" && (
                  <button
                    className="button button--quiet account-uncertain"
                    type="button"
                    disabled={mutation.isPending}
                    onClick={() => setConfirm("uncertain")}
                  >
                    Marcar entrega incierta
                  </button>
                )}
              </div>
            </>
          ) : (
            <p>
              Pedí a una Socia que revise el hecho. El saldo sigue protegido.
            </p>
          )}
        </>
      ) : (
        supplierId &&
        !selected &&
        active.isSuccess && (
          <>
            <div className="account-field-grid">
              <FormField
                id="withdrawal-amount"
                label="Importe del retiro"
                inputMode="decimal"
                value={text}
                onChange={(event) => {
                  const { value } = event.currentTarget;
                  if (isDecimalAmountDraft(value)) setText(value);
                }}
              >
                {text && (
                  <ClearFieldButton
                    controlId="withdrawal-amount"
                    label="Limpiar importe del retiro"
                    onClear={() => setText("")}
                  />
                )}
              </FormField>
              <div className="form-field">
                <label htmlFor="withdrawal-method">Medio de entrega</label>
                <FilterDropdown
                  id="withdrawal-method"
                  value={method}
                  onChange={(event) =>
                    setMethod(event.target.value as PrepareWithdrawal["method"])
                  }
                >
                  <option value="cash">Efectivo</option>
                  <option value="transfer">Transferencia</option>
                </FilterDropdown>
              </div>
            </div>
            <div className="account-prepare-actions">
              {valid && (
                <p className="account-callout">
                  <strong>Importe a entregar</strong> · {ars(amount)} ·{" "}
                  {methodLabel(method)}
                </p>
              )}
              <button
                className="button"
                type="button"
                disabled={!valid || mutation.isPending}
                onClick={() => setConfirm("prepare")}
              >
                Proteger retiro
              </button>
            </div>
          </>
        )
      )}
    </section>
  );
  return (
    <>
      {showingOperation && operation}
      {children}
      {!showingOperation && operation}
      <ConfirmDialog
        request={
          confirm
            ? {
                actionsLayout: "columns",
                title:
                  confirm === "prepare"
                    ? "Proteger el retiro"
                    : "Resolver el retiro",
                message:
                  confirm === "prepare"
                    ? "Comprobá el importe y el medio. Esperá la protección confirmada antes de entregar dinero."
                    : confirm === "delivered"
                      ? "Confirmá solo si el dinero ya fue entregado. Se registrarán el débito y el egreso."
                      : confirm === "not-delivered"
                        ? "Cancelá solo si comprobaste que no se entregó dinero."
                        : "La cuenta seguirá protegida hasta que una Socia pueda comprobar qué ocurrió.",
                confirmLabel:
                  confirm === "prepare"
                    ? "Proteger retiro"
                    : "Confirmar decisión",
                onConfirm: () => {
                  mutation.mutate(confirm);
                  setConfirm(null);
                },
              }
            : null
        }
        onCancel={cancelConfirmation}
      />
      {supplierId && (
        <WithdrawalHistory
          supplierId={supplierId}
          onConsult={onConsultWithdrawal}
        />
      )}
    </>
  );
}
