import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { discountInCents } from "@reinventarse/contracts";
import type {
  ConfirmCorrection,
  Correction,
  CorrectionPreview,
  CorrectionResult,
  Tariff,
} from "@reinventarse/contracts";
import { ApiClientError, requestJson } from "../../shared/api-client.js";
import { useFeedback } from "../../shared/ui/Feedback.js";
import { FormField } from "../../shared/ui/FormField.js";
import { ClearFieldButton } from "../../shared/ui/ClearFieldButton.js";
import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { formatArgentineMoney } from "../../shared/ui/format-display.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import {
  useBackdropDismiss,
  useDialogPresence,
} from "../../shared/ui/dialog-motion.js";
import {
  SuggestedAccountPicker,
  decimalInput,
  isDecimalAmountDraft,
  post,
} from "../f05/shared.js";
import { CorrectionComparison } from "./CorrectionComparison.js";
import { useSession } from "../security/session-context.js";
import "./correction-dialog.css";

type Target = {
  kind: Correction["kind"];
  id: string;
  amount?: string;
  discountBps?: number;
  method?: "cash" | "transfer";
  supplierId?: string;
  supplierName?: string;
};
type Attempt = { key: string; command: ConfirmCorrection };
const base = "/api/v1/corrections";
const tariffMoney = (priceCents: bigint) =>
  formatArgentineMoney(`${priceCents / 100n}.${String(priceCents % 100n).padStart(2, "0")}`);
const titles = {
  void: "Anular venta registrada por error",
  price: "Rectificar precio",
  exchange: "Registrar cambio de prenda",
  opening: "Rectificar arrastre",
  withdrawal: "Rectificar retiro registrado",
  cash: "Rectificar movimiento",
};

export function CorrectionPanel({
  target,
  csrf,
  allowed = true,
}: {
  readonly target: Target;
  readonly csrf: string;
  readonly allowed?: boolean;
}) {
  const id = useId();
  const cache = useQueryClient();
  const { notify } = useFeedback();
  const { session } = useSession();
  const storage = `reinventarse.f07.${session?.actor.id}.${target.kind}.${target.id}`;
  const [attempt, setAttempt] = useState<Attempt | null>(() => {
    try {
      return JSON.parse(
        sessionStorage.getItem(storage) ?? "null",
      ) as Attempt | null;
    } catch {
      return null;
    }
  });
  const [prepared, setPrepared] = useState<{
    input: Correction;
    preview: CorrectionPreview;
  } | null>(null);
  const [open, setOpen] = useState(Boolean(attempt));
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const reviewButtonRef = useRef<HTMLButtonElement>(null);
  const editingButtonRef = useRef<HTMLButtonElement>(null);
  const confirming = useRef(false);
  const [issue, setIssue] = useState("");
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [checked, setChecked] = useState(false);
  const [buyer, setBuyer] = useState<{ id: string; name: string }>();
  const [amountDraft, setAmountDraft] = useState<string>();
  const [cashConcept, setCashConcept] = useState("");
  const [reasonDraft, setReasonDraft] = useState("");
  const [referenceDraft, setReferenceDraft] = useState("");
  const [tariffLabel, setTariffLabel] = useState("");

  const kind = target.kind;
  const enteredAmount = amountDraft ?? target.amount ?? "";
  const tariffs = useQuery({
    queryKey: ["f03", "tariffs"],
    queryFn: ({ signal }) => requestJson<Tariff[]>("/api/v1/pricing/tariffs", { signal }),
    enabled: open && kind === "price",
  });
  const tariff = tariffs.isError ? undefined : tariffs.data?.find(({ label }) => label === tariffLabel);
  const discount = target.discountBps ?? 0;
  const newPrice = tariff ? BigInt(tariff.priceCents) - discountInCents(BigInt(tariff.priceCents), discount) : null;
  const resetOnExit = useRef(false);
  const { rendered, phase, closing } = useDialogPresence(
    open ? true : null,
    () => {
      dialogRef.current?.close();
      triggerRef.current?.focus({ preventScroll: true });
      if (!resetOnExit.current) return;
      resetOnExit.current = false;
      setDirty(false);
      setDiscard(false);
      setConfirm(false);
      setPrepared(null);
      setBuyer(undefined);
      setAmountDraft(undefined);
      setCashConcept("");
      setReasonDraft("");
      setReferenceDraft("");
      setTariffLabel("");
      setIssue("");
    },
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>("form input")?.focus();
    }
  }, [open]);

  function closeDialog() {
    resetOnExit.current = true;
    setOpen(false);
  }

  function markEdited() {
    setDirty(true);
    setPrepared(null);
  }

  function clearReference() {
    setReferenceDraft("");
    markEdited();
  }

  function requestClose() {
    if (closing || pending || confirming.current) return;
    if (attempt) {
      setOpen(false);
      return;
    }
    if (confirm) {
      returnToReview();
      return;
    }
    if (dirty && !discard) {
      setDiscard(true);
      return;
    }
    if (discard) {
      returnToEditing();
      return;
    }
    closeDialog();
  }

  function returnToReview() {
    setConfirm(false);
    requestAnimationFrame(() => reviewButtonRef.current?.focus());
  }

  function returnToEditing() {
    setDiscard(false);
    requestAnimationFrame(() => editingButtonRef.current?.focus());
  }

  function keep(value: Attempt | null) {
    setAttempt(value);
    try {
      if (value) sessionStorage.setItem(storage, JSON.stringify(value));
      else sessionStorage.removeItem(storage);
    } catch {
      /* The current tab can still recover from memory. */
    }
  }

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const field = (name: string) => String(fields.get(name) ?? "").trim();
    const method = field("method") === "transfer" ? "transfer" : "cash";
    const amount = decimalInput(field("amount"));
    const reason = field("reason");
    let input: Correction;
    if (kind === "void")
      input = {
        kind,
        saleId: target.id,
        reason,
        ...(field("duplicate") ? { duplicateOf: field("duplicate") } : {}),
      };
    else if (kind === "exchange") {
      if (!fields.has("inspected")) {
        setIssue("Confirmá que revisaste la prenda devuelta.");
        return;
      }
      input = {
        kind,
        lineId: target.id,
        reason,
        code: field("code"),
        inspected: true,
        method,
      };
    } else if (kind === "price") {
      if (!tariff) {
        setIssue("Elegí una tarifa vigente.");
        return;
      }
      input = { kind, lineId: target.id, reason, tariffLabel: tariff.label };
    } else {
      if (amount === null) {
        setIssue("Ingresá un importe válido.");
        return;
      }
      if (kind === "opening")
        input = {
          kind,
          originId: target.id,
          reason,
          amount,
          source: field("source"),
        };
      else if (kind === "withdrawal") {
        const supplierId = buyer?.id ?? target.supplierId;
        if (!supplierId) {
          setIssue("Seleccioná la proveedora correspondiente al retiro real.");
          return;
        }
        input = {
          kind,
          withdrawalId: target.id,
          reason,
          supplierId,
          amount,
          method,
        };
      } else
        input = {
          kind,
          movementId: target.id,
          reason,
          amount,
          method,
          ...(field("concept") ? { concept: field("concept") } : {}),
        };
    }
    setIssue("");
    setPrepared(null);
    setPending(true);
    try {
      const preview = await post<CorrectionPreview>(
        `${base}/preview`,
        csrf,
        input,
      );
      setPrepared({ input, preview });
    } catch (error) {
      setIssue((error as Error).message);
    } finally {
      setPending(false);
    }
  }

  async function commit(value: Attempt, lookup = false) {
    if (confirming.current) return;
    confirming.current = true;
    setConfirm(false);
    setIssue("");
    setPending(true);
    setChecked(false);
    keep(value);
    try {
      const saved = lookup
        ? await requestJson<CorrectionResult>(`${base}/attempt?kind=${kind}`, {
            headers: { "idempotency-key": value.key },
          })
        : await post<CorrectionResult>(base, csrf, value.command, value.key);
      if (!saved?.id) throw new Error("No se pudo verificar el resultado.");
      keep(null);
      closeDialog();
      notify({
        kind: "success",
        title: "Operación registrada",
        message: `Referencia ${saved.id.slice(0, 8)}`,
      });
      for (const queryKey of [
        "management-home",
        "sales",
        "cash",
        "withdrawals",
        "supplier-accounts",
        "corrections",
      ])
        void cache.invalidateQueries({ queryKey: [queryKey] });
    } catch (error) {
      if (
        error instanceof ApiClientError &&
        error.status >= 400 &&
        error.status < 500
      ) {
        if (lookup) setChecked(error.code === "CORRECTION_ATTEMPT_NOT_FOUND");
        else {
          keep(null);
          setPrepared(null);
        }
      }
      setIssue((error as Error).message);
    } finally {
      confirming.current = false;
      setPending(false);
    }
  }

  const backdropDismiss = useBackdropDismiss<HTMLDialogElement>(
    requestClose,
    open && !closing,
    true,
  );
  if (!allowed && !attempt && !rendered) return null;

  const cancelButton = (
    <button
      className="button button--quiet"
      type="button"
      disabled={pending}
      onClick={requestClose}
    >
      {attempt ? "Cerrar y consultar luego" : "Cancelar"}
    </button>
  );
  const reasonLabel =
    kind === "exchange"
      ? "Motivo del cambio"
      : kind === "void"
        ? "Motivo de la anulación"
        : "Motivo de la rectificación";
  const reasonHint =
    "Explicá qué dato estaba incorrecto y por qué corresponde corregirlo.";

  return (
    <>
      <button
        ref={triggerRef}
        className="button button--quiet"
        type="button"
        onClick={() => setOpen(true)}
      >
        {attempt ? "Recuperar corrección" : titles[kind]}
      </button>
      <dialog
        className="confirm-dialog correction-dialog correction-dialog--update correction-dialog--paired-actions dialog-motion"
        data-dialog-phase={rendered ? phase : undefined}
        inert={closing}
        ref={dialogRef}
        aria-labelledby={`${id}-title`}
        {...backdropDismiss}
        onCancel={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          requestClose();
        }}
      >
        <header className="correction-header">
          <h2 id={`${id}-title`}>{titles[kind]}</h2>
          <button
            className="icon-action dialog-close"
            type="button"
            aria-label="Cerrar formulario"
            disabled={pending}
            onClick={requestClose}
          >
            <AdministrativeIconView name="close" />
          </button>
        </header>
        <div className="correction-scroll">
          {issue && (
            <p role="alert" className="message message--error">
              {issue}
            </p>
          )}
          <div hidden={discard || confirm || Boolean(attempt)}>
            {rendered && (
              <form
                className="economic-panel"
                autoComplete="off"
                onSubmit={(event) => void review(event)}
                onChange={markEdited}
              >
                <fieldset
                  className="correction-fields economic-panel"
                  disabled={pending}
                >
                  {kind === "withdrawal" && (
                    <div className="correction-withdrawal-account">
                      {buyer ? (
                        <>
                          <p className="correction-selected-supplier">
                            <AdministrativeIconView name="check" /> {buyer.name}
                          </p>
                          <div className="economic-actions">
                            {target.supplierName && target.supplierId !== buyer.id && (
                              <p>Proveedora original · {target.supplierName}</p>
                            )}
                            <button
                              className="button button--quiet button--small"
                              type="button"
                              onClick={() => {
                                setBuyer(undefined);
                                setDirty(true);
                                setPrepared(null);
                                requestAnimationFrame(() =>
                                  document
                                    .getElementById(`${id}-supplier`)
                                    ?.focus(),
                                );
                              }}
                            >
                              Mantener proveedora original
                            </button>
                          </div>
                        </>
                      ) : (
                        <SuggestedAccountPicker
                          id={`${id}-supplier`}
                          clearable
                          onChoose={(account) => {
                            if (!account) return;
                            setBuyer(account);
                            setDirty(true);
                            setPrepared(null);
                            requestAnimationFrame(() =>
                              document.getElementById(`${id}-amount`)?.focus(),
                            );
                          }}
                        />
                      )}
                    </div>
                  )}
                  {kind === "price" && (
                    <>
                      <label className="form-field">
                        <span>Tarifa correcta *</span>
                        <FilterDropdown
                          value={tariffLabel}
                          required
                          disabled={tariffs.isPending || tariffs.isError || !tariffs.data?.length}
                          onChange={(event) => setTariffLabel(event.currentTarget.value)}
                        >
                          <option value="">{tariffs.isPending ? "Cargando tarifas…" : "Elegí una tarifa"}</option>
                          {tariffs.data?.map(({ label, priceCents }) => (
                            <option key={label} value={label}>{label} · {tariffMoney(BigInt(priceCents))}</option>
                          ))}
                        </FilterDropdown>
                      </label>
                      {tariffs.isError ? (
                        <button type="button" className="button button--quiet" onClick={() => void tariffs.refetch()}>
                          Reintentar consulta de tarifas
                        </button>
                      ) : tariffs.data?.length === 0 ? <p role="status">No hay tarifas vigentes.</p> : null}
                      <dl className="economic-figures correction-price-comparison" aria-live="polite">
                        <div><dt>Precio de la venta</dt><dd>{target.amount ? formatArgentineMoney(target.amount) : "—"}</dd></div>
                        <div><dt>Nuevo importe</dt><dd>{newPrice === null ? "—" : tariffMoney(newPrice)}</dd></div>
                      </dl>
                      {discount > 0 && <p className="form-field__hint">Se conserva el {discount / 100} % de descuento registrado en la venta.</p>}
                    </>
                  )}
                  {kind !== "void" && kind !== "exchange" && kind !== "price" && (
                    <FormField
                      id={`${id}-amount`}
                      name="amount"
                      label="Importe correcto"
                      inputMode="decimal"
                      value={enteredAmount}
                      onChange={(event) => {
                        const { value } = event.currentTarget;
                        if (isDecimalAmountDraft(value)) setAmountDraft(value);
                      }}
                      {...(kind === "withdrawal"
                        ? {
                            hint: "Rectificá el registro de la entrega ya realizada.",
                          }
                        : {})}
                      required
                    >
                      {enteredAmount && (
                        <ClearFieldButton
                          controlId={`${id}-amount`}
                          label="Limpiar importe correcto"
                          onClear={() => {
                            setAmountDraft("");
                            markEdited();
                          }}
                        />
                      )}
                    </FormField>
                  )}
                  {kind === "void" && (
                    <FormField
                      id={`${id}-duplicate`}
                      name="duplicate"
                      label="Venta real vinculada (solo si fue un duplicado)"
                      maxLength={36}
                      value={referenceDraft}
                      onChange={(event) => setReferenceDraft(event.currentTarget.value)}
                    >
                      {referenceDraft && (
                        <ClearFieldButton
                          controlId={`${id}-duplicate`}
                          label="Limpiar venta vinculada"
                          onClear={clearReference}
                        />
                      )}
                    </FormField>
                  )}
                  {kind === "exchange" && (
                    <>
                      <FormField
                        id={`${id}-item`}
                        name="code"
                        label="Código de la prenda de reemplazo"
                        inputMode="numeric"
                        pattern="[1-9][0-9]{0,18}"
                        required
                        value={referenceDraft}
                        onChange={(event) => setReferenceDraft(event.currentTarget.value)}
                      >
                        {referenceDraft && (
                          <ClearFieldButton
                            controlId={`${id}-item`}
                            label="Limpiar código de la prenda de reemplazo"
                            onClear={clearReference}
                          />
                        )}
                      </FormField>
                      <label className="correction-inspection">
                        <input type="checkbox" name="inspected" required />{" "}
                        Confirmo que revisé físicamente la prenda devuelta y que
                        está en condiciones para volver a venderse.
                      </label>
                    </>
                  )}
                  {kind === "opening" && (
                    <FormField
                      id={`${id}-source`}
                      name="source"
                      label="Referencia de la fuente del arrastre"
                      maxLength={96}
                      required
                      value={referenceDraft}
                      onChange={(event) => setReferenceDraft(event.currentTarget.value)}
                    >
                      {referenceDraft && (
                        <ClearFieldButton
                          controlId={`${id}-source`}
                          label="Limpiar referencia de la fuente"
                          onClear={clearReference}
                        />
                      )}
                    </FormField>
                  )}
                  {(kind === "exchange" ||
                    kind === "cash" ||
                    kind === "withdrawal") && (
                    <div className="form-field">
                      <label htmlFor={`${id}-method`}>
                        {kind === "exchange"
                          ? "Medio si corresponde un cobro adicional"
                          : "Medio correcto"}
                      </label>
                      <FilterDropdown
                        id={`${id}-method`}
                        name="method"
                        defaultValue={target.method ?? "cash"}
                      >
                        <option value="cash">Efectivo</option>
                        <option value="transfer">Transferencia</option>
                      </FilterDropdown>
                    </div>
                  )}
                  {kind === "cash" && (
                    <FormField
                      id={`${id}-concept`}
                      name="concept"
                      label="Descripción del gasto (opcional)"
                      hint="Dejá este campo vacío si la descripción original sigue siendo correcta."
                      maxLength={240}
                      value={cashConcept}
                      onChange={(event) => setCashConcept(event.currentTarget.value)}
                    >
                      {cashConcept && (
                        <ClearFieldButton
                          controlId={`${id}-concept`}
                          label="Limpiar descripción del gasto"
                          onClear={() => {
                            setCashConcept("");
                            markEdited();
                          }}
                        />
                      )}
                    </FormField>
                  )}
                  <div className="form-field">
                    <label htmlFor={`${id}-reason`}>
                      {reasonLabel} <span aria-hidden="true">*</span>
                    </label>
                    <textarea
                      id={`${id}-reason`}
                      name="reason"
                      aria-describedby={`${id}-reason-hint`}
                      maxLength={500}
                      rows={3}
                      required
                      value={reasonDraft}
                      onChange={(event) => setReasonDraft(event.currentTarget.value)}
                    />
                    {reasonDraft && (
                      <ClearFieldButton
                        controlId={`${id}-reason`}
                        label={`Limpiar ${reasonLabel.toLowerCase()}`}
                        onClear={() => {
                          setReasonDraft("");
                          markEdited();
                        }}
                      />
                    )}
                    <p id={`${id}-reason-hint`} className="form-field__hint">
                      {reasonHint}
                    </p>
                  </div>
                  <div className="correction-actions">
                    {cancelButton}
                    <button
                      ref={editingButtonRef}
                      className="button"
                      type="submit"
                      disabled={pending}
                    >
                      {pending ? "Consultando…" : "Revisar operación"}
                    </button>
                  </div>
                  {prepared && (
                    <div className="correction-review">
                      <CorrectionComparison rows={prepared.preview.rows} />
                      <button
                        ref={reviewButtonRef}
                        className="button"
                        type="button"
                        onClick={() => setConfirm(true)}
                      >
                        Confirmar operación
                      </button>
                    </div>
                  )}
                </fieldset>
              </form>
            )}
          </div>
          {attempt && (
            <div className="economic-panel">
              <p role="status">
                Consultá el resultado antes de repetir la operación.
              </p>
              <div className="economic-actions">
                <button
                  className="button"
                  type="button"
                  disabled={pending}
                  onClick={() => void commit(attempt, true)}
                >
                  Consultar resultado
                </button>
                {checked && (
                  <button
                    className="button button--quiet"
                    type="button"
                    disabled={pending}
                    onClick={() => void commit(attempt)}
                  >
                    Reenviar la misma operación
                  </button>
                )}
              </div>
            </div>
          )}
          {discard && (
            <div className="economic-panel">
              <p role="status">
                Hay cambios sin registrar. Podés seguir editando o descartarlos.
              </p>
              <div className="economic-actions correction-discard-actions">
                <button
                  className="button"
                  type="button"
                  autoFocus
                  onClick={returnToEditing}
                >
                  Seguir editando
                </button>
                <button
                  className="button button--quiet"
                  type="button"
                  onClick={closeDialog}
                >
                  Descartar cambios
                </button>
              </div>
            </div>
          )}
          {confirm && prepared && (
            <div className="economic-panel">
              <CorrectionComparison rows={prepared.preview.rows} />
              <p>
                Se guardarán los valores anteriores, la corrección y el motivo.
              </p>
              <div className={`economic-actions${kind === "cash" ? "" : " correction-confirm-actions"}`}>
                <button
                  className="button button--quiet"
                  type="button"
                  autoFocus
                  onClick={returnToReview}
                >
                  Volver a revisar
                </button>
                <button
                  className="button"
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    void commit({
                      key: crypto.randomUUID(),
                      command: {
                        input: prepared.input,
                        revision: prepared.preview.revision,
                      },
                    })
                  }
                >
                  Registrar operación
                </button>
              </div>
            </div>
          )}
          {!discard && !confirm && attempt && cancelButton}
        </div>
      </dialog>
    </>
  );
}
