import { CatalogSearch, normalizeSearchText } from "../f10/CatalogSearch.js";
import { ListPanel, ListPanelButton } from "../../shared/ui/ListPanel.js";
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CreateTariffRemoval,
  ResolveTariffRemoval,
  Tariff,
  TariffRemoval,
  UpsertTariffRequest,
} from "@reinventarse/contracts";
import { ApiClientError, requestJson } from "../../shared/api-client.js";
import {
  AdministrativeIconView,
  EditDialog,
  IconActionButton,
  SelectionActionBar,
} from "../../shared/ui/AdministrativeUi.js";
import {
  ConfirmDialog,
  useFeedback,
  type ConfirmationRequest,
} from "../../shared/ui/Feedback.js";
import { FormField } from "../../shared/ui/FormField.js";
import { ClearFieldButton } from "../../shared/ui/ClearFieldButton.js";
import {
  amountComparisons,
  NumericComparison,
} from "../../shared/ui/NumericComparison.js";

const tariffsPath = "/api/v1/pricing/tariffs";
const removalsPath = "/api/v1/pricing/tariff-removals";
const priceFormat = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
});

function money(cents: number) {
  return priceFormat.format(cents / 100);
}

function normalizePrice(value: string) {
  const cleaned = value.replace(/[^0-9.,]/g, "");
  const ungrouped = /^\d{1,3}(?:\.\d{3})+(?:,\d{0,2})?$/.test(cleaned)
    ? cleaned.replaceAll(".", "")
    : cleaned;
  const [whole = "", ...fractions] = ungrouped.split(/[.,]/);
  const digits = whole.replace(/^0+(?=\d)/, "") || "0";
  return fractions.length
    ? `${digits},${fractions.join("").slice(0, 2)}`
    : digits;
}

function priceCents(value: string) {
  const [whole, fraction = ""] = value.split(",");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return cents <= 2_147_483_647 ? cents : null;
}

const priceOperators = [
  amountComparisons[2],
  amountComparisons[0],
  amountComparisons[1],
  ["between", "Entre"],
] as const;
type PriceOperator = (typeof priceOperators)[number][0];
type PriceFilterDraft = {
  operator: PriceOperator;
  lower: string;
  upper: string;
};
const emptyPriceFilter: PriceFilterDraft = {
  operator: "eq",
  lower: "",
  upper: "",
};

type PriceFilter =
  | { operator: Exclude<PriceOperator, "between">; cents: number }
  | { operator: "between"; cents: number; maximum: number };

function readPriceFilter({ operator, lower, upper }: PriceFilterDraft) {
  if (!lower && (operator !== "between" || !upper)) return { filter: null };
  if (
    !lower ||
    lower.endsWith(",") ||
    (operator === "between" && (!upper || upper.endsWith(",")))
  )
    return {};
  const cents = priceCents(lower);
  if (cents === null)
    return { error: "El importe supera el máximo permitido." };
  if (operator !== "between")
    return { filter: { operator, cents } satisfies PriceFilter };
  const maximum = priceCents(upper);
  if (maximum === null)
    return { error: "El importe supera el máximo permitido." };
  if (cents > maximum)
    return { error: "El importe Hasta debe ser igual o mayor que Desde." };
  return { filter: { operator, cents, maximum } satisfies PriceFilter };
}

function matchesPrice(cents: number, filter: PriceFilter | null) {
  switch (filter?.operator) {
    case "eq":
      return cents === filter.cents;
    case "gt":
      return cents > filter.cents;
    case "lt":
      return cents < filter.cents;
    case "between":
      return cents >= filter.cents && cents <= filter.maximum;
    default:
      return true;
  }
}

export function TariffWorkspace({
  csrfToken,
  isSocia,
}: {
  readonly csrfToken: string;
  readonly isSocia: boolean;
}) {
  const client = useQueryClient();
  const { notify } = useFeedback();
  const [filterText, setFilterText] = useState("");
  const [priceDraft, setPriceDraft] = useState(emptyPriceFilter);
  const [appliedPrice, setAppliedPrice] = useState<PriceFilter | null>(null);
  const [reviewPrice, setReviewPrice] = useState(false);
  const priceError = reviewPrice
    ? readPriceFilter(priceDraft).error
    : undefined;

  function updatePriceFilter(next: PriceFilterDraft, resetIncomplete = false) {
    setPriceDraft(next);
    setReviewPrice(false);
    const { filter } = readPriceFilter(next);
    if (filter === undefined && !resetIncomplete) return;
    setAppliedPrice(filter ?? null);
    setSelection([]);
  }

  const [selection, setSelection] = useState<string[]>([]);
  const [editing, setEditing] = useState<Tariff | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [newPrice, setNewPrice] = useState("0");
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(
    null,
  );
  const cancelConfirmation = () => setConfirmation(null);
  const [tariffPanel, setTariffPanel] = useState<"create" | "filters" | null>(
    null,
  );

  const tariffs = useQuery({
    queryKey: ["f03", "tariffs"],
    queryFn: ({ signal }) => requestJson<Tariff[]>(tariffsPath, { signal }),
  });
  const removals = useQuery({
    queryKey: ["f03", "tariff-removals", isSocia],
    queryFn: ({ signal }) =>
      requestJson<TariffRemoval[]>(removalsPath, { signal }),
  });
  const refresh = () => client.invalidateQueries({ queryKey: ["f03"] });
  const jsonHeaders = {
    "content-type": "application/json",
    "x-csrf-token": csrfToken,
  };
  const notifyError = (error: Error) => {
    const conflict = error instanceof ApiClientError && error.status === 409;
    notify({
      kind: conflict ? "warning" : "error",
      title: "No se pudo completar la operación",
      message: error.message,
      persistent: true,
    });
  };

  const save = useMutation({
    mutationFn: (input: UpsertTariffRequest) =>
      requestJson<Tariff>(tariffsPath, {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify(input),
      }),
    onSuccess: async (tariff, input) => {
      if (input.expectedVersion === undefined) {
        setNewLabel("");
        setNewPrice("0");
      } else setEditing(null);
      notify({
        kind: "success",
        title: "Tarifa guardada",
        message: `${tariff.label} · ${money(tariff.priceCents)}`,
      });
      await refresh();
    },
    onError: notifyError,
  });

  const removal = useMutation({
    mutationFn: ({ input, key }: { input: CreateTariffRemoval; key: string }) =>
      requestJson<TariffRemoval>(removalsPath, {
        method: "POST",
        headers: { ...jsonHeaders, "Idempotency-Key": key },
        body: JSON.stringify(input),
      }),
    onSuccess: async (result) => {
      setSelection([]);
      notify({
        kind: "success",
        title:
          result.status === "pending"
            ? "Solicitud enviada"
            : "Eliminación resuelta",
        message:
          result.status === "pending"
            ? "Una Socia puede revisar la solicitud en Tarifario."
            : `${result.tariffs.length === 1 ? "Tarifa eliminada" : "Tarifas eliminadas"}.`,
      });
      await refresh();
    },
    onError: notifyError,
  });

  const resolve = useMutation({
    mutationFn: ({
      id,
      decision,
    }: {
      id: string;
      decision: ResolveTariffRemoval["decision"];
    }) =>
      requestJson<TariffRemoval>(`${removalsPath}/${id}`, {
        method: "PATCH",
        headers: jsonHeaders,
        body: JSON.stringify({ decision }),
      }),
    onSuccess: async (result) => {
      notify({
        kind: "success",
        title:
          result.status === "approved"
            ? "Solicitud aceptada"
            : "Solicitud rechazada",
        message:
          result.status === "approved"
            ? "Se eliminaron las tarifas solicitadas."
            : "Las tarifas solicitadas se conservaron.",
      });
      await refresh();
    },
    onError: notifyError,
  });

  const query = normalizeSearchText(filterText);
  const filtered =
    tariffs.data?.filter(
      (tariff) =>
        normalizeSearchText(tariff.label).includes(query) &&
        matchesPrice(tariff.priceCents, appliedPrice),
    ) ?? [];
  const selected = filtered.filter(({ label }) => selection.includes(label));
  const pending = save.isPending || removal.isPending || resolve.isPending;
  const newCents = newPrice ? priceCents(newPrice) : null;

  const reviewRemoval = () => {
    const input = {
      tariffs: selected.map(({ label, version, updatedAt }) => ({
        label,
        version,
        updatedAt,
      })),
    };
    const title = isSocia ? "Eliminar tarifas" : "Solicitar eliminación";
    setConfirmation({
      title,
      message: `${isSocia ? "Se eliminarán del tarifario" : "Una Socia revisará la eliminación de"}: ${selected.map(({ label }) => label).join(", ")}.`,
      confirmLabel: isSocia ? "Eliminar" : "Enviar solicitud",
      risk: isSocia ? "destructive" : "standard",
      onConfirm: () => {
        cancelConfirmation();
        removal.mutate({ input, key: crypto.randomUUID() });
      },
    });
  };

  const reviewDecision = (
    request: TariffRemoval,
    decision: ResolveTariffRemoval["decision"],
  ) => {
    const approve = decision === "approved";
    setConfirmation({
      title: approve
        ? "Aceptar la solicitud de eliminación"
        : "Rechazar la solicitud de eliminación",
      message: approve
        ? `Se eliminarán del tarifario: ${request.tariffs.map(({ label }) => label).join(", ")}.`
        : "Se conservarán las tarifas de esta solicitud.",
      confirmLabel: approve ? "Aceptar y eliminar" : "Rechazar solicitud",
      risk: approve ? "destructive" : "standard",
      onConfirm: () => {
        cancelConfirmation();
        resolve.mutate({ id: request.id, decision });
      },
    });
  };

  return (
    <section
      className="f03-module-section list-workspace"
      aria-labelledby="tariff-title"
    >
      <h1 id="tariff-title" className="visually-hidden">
        Tarifario
      </h1>
      <div className="list-workspace__grid">
        <div className="list-workspace__toolbar f03-tariff-actions">
          <SelectionActionBar
            selectedCount={selected.length}
            noun="tarifa"
            hideEmptyCount
            onClear={() => setSelection([])}
            search={
              <CatalogSearch
                text={filterText}
                onChange={(value) => {
                  setFilterText(value);
                  setSelection([]);
                }}
                onClear={() => {
                  setFilterText("");
                  setSelection([]);
                }}
                label="Buscar por etiqueta"
                placeholder="Buscar por etiqueta"
              />
            }
            actions={[
              <IconActionButton
                key="edit"
                icon="edit"
                label="Editar precio de tarifa"
                disabled={selected.length !== 1 || pending}
                disabledReason="Elegí una sola tarifa para editar su precio."
                hideTooltipAfterClick="until-next-hover"
                onClick={() => setEditing(selected[0] ?? null)}
              />,
              <IconActionButton
                key="remove"
                icon="delete"
                danger
                label={
                  isSocia
                    ? "Eliminar tarifas seleccionadas"
                    : "Solicitar eliminación de tarifas"
                }
                disabled={!selected.length || pending}
                disabledReason="Seleccioná al menos una tarifa."
                hideTooltipAfterClick="until-next-hover"
                onClick={reviewRemoval}
              />,
              <ListPanelButton
                key="panel-create"
                id="tariff-create"
                open={tariffPanel === "create"}
                onToggle={() =>
                  setTariffPanel(tariffPanel === "create" ? null : "create")
                }
                primary
              >
                Nueva tarifa
              </ListPanelButton>,
              <ListPanelButton
                key="panel-filters"
                id="tariff-filters"
                open={tariffPanel === "filters"}
                onToggle={() =>
                  setTariffPanel(tariffPanel === "filters" ? null : "filters")
                }
              >
                Filtros de tarifas
              </ListPanelButton>,
            ]}
          />
        </div>
        <ListPanel
          id="tariff-create"
          open={tariffPanel === "create"}
          onClose={() => setTariffPanel(null)}
        >
          <form
            className="f03-supplier-filter-fields"
            onSubmit={(event) => {
              event.preventDefault();
              if (pending || newCents === null || !newLabel.trim()) return;
              const input = { label: newLabel.trim(), priceCents: newCents };
              setConfirmation({
                title: "Guardar tarifa",
                message: `Se guardará ${input.label} con precio ${money(input.priceCents)}.`,
                confirmLabel: "Guardar tarifa",
                onConfirm: () => {
                  cancelConfirmation();
                  save.mutate(input);
                },
              });
            }}
          >
            <FormField
              id="tariff-label"
              label="Etiqueta"
              required
              maxLength={80}
              value={newLabel}
              onClear={() => setNewLabel("")}
              onChange={(event) => setNewLabel(event.currentTarget.value)}
            />
            <FormField
              id="tariff-price"
              label="Precio"
              inputMode="decimal"
              required
              value={newPrice}
              onClear={() => setNewPrice("")}
              onChange={(event) =>
                setNewPrice(event.currentTarget.value ? normalizePrice(event.currentTarget.value) : "")
              }
              {...(newPrice && newCents === null
                ? { errorMessage: "El precio supera el máximo permitido." }
                : {})}
            />
            <button
              className="button"
              disabled={pending || !newLabel.trim() || newCents === null}
            >
              {save.isPending && !editing ? "Guardando…" : "Guardar tarifa"}
            </button>
          </form>
        </ListPanel>
        <ListPanel
          id="tariff-filters"
          open={tariffPanel === "filters"}
          onClose={() => setTariffPanel(null)}
        >
          <div className="f03-supplier-filter-fields">
            <div
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget))
                  setReviewPrice(true);
              }}
            >
              <NumericComparison
                label="Precio"
                name="tariff-filter-price"
                comparisonLabel="Comparación de precio"
                operators={priceOperators}
                operator={priceDraft.operator}
                onOperatorChange={(operator) =>
                  updatePriceFilter({ ...priceDraft, operator, upper: "" })
                }
                value={priceDraft.lower}
                onValueChange={(value) =>
                  updatePriceFilter({
                    ...priceDraft,
                    lower: /\d/u.test(value) ? normalizePrice(value) : "",
                  })
                }
                inputMode="decimal"
                placeholder="$ 0,00"
                error={priceError}
                onClear={(bound) =>
                  updatePriceFilter({
                    ...priceDraft,
                    [bound === "maximum" ? "upper" : "lower"]: "",
                  }, true)
                }
                {...(priceDraft.operator === "between"
                  ? {
                      range: {
                        value: priceDraft.upper,
                        onChange: (value) =>
                          updatePriceFilter({
                            ...priceDraft,
                            upper: /\d/u.test(value)
                              ? normalizePrice(value)
                              : "",
                          }),
                      },
                    }
                  : {})}
              />
            </div>
            <button
              className="button button--quiet list-filter-clear"
              type="button"
              disabled={priceDraft.operator === "eq" && !priceDraft.lower && !priceDraft.upper && !appliedPrice}
              onClick={() => updatePriceFilter(emptyPriceFilter)}
            >
              Limpiar filtros
            </button>
          </div>
        </ListPanel>
        <div className="f03-tariff-results list-workspace__results">
          {removals.isError ? (
            <div className="message message--error" role="alert">
              <p>No se pudieron cargar las solicitudes de eliminación.</p>
              <button
                className="button button--quiet button--small"
                type="button"
                onClick={() => void removals.refetch()}
              >
                Reintentar solicitudes
              </button>
            </div>
          ) : null}
          {removals.data?.length ? (
            <TariffDisclosure
              title="Solicitudes de eliminación"
              open
              animate={false}
            >
              <ul className="f03-supplier-filter-fields f03-tariff-requests">
                {removals.data.map((request) => (
                  <li key={request.id}>
                    <p>
                      <strong>
                        {isSocia ? request.requesterName : "Tu solicitud"}
                      </strong>
                      {isSocia
                        ? " solicita eliminar:"
                        : " · Pendiente de revisión"}
                    </p>
                    <ul>
                      {request.tariffs.map((tariff) => (
                        <li key={tariff.label}>
                          {tariff.label} · {money(tariff.priceCents)}
                        </li>
                      ))}
                    </ul>
                    {isSocia ? (
                      <div className="f03-actions">
                        <button
                          className="button button--small"
                          type="button"
                          disabled={pending}
                          onClick={() => reviewDecision(request, "approved")}
                        >
                          Aceptar
                        </button>
                        <button
                          className="button button--quiet button--small"
                          type="button"
                          disabled={pending}
                          onClick={() => reviewDecision(request, "rejected")}
                        >
                          Rechazar
                        </button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </TariffDisclosure>
          ) : null}
          {tariffs.isPending ? (
            <p className="state-pill" role="status">
              Cargando tarifas…
            </p>
          ) : null}
          {tariffs.isError ? (
            <div className="message message--error" role="alert">
              <p>{tariffs.error.message}</p>
              <button
                className="button button--quiet button--small"
                type="button"
                onClick={() => void tariffs.refetch()}
              >
                Reintentar
              </button>
            </div>
          ) : null}
          {tariffs.isSuccess && !filtered.length ? (
            <p className="notice-card" role="status">
              {tariffs.data.length
                ? "No hay tarifas que coincidan con los filtros."
                : "Aún no hay tarifas registradas."}
            </p>
          ) : null}
          {filtered.length ? (
            <div
              className="f03-module-columns f03-module-columns--tariff"
              aria-hidden="true"
            >
              <span />
              <span>Etiqueta</span>
              <span>Precio</span>
            </div>
          ) : null}
          <div className="f03-list">
            {filtered.map((tariff) => {
              const checked = selection.includes(tariff.label);
              return (
                <article
                  className={`f03-card f03-tariff${checked ? " f03-card--selected" : ""}`}
                  key={tariff.label}
                >
                  <label className="f03-select-row">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={pending}
                      aria-label={`Seleccionar tarifa ${tariff.label}`}
                      onChange={() =>
                        setSelection((values) =>
                          checked
                            ? values.filter((label) => label !== tariff.label)
                            : [...values, tariff.label],
                        )
                      }
                    />
                    <span className="visually-hidden">Seleccionar tarifa</span>
                  </label>
                  <strong>{tariff.label}</strong>
                  <p aria-label={`Precio ${money(tariff.priceCents)}`}>
                    <strong>{money(tariff.priceCents)}</strong>
                  </p>
                </article>
              );
            })}
          </div>
        </div>
      </div>
      <TariffPriceEditor
        tariff={editing}
        pending={save.isPending}
        onClose={() => setEditing(null)}
        onSave={(input) => save.mutate(input)}
      />
      <ConfirmDialog request={confirmation} onCancel={cancelConfirmation} />
    </section>
  );
}

function TariffDisclosure({
  title,
  open,
  animate = true,
  children,
}: {
  readonly title: string;
  readonly open?: boolean;
  readonly animate?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <details
      className={`f03-supplier-disclosure${animate ? " disclosure-motion" : ""}`}
      open={open}
    >
      <summary>
        {title}
        <AdministrativeIconView name="chevron-right" />
      </summary>
      {children}
    </details>
  );
}

function TariffPriceEditor({
  tariff,
  pending,
  onClose,
  onSave,
}: {
  readonly tariff: Tariff | null;
  readonly pending: boolean;
  readonly onClose: () => void;
  readonly onSave: (input: UpsertTariffRequest) => void;
}) {
  const [draftTariff, setDraftTariff] = useState<Tariff | null>(null);
  const [price, setPrice] = useState("0");
  if (tariff && draftTariff !== tariff) {
    setDraftTariff(tariff);
    setPrice((tariff.priceCents / 100).toFixed(2).replace(".", ","));
  } else if (!tariff && draftTariff) setDraftTariff(null);
  const cents = price ? priceCents(price) : null;
  const dirty = tariff !== null && cents !== tariff.priceCents;
  return (
    <EditDialog
      open={tariff !== null}
      title={tariff ? `Editar tarifa ${tariff.label}` : "Editar tarifa"}
      description="El valor nuevo se aplicará a las cotizaciones futuras."
      dirty={dirty}
      centered
      onRequestClose={onClose}
    >
      {(requestClose) => (
        <form
          className="f03-form-grid f03-dialog-form f03-dialog-form--paired-actions"
          onSubmit={(event) => {
            event.preventDefault();
            if (tariff && !pending && dirty && cents !== null)
              onSave({
                label: tariff.label,
                expectedVersion: tariff.version,
                priceCents: cents,
              });
          }}
        >
          <FormField
            id="edit-tariff-price"
            label="Precio"
            inputMode="decimal"
            required
            data-dialog-initial-focus=""
            disabled={pending}
            value={price}
            onChange={(event) =>
              setPrice(event.currentTarget.value ? normalizePrice(event.currentTarget.value) : "")
            }
            {...(price && cents === null
              ? { errorMessage: "El precio supera el máximo permitido." }
              : {})}
          >
            {price && !pending && (
              <ClearFieldButton
                controlId="edit-tariff-price"
                label="Limpiar precio"
                onClear={() => setPrice("")}
              />
            )}
          </FormField>
          <div className="f03-actions">
            <button
              className="button button--cancel"
              type="button"
              disabled={pending}
              onClick={requestClose}
            >
              Cancelar
            </button>
            <button
              className="button"
              disabled={pending || cents === null || !dirty}
            >
              {pending ? "Guardando…" : "Guardar precio"}
            </button>
          </div>
        </form>
      )}
    </EditDialog>
  );
}
