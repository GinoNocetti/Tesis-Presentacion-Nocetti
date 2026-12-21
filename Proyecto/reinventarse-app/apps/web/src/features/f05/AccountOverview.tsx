import { useEffect, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import type {
  AccountBalance,
  AccountStatement,
  Simulation,
  SimulationRequest,
} from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { AdministrativeIconView } from "../../shared/ui/AdministrativeUi.js";
import { ClearFieldButton } from "../../shared/ui/ClearFieldButton.js";
import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { FormField } from "../../shared/ui/FormField.js";
import {
  Figures,
  QueryFeedback,
  accountsPath,
  ars,
  decimalInput,
  isDecimalAmountDraft,
  post,
  usePage,
} from "./shared.js";

export function Calculator({
  id,
  csrf,
}: {
  readonly id: string;
  readonly csrf: string;
}) {
  const [mode, setMode] = useState<SimulationRequest["mode"]>("price");
  const [text, setText] = useState("");
  const [stable, setStable] = useState("");
  useEffect(() => {
    const handle = window.setTimeout(() => setStable(text), 220);
    return () => window.clearTimeout(handle);
  }, [text]);
  const amount = decimalInput(text);
  const valid = amount !== null && amount !== "0.00";
  const enabled = valid && stable === text;
  const query = useQuery({
    queryKey: ["supplier-accounts", id, "simulation", mode, amount],
    enabled,
    queryFn: () =>
      post<Simulation>(`${accountsPath}/${id}/simulations`, csrf, {
        mode,
        amount,
      }),
    retry: false,
  });
  const data = enabled && !query.isError ? query.data : undefined;
  return (
    <details className="surface-card account-card account-disclosure disclosure-motion">
      <summary>Calculadora de reinversión</summary>
      <div className="economic-panel account-disclosure-body">
        <p>Simulá el importe sin modificar la cuenta.</p>
        <div className="account-field-grid">
          <div className="form-field">
            <label htmlFor="calculator-mode">Calcular a partir de</label>
            <FilterDropdown
              id="calculator-mode"
              value={mode}
              onChange={(event) => setMode(event.target.value as typeof mode)}
            >
              <option value="price">Precio de compra</option>
              <option value="balance">Saldo a usar</option>
            </FilterDropdown>
          </div>
          <FormField
            id="calculator-amount"
            label={mode === "price" ? "Importe de compra" : "Importe de saldo"}
            inputMode="decimal"
            value={text}
            onChange={(event) => {
              const { value } = event.currentTarget;
              if (isDecimalAmountDraft(value)) setText(value);
            }}
            {...(text && !valid
              ? {
                  errorMessage:
                    "Ingresá un importe mayor que cero, con hasta dos decimales.",
                }
              : {})}
          >
            {text && (
              <ClearFieldButton
                controlId="calculator-amount"
                label="Limpiar importe de la simulación"
                onClear={() => setText("")}
              />
            )}
          </FormField>
        </div>
        {!text.trim() && (
          <p className="account-callout">
            Ingresá un importe para ver el cálculo.
          </p>
        )}
        {enabled && <QueryFeedback query={query} retry={false} />}
        {data && (
          <div aria-live="polite">
            <Figures
              className="account-simulation-figures"
              items={[
                [
                  mode === "price"
                    ? "Importe de compra"
                    : "Importe que podés comprar",
                  data.total,
                ],
                ["Saldo utilizado", data.debit],
                ["Beneficio aplicado", data.benefit],
                ["Complemento externo", data.external],
                ["Saldo restante", data.remaining],
                ["Poder de compra restante", data.remainingPower],
              ]}
            />
          </div>
        )}
      </div>
    </details>
  );
}

const creditDate = new Intl.DateTimeFormat("es-AR", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "America/Argentina/Cordoba",
});

export function Balance({
  id,
  canSeeSales,
  canStatement,
  canInventory,
}: {
  readonly id: string;
  readonly canSeeSales: boolean;
  readonly canStatement: boolean;
  readonly canInventory: boolean;
}) {
  const page = usePage();
  const [pageSize, setPageSize] = useState("5");
  const [creditId, setCreditId] = useState<string | null>(null);
  const params = new URLSearchParams({ pageSize });
  if (page.cursor) params.set("after", page.cursor);
  const query = useQuery({
    queryKey: ["supplier-accounts", id, "balance", pageSize, page.cursor],
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      requestJson<AccountBalance>(
        `${accountsPath}/${id}/balance?${params}`,
        { signal },
      ),
  });
  const data = query.isError ? undefined : query.data;
  const selected = data?.origins.find((origin) => origin.id === creditId);
  const actions: ReactNode[] = [];
  if (selected?.saleId && canSeeSales)
    actions.push(
      <Link
        key="sale"
        className="button button--quiet"
        to={`/gestion/ventas?venta=${selected.saleId}`}
      >
        <AdministrativeIconView name="view" /> Ver venta
      </Link>,
    );
  if (selected?.itemId && canInventory)
    actions.push(
      <Link
        key="item"
        className="button button--quiet"
        to={`/gestion/inventario?prenda=${selected.itemId}`}
      >
        <AdministrativeIconView name="inventory" /> Ver ficha
      </Link>,
    );
  if (selected && canStatement)
    actions.push(
      <Link
        key="applications"
        className="button button--quiet"
        to={`/gestion/saldos?cuenta=${id}&credito=${selected.id}`}
      >
        <AdministrativeIconView name="restore" /> Movimientos
      </Link>,
    );
  return (
    <section className="economic-panel" aria-labelledby="balance-heading">
      <h2 id="balance-heading">Saldo y poder de compra</h2>
      <QueryFeedback query={query} />
      {data && (
        <>
          <Figures
            className="account-balance-figures"
            items={[
              ["Saldo monetario", data.balance],
              ["Retirable", data.eligible],
              ["En espera", data.waiting],
              ["Poder de compra", data.power],
            ]}
          />
          {data.powerBreakdown && (
            <details className="surface-card account-card account-disclosure account-breakdown disclosure-motion">
              <summary>
                <span>Cómo se compone el poder de compra</span>
              </summary>
              <Figures
                className="account-disclosure-body"
                items={[
                  ["Saldo sin beneficio", data.powerBreakdown.withoutBenefit],
                  ["Saldo elegible", data.powerBreakdown.withBenefit],
                  ["Beneficio potencial", data.powerBreakdown.potentialBenefit],
                ]}
              />
            </details>
          )}
          <h2 id="balance-credits-heading">Créditos con saldo</h2>
          {data.total > 0 ? (
            <div className="account-credits">
              <div className="account-credits-toolbar">
                {actions.length > 0 && (
                  <div
                    className="account-credit-actions"
                    role="group"
                    aria-label="Acciones del crédito"
                  >
                    {actions}
                  </div>
                )}
                <span className="account-credit-count">
                  {data.total} {data.total === 1 ? "crédito" : "créditos"}
                </span>
                <FilterDropdown
                  className="account-credit-page-size"
                  aria-label="Créditos por página"
                  value={pageSize}
                  onChange={(event) => {
                    setPageSize(event.currentTarget.value);
                    setCreditId(null);
                    page.reset();
                  }}
                >
                  <option value="5">5</option>
                  <option value="10">10</option>
                  <option value="20">20</option>
                </FilterDropdown>
              </div>
              <div
                className="account-credit-grid"
                role="radiogroup"
                aria-labelledby="balance-credits-heading"
              >
                {data.origins.map((origin) => (
                  <label className="account-credit-card" key={origin.id}>
                    <input
                      type="radio"
                      name="balance-credit"
                      checked={creditId === origin.id}
                      onChange={() => setCreditId(origin.id)}
                    />
                    <span className="account-credit-content">
                      <strong>
                        <OriginLabel origin={origin} />
                      </strong>
                      {origin.saleId && (
                        <span className="account-muted">
                          Crédito por venta ·{" "}
                          {creditDate.format(new Date(origin.creditedAt))}
                        </span>
                      )}
                      {origin.saleId && !canSeeSales && (
                        <span className="account-muted">
                          Venta {origin.saleId.slice(0, 8)}
                        </span>
                      )}
                      <span>
                        Saldo pendiente <strong>{ars(origin.remaining)}</strong>
                      </span>
                      <span
                        className="state-pill account-credit-status"
                        data-eligible={origin.eligible}
                      >
                        {!origin.eligible && origin.withdrawalAt
                          ? `En espera hasta ${creditDate.format(new Date(origin.withdrawalAt))}`
                          : "Retirable"}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              {!query.isPlaceholderData && page.controls(data.next)}
            </div>
          ) : (
            <p>Esta cuenta no tiene créditos con saldo pendiente.</p>
          )}
        </>
      )}
    </section>
  );
}

export function OriginLabel({
  origin,
}: {
  readonly origin:
    AccountBalance["origins"][number] | AccountStatement["origins"][number];
}) {
  return origin.code
    ? `Prenda #${origin.code} · ${origin.product ?? "Prenda sin nombre"}`
    : "Arrastre";
}
