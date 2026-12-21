import { Fragment, useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type {
  AccountCredit,
  EconomicSupplier,
  EconomicSupplierList,
} from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { PageNavigation } from "../../shared/ui/PageNavigation.js";
import { SupplierCombobox } from "../../shared/ui/SupplierCombobox.js";

export const salesPath = "/api/v1/sales";
export const accountsPath = "/api/v1/supplier-accounts";

export function useSearchTerm(text: string) {
  const term = text.trim();
  const [settled, setSettled] = useState(term);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(term), 220);
    return () => window.clearTimeout(timer);
  }, [term]);
  return { term: settled, searching: term !== settled };
}

export function post<Result>(
  path: string,
  csrf: string,
  body: unknown,
  key?: string,
  signal?: AbortSignal,
) {
  return requestJson<Result>(path, {
    method: "POST",
    ...(signal ? { signal } : {}),
    headers: {
      "content-type": "application/json",
      "x-csrf-token": csrf,
      ...(key ? { "idempotency-key": key } : {}),
    },
    body: JSON.stringify(body),
  });
}

export function decimalInput(text: string): string | null {
  const match = /^(0|[1-9][0-9]{0,15})(?:[,.]([0-9]{1,2}))?$/.exec(text.trim());
  return match ? `${match[1]}.${(match[2] ?? "").padEnd(2, "0")}` : null;
}

export function isDecimalAmountDraft(text: string): boolean {
  return /^(?:(?:0|[1-9][0-9]{0,15})(?:[,.][0-9]{0,2})?)?$/.test(text);
}

export function decimalFilterInput(text: string): string {
  const cleaned = text.replace(/[^\d.,]/g, "");
  const separator = cleaned.search(/[.,]/);
  const whole = (separator < 0 ? cleaned : cleaned.slice(0, separator))
    .replace(/^0+(?=\d)/, "")
    .slice(0, 16);
  if (separator < 0) return whole;
  const cents = cleaned
    .slice(separator + 1)
    .replace(/\D/g, "")
    .slice(0, 2);
  return `${whole || "0"}${cleaned[separator]}${cents}`;
}

const numberFormat = new Intl.NumberFormat("es-AR");
export function ars(amount: string) {
  const [whole = "0", cents] = amount.replace(/^-/, "").split(".");
  return `${amount.startsWith("-") ? "−" : ""}$\u00A0${numberFormat.format(BigInt(whole))},${cents}`;
}

export function WrappedArs({
  amount,
  prefix = "",
}: {
  readonly amount: string;
  readonly prefix?: string;
}) {
  const [first, ...groups] = ars(amount).split(".");
  return (
    <>
      <span className="wrapped-ars-part">
        {prefix}
        {first}
      </span>
      {groups.map((group, index) => (
        <Fragment key={index}>
          .<wbr />
          <span className="wrapped-ars-part">{group}</span>
        </Fragment>
      ))}
    </>
  );
}

const timeFormat = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Argentina/Cordoba",
});
export const localDate = (date: string) => timeFormat.format(new Date(date));
export function creditStatusLabel(credit: AccountCredit) {
  if (!credit.reconciled) return "Historial incompleto";
  if (credit.saleLineActive === false) return "Revertido";
  if (credit.remaining === "0.00") return "Agotado";
  if (credit.eligible) return "Retirable";
  return credit.withdrawalAt
    ? `En espera hasta ${localDate(credit.withdrawalAt)}`
    : "En espera";
}
export const methodLabel = (method: string | null) =>
  method === "cash"
    ? "Efectivo"
    : method === "transfer"
      ? "Transferencia"
      : "Sin cobro externo";

export function Figures({
  items,
  className,
}: {
  readonly items: readonly (readonly [string, string | null])[];
  readonly className?: string;
}) {
  return (
    <dl
      className={
        className ? `economic-figures ${className}` : "economic-figures"
      }
    >
      {items.map(([title, value]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>{value === null ? "Pendiente" : ars(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PaymentFigures({
  value,
  externalLabel = "Dinero externo",
  className,
}: {
  readonly value: {
    total: string;
    debit: string | null;
    benefit: string | null;
    external: string | null;
  };
  readonly externalLabel?: string;
  readonly className?: string;
}) {
  return (
    <Figures
      {...(className ? { className } : {})}
      items={[
        ["Total", value.total],
        ["Saldo utilizado", value.debit],
        ["Beneficio aplicado", value.benefit],
        [externalLabel, value.external],
      ]}
    />
  );
}

export function QueryFeedback({
  query,
  retry = true,
}: {
  readonly query: {
    isPending: boolean;
    isError: boolean;
    error: Error | null;
    refetch: () => unknown;
  };
  readonly retry?: boolean;
}) {
  if (query.isPending) return <p role="status">Consultando datos…</p>;
  if (!query.isError) return null;
  return (
    <div className="message message--error" role="alert">
      <p>{query.error?.message ?? "No se pudieron consultar los datos."}</p>
      {retry && (
        <button
          className="button button--quiet"
          type="button"
          onClick={() => void query.refetch()}
        >
          Reintentar consulta
        </button>
      )}
    </div>
  );
}

export function usePage() {
  const [previous, setPrevious] = useState<(string | null)[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  return {
    cursor,
    reset: () => {
      setPrevious([]);
      setCursor(null);
    },
    controls(next: string | null, showSinglePage = false): ReactNode {
      if (!next && !previous.length && !showSinglePage) return null;
      return (
        <PageNavigation
          page={previous.length + 1}
          onPrevious={
            previous.length
              ? () => {
                  setCursor(previous.at(-1) ?? null);
                  setPrevious(previous.slice(0, -1));
                }
              : undefined
          }
          onNext={
            next
              ? () => {
                  setPrevious([...previous, cursor]);
                  setCursor(next);
                }
              : undefined
          }
        />
      );
    },
  };
}

export function SuggestedAccountPicker({
  id,
  allowAll = false,
  showReference = false,
  showArchivedStatus = true,
  clearable = false,
  selectedSupplier = null,
  disabled = false,
  onChoose,
}: {
  readonly id: string;
  readonly allowAll?: boolean;
  readonly showReference?: boolean;
  readonly showArchivedStatus?: boolean;
  readonly clearable?: boolean;
  readonly selectedSupplier?: EconomicSupplier | null;
  readonly disabled?: boolean;
  readonly onChoose: (supplier: EconomicSupplier | null) => void;
}) {
  const [text, setText] = useState("");
  const { term, searching } = useSearchTerm(text);
  const page = usePage();
  const query = useQuery({
    queryKey: ["supplier-accounts", "suggestions", term, page.cursor],
    enabled: !searching,
    queryFn: ({ signal }) =>
      requestJson<EconomicSupplierList>(
        `${accountsPath}?${new URLSearchParams({ q: term, pageSize: "20", ...(page.cursor ? { after: page.cursor } : {}) })}`,
        { signal },
      ),
  });
  return (
    <SupplierCombobox<EconomicSupplier>
      id={id}
      label="Buscar proveedora por nombre"
      placeholder={
        allowAll
          ? "Todas las proveedoras"
          : "Escribí un nombre completo o parcial"
      }
      maxLength={100}
      disabled={disabled}
      query={text}
      allowAll={allowAll}
      clearable={clearable}
      showSelectionSummary={false}
      selectedSupplier={selectedSupplier}
      data={query.data}
      isLoading={searching || query.isFetching}
      isError={!searching && query.isError}
      errorMessage={query.error?.message}
      getOptionLabel={(supplier) =>
        supplier.name +
        (showArchivedStatus && supplier.archived ? " · Archivada" : "") +
        (showReference ? ` · ${supplier.reference}` : "")
      }
      onQueryChange={(value) => {
        setText(value);
        page.reset();
      }}
      onSelect={onChoose}
      pagination={query.data ? page.controls(query.data.next) : null}
      onRetry={() => void query.refetch()}
    />
  );
}
