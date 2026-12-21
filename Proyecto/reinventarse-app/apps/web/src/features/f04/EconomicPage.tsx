import { useCallback, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  OPENING_FUND_CAPABILITY,
  type ChangeEconomicConditions,
  type EconomicConditions,
  type OpeningAmounts,
  type OpeningFund,
  type OpeningFundStatus,
} from "@reinventarse/contracts";
import { ApiClientError, requestJson } from "../../shared/api-client.js";
import { useAmountVisibility } from "../../shared/use-amount-visibility.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import {
  ConfirmDialog,
  useFeedback,
  type ConfirmationRequest,
} from "../../shared/ui/Feedback.js";
import { FormField } from "../../shared/ui/FormField.js";
import { DataGrid } from "../../shared/ui/DataGrid.js";
import { ViewFormatSelector, useViewFormat } from "../../shared/ui/ViewFormatSelector.js";
import { useSession } from "../security/session-context.js";
import styles from "./economics.module.css";

const endpoints = {
  conditions: "/api/v1/economics/conditions",
  fund: "/api/v1/economics/opening-fund",
};

function decimalInput(text: string): string | null {
  const match = /^(0|[1-9][0-9]{0,15})(?:[,.]([0-9]{1,2}))?$/.exec(text.trim());
  return match ? `${match[1]}.${(match[2] ?? "").padEnd(2, "0")}` : null;
}

function editDecimal(
  value: string,
  setValue: (value: string) => void,
  pattern: RegExp,
) {
  const draft = value.trim();
  if (pattern.test(draft)) setValue(draft);
}

const percentDraft = /^(?:[0-9]+(?:[,.][0-9]{0,2})?)?$/;
const amountDraft = /^(?:(?:0|[1-9][0-9]{0,15})(?:[,.][0-9]{0,2})?)?$/;

function amountInCents(amount: string) {
  return BigInt(amount.replace(".", ""));
}

function percent(text: string): number | null {
  const amount = decimalInput(text);
  if (!amount || amountInCents(amount) > 10000n) return null;
  return Number(amountInCents(amount));
}

function displayPercent(basisPoints: number) {
  return new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(
    basisPoints / 100,
  );
}

function ars(amount: string) {
  const [whole, cents] = amount.split(".");
  return `$\u00A0${new Intl.NumberFormat("es-AR").format(BigInt(whole!))},${cents}`;
}

function dateTime(instant: string) {
  return new Intl.DateTimeFormat("es-AR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Argentina/Cordoba",
  }).format(new Date(instant));
}

type CommandBody = ChangeEconomicConditions | OpeningAmounts;
type Attempt = { body: CommandBody; key: string };

function useEconomicCommand(path: string, csrfToken: string, message: string) {
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const { notify } = useFeedback();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async ({
      attempt,
      check,
    }: {
      attempt: Attempt;
      check: boolean;
    }) => {
      const headers = { "idempotency-key": attempt.key };
      const result = check
        ? await requestJson<unknown>(`${path}/attempt`, { headers })
        : await requestJson<unknown>(path, {
            method: "POST",
            headers: {
              ...headers,
              "content-type": "application/json",
              "x-csrf-token": csrfToken,
            },
            body: JSON.stringify(attempt.body),
          });
      const confirmationField =
        path === endpoints.conditions ? "version" : "recordedAt";
      if (
        !result ||
        typeof result !== "object" ||
        !(confirmationField in result)
      ) {
        throw new Error("El servicio no devolvió una confirmación válida.");
      }
      return result;
    },
    onSuccess: () => {
      setAttempt(null);
      mutation.reset();
      notify({ kind: "success", title: "Operación confirmada", message });
      void queryClient.invalidateQueries({ queryKey: ["economics", path] });
    },
    onError: (error: Error, variables) => {
      if (
        !variables.check &&
        error instanceof ApiClientError &&
        error.status > 0 &&
        error.status < 500
      ) {
        setAttempt(null);
      }
    },
  });

  return {
    busy: mutation.isPending || attempt !== null,
    submit(body: CommandBody) {
      const next = { key: crypto.randomUUID(), body };
      setAttempt(next);
      mutation.mutate({ attempt: next, check: false });
    },
    feedback: mutation.isPending ? (
      <p role="status">Verificando la operación…</p>
    ) : mutation.error ? (
      <div role="alert" className="notice-card">
        {attempt ? (
          <>
            <h3>Resultado incierto</h3>
            <p>
              {mutation.error instanceof ApiClientError &&
              mutation.error.code === "ECONOMIC_ATTEMPT_NOT_FOUND"
                ? "Todavía no hay una confirmación registrada para este intento."
                : "No se pudo comprobar si se guardó la operación."}
            </p>
            <div className="f03-actions">
              <button
                type="button"
                className="button button--quiet"
                onClick={() => mutation.mutate({ attempt, check: true })}
              >
                Consultar resultado
              </button>
              <button
                type="button"
                className="button button--quiet"
                onClick={() => mutation.mutate({ attempt, check: false })}
              >
                Volver a enviar la misma solicitud
              </button>
            </div>
          </>
        ) : (
          <>
            <h3>Operación rechazada</h3>
            <p>{mutation.error.message}</p>
            <button
              type="button"
              className="button button--quiet"
              onClick={() => {
                mutation.reset();
                void queryClient.invalidateQueries({
                  queryKey: ["economics", path],
                });
              }}
            >
              Actualizar datos
            </button>
          </>
        )}
      </div>
    ) : null,
  };
}

function ShareCard({
  id,
  label,
  value,
  basisPoints,
  disabled,
  errorMessage,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  basisPoints: number | null;
  disabled: boolean;
  errorMessage: string;
  onChange: (value: string) => void;
}) {
  const segments =
    basisPoints === null
      ? null
      : ([
          { label: "Proveedora", share: basisPoints },
          { label: "Negocio", share: 10000 - basisPoints },
        ] as const);
  const smallestShare = segments
    ? Math.min(segments[0].share, segments[1].share)
    : 0;
  return (
    <div className={`surface-card ${styles.card} ${styles.shareCard}`}>
      <FormField
        id={id}
        label={
          <>
            {label}
            <span className="visually-hidden"> (%)</span>
          </>
        }
        inputMode="decimal"
        required
        value={value}
        onClear={() => onChange("")}
        disabled={disabled}
        hint={
          segments
            ? `Parte del negocio: ${displayPercent(segments[1].share)} %`
            : ""
        }
        errorMessage={errorMessage}
        onChange={(event) => {
          const draft = event.target.value.trim();
          if (!percentDraft.test(draft)) return;
          const normalized = draft.replace(/^0+(?=[0-9])/, "") || "0";
          onChange(
            Number(normalized.replace(",", ".")) > 100 ? "100" : normalized,
          );
        }}
      />
      {segments && (
        <div
          className={styles.distribution}
          data-smallest-share={Math.floor(smallestShare / 1000)}
        >
          <p className={styles.legend}>
            {segments.map(({ label, share }) => (
              <span key={label}>
                {label} <strong>{displayPercent(share)} %</strong>
              </span>
            ))}
          </p>
          <div className={styles.bar} aria-hidden="true">
            {segments.map(({ label, share }) => (
              <div
                key={label}
                className={styles.segment}
                style={{ width: `${share / 100}%` }}
              >
                <span>
                  {label} <strong>{displayPercent(share)} %</strong>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ConditionsForm({
  current,
  csrf,
}: {
  current: EconomicConditions;
  csrf: string;
}) {
  const [monetary, setMonetary] = useState(
    displayPercent(current.monetarySupplierBps),
  );
  const [reinvestment, setReinvestment] = useState(
    displayPercent(current.reinvestmentSupplierBps),
  );
  const [validation, setValidation] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(
    null,
  );
  const cancelConfirmation = useCallback(() => setConfirmation(null), []);
  const command = useEconomicCommand(
    endpoints.conditions,
    csrf,
    "Se guardaron los porcentajes para ventas posteriores.",
  );
  const monetaryBps = percent(monetary);
  const reinvestmentBps = percent(reinvestment);
  const monetaryInvalid = monetaryBps === null || monetaryBps === 0;
  const reinvestmentInvalid =
    reinvestmentBps === null ||
    (monetaryBps !== null && reinvestmentBps < monetaryBps);
  const isUnchanged =
    monetaryBps === current.monetarySupplierBps &&
    reinvestmentBps === current.reinvestmentSupplierBps;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidation(true);
    if (monetaryInvalid || reinvestmentInvalid || command.busy || isUnchanged)
      return;
    const body = {
      expectedVersion: current.version,
      monetarySupplierBps: monetaryBps,
      monetaryBusinessBps: 10000 - monetaryBps,
      reinvestmentSupplierBps: reinvestmentBps,
      reinvestmentBusinessBps: 10000 - reinvestmentBps,
    };
    setConfirmation({
      title: "Guardar porcentajes comerciales",
      message: `La parte de la proveedora será ${displayPercent(monetaryBps)} % en el reparto monetario y ${displayPercent(reinvestmentBps)} % en reinversión. Se aplicará a partir de las próximas ventas.`,
      confirmLabel: "Guardar porcentajes",
      onConfirm: () => {
        setConfirmation(null);
        command.submit(body);
      },
    });
  }

  return (
    <>
      <form className={styles.form} onSubmit={submit} noValidate>
        <div className={styles.fields}>
          <ShareCard
            id="monetary-share"
            label="Parte monetaria de la proveedora"
            value={monetary}
            basisPoints={monetaryBps}
            disabled={command.busy}
            errorMessage={
              validation && monetaryInvalid
                ? "Ingresá un porcentaje de 0,01 a 100, con hasta dos decimales."
                : ""
            }
            onChange={setMonetary}
          />
          <ShareCard
            id="reinvestment-share"
            label="Parte de reinversión de la proveedora"
            value={reinvestment}
            basisPoints={reinvestmentBps}
            disabled={command.busy}
            errorMessage={
              validation && reinvestmentInvalid
                ? "Ingresá un porcentaje entre la parte monetaria y 100, con hasta dos decimales."
                : ""
            }
            onChange={setReinvestment}
          />
        </div>
        <div className={`${styles.actions} ${styles.conditionsActions}`}>
          <button
            type="submit"
            className="button"
            disabled={command.busy || isUnchanged}
          >
            Revisar cambios
          </button>
        </div>
      </form>
      {command.feedback}
      <ConfirmDialog request={confirmation} onCancel={cancelConfirmation} />
    </>
  );
}

function OpeningFundForm({ csrf }: { csrf: string }) {
  const [cash, setCash] = useState("");
  const [transfer, setTransfer] = useState("");
  const [validation, setValidation] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(
    null,
  );
  const cancelConfirmation = useCallback(() => setConfirmation(null), []);
  const command = useEconomicCommand(
    endpoints.fund,
    csrf,
    "El fondo inicial quedó registrado en Caja.",
  );
  const cashAmount = decimalInput(cash);
  const transferAmount = decimalInput(transfer);
  const cents =
    cashAmount && transferAmount
      ? amountInCents(cashAmount) + amountInCents(transferAmount)
      : null;
  const inRange = cents !== null && cents <= 999999999999999999n;
  const total = inRange
    ? `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`
    : null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidation(true);
    if (!cashAmount || !transferAmount || !total || command.busy) return;
    setConfirmation({
      title: "Registrar fondo inicial",
      message: `Se registrarán ${ars(total)} en total, con ${ars(cashAmount)} en efectivo y ${ars(transferAmount)} en transferencias. Confirmá que coinciden con los importes comprobados.`,
      confirmLabel: "Registrar fondo",
      onConfirm: () => {
        setConfirmation(null);
        command.submit({ cash: cashAmount, transfer: transferAmount });
      },
    });
  }

  return (
    <>
      <form className={styles.form} onSubmit={submit} noValidate>
        <p>
          Ingresá los dos importes comprobados. Usá cero cuando el importe
          comprobado de un medio sea cero.
        </p>
        <div className={styles.fields}>
          <FormField
            id="opening-cash"
            label="Efectivo (ARS)"
            inputMode="decimal"
            required
            value={cash}
            onClear={() => setCash("")}
            onChange={(event) =>
              editDecimal(event.target.value, setCash, amountDraft)
            }
            disabled={command.busy}
            errorMessage={
              validation && !cashAmount
                ? "Ingresá el importe comprobado con hasta dos decimales."
                : ""
            }
          />
          <FormField
            id="opening-transfer"
            label="Transferencias (ARS)"
            inputMode="decimal"
            required
            value={transfer}
            onClear={() => setTransfer("")}
            onChange={(event) =>
              editDecimal(event.target.value, setTransfer, amountDraft)
            }
            disabled={command.busy}
            errorMessage={
              validation && !transferAmount
                ? "Ingresá el importe comprobado con hasta dos decimales."
                : ""
            }
          />
        </div>
        {total ? (
          <dl className={styles.total}>
            <dt>Total del fondo</dt>
            <dd>{ars(total)}</dd>
          </dl>
        ) : null}
        {validation && cents !== null && !inRange ? (
          <p role="alert" className="form-field__error">
            La suma supera el importe máximo admitido.
          </p>
        ) : null}
        <div className={styles.actions}>
          <button type="submit" className="button" disabled={command.busy}>
            Revisar fondo
          </button>
        </div>
      </form>
      {command.feedback}
      <ConfirmDialog request={confirmation} onCancel={cancelConfirmation} />
    </>
  );
}

function RegisteredFund({
  fund,
  actorId,
}: {
  fund: OpeningFund;
  actorId: string;
}) {
  const { masked, toggleValues } = useAmountVisibility(
    `reinventarse:opening-fund:visibility:${actorId}`,
  );
  const view = useViewFormat("reinventarse.opening-fund.view");
  const figures = [
    ["Efectivo", fund.cash],
    ["Transferencias", fund.transfer],
    ["Total", fund.total],
  ] as const;
  function figureValue(value: string) {
    return masked ? (
      <>
        <span aria-hidden="true">$ ******</span>
        <span className="visually-hidden">Importe oculto</span>
      </>
    ) : ars(value);
  }

  return (
    <section
      className={styles.registeredFund}
      aria-labelledby="registered-fund-title"
    >
      <div className={styles.fundHeading}>
        <h2 id="registered-fund-title">Fondo registrado</h2>
        <div className={styles.fundActions}>
          <ViewFormatSelector {...view} />
          <button
            type="button"
            className="button button--quiet"
            aria-controls="opening-fund-amounts"
            onClick={toggleValues}
          >
            <AdministrativeIconView name={masked ? "view-off" : "view"} />
            {masked ? "Mostrar valores" : "Ocultar valores"}
          </button>
        </div>
      </div>
      <div id="opening-fund-amounts" data-view-results>
        {view.format === "cards" ? (
          <dl className={styles.summary}>
            {figures.map(([label, value]) => (
              <div className={`surface-card ${styles.figure}`} key={label}>
                <dt>{label}</dt>
                <dd>{figureValue(value)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <DataGrid
            label="Fondo registrado"
            rows={figures}
            rowKey={([label]) => label}
            columns={[
              { id: "concept", label: "Concepto", render: ([label]) => label },
              {
                id: "amount",
                label: "Importe",
                align: "end",
                render: ([, value]) => <strong>{figureValue(value)}</strong>,
              },
            ]}
          />
        )}
      </div>
      <p className={styles.recordedAt}>
        Registrado el{" "}
        <time dateTime={fund.recordedAt}>{dateTime(fund.recordedAt)}</time>
      </p>
    </section>
  );
}

export function EconomicPage({ area }: { area: "conditions" | "fund" }) {
  const { session } = useSession();
  const actor = session?.actor;
  const can = (permission: string) =>
    actor?.role === "socia" ||
    actor?.capabilities.some((capability) => capability === permission);
  const canWriteFund = can(OPENING_FUND_CAPABILITY);
  const allowed =
    area === "conditions"
      ? can("businessPercentages.manage")
      : can("cash.read") || canWriteFund;
  const path = endpoints[area];
  const query = useQuery({
    queryKey: ["economics", path],
    queryFn: ({ signal }) =>
      requestJson<EconomicConditions | OpeningFundStatus>(path, { signal }),
    enabled: Boolean(allowed),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const title =
    area === "conditions" ? "Porcentajes comerciales" : "Fondo inicial de Caja";
  return (
    <section
      className={`f03-page f03-page--workspace ${styles.page}`}
      aria-labelledby="economic-title"
    >
      <h1 id="economic-title" className="visually-hidden">
        {title}
      </h1>
      <div className={styles.content}>
        {!session ? (
          <p>Iniciá sesión para acceder.</p>
        ) : !allowed ? (
          <p role="alert">
            Tu cuenta no tiene permiso para acceder a esta sección.
          </p>
        ) : query.isPending ? (
          <p role="status">Cargando…</p>
        ) : query.isError ? (
          <div role="alert">
            <p>No se pudieron consultar los datos.</p>
            <button
              type="button"
              className="button button--quiet"
              onClick={() => void query.refetch()}
            >
              Reintentar consulta
            </button>
          </div>
        ) : "version" in query.data ? (
          <>
            <section
              className={`surface-card ${styles.card} ${styles.current}`}
              aria-labelledby="current-conditions-title"
            >
              <div className={styles.currentHeading}>
                <h2 id="current-conditions-title">Condiciones vigentes</h2>
                <span className={styles.version}>
                  Versión {query.data.version}
                </span>
              </div>
              <p>
                Desde el{" "}
                <time dateTime={query.data.effectiveAt}>
                  {dateTime(query.data.effectiveAt)}
                </time>
              </p>
              <p>
                Los créditos existentes conservan sus condiciones de origen.
              </p>
            </section>
            <ConditionsForm
              key={query.data.version}
              current={query.data}
              csrf={session.csrfToken}
            />
          </>
        ) : query.data.fund ? (
          <RegisteredFund
            key={session.actor.id}
            fund={query.data.fund}
            actorId={session.actor.id}
          />
        ) : (
          <section
            className={`surface-card ${styles.card} ${styles.pendingFund}`}
            aria-labelledby="pending-fund-title"
          >
            <h2 id="pending-fund-title">Fondo pendiente de registro</h2>
            {canWriteFund ? <OpeningFundForm csrf={session.csrfToken} /> : null}
          </section>
        )}
      </div>
    </section>
  );
}
