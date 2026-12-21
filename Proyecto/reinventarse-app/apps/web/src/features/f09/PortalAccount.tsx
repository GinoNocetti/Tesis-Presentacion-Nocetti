import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { NavLink, useLocation } from "react-router";
import {
  portalMovementLabels as kindLabel,
  type PortalBalance,
  type PortalSession,
  type PortalCredit,
  type PortalMovements,
  type PortalStatementQuery,
  type SimulationRequest,
} from "@reinventarse/contracts";
import { formatArgentineMoney as money } from "../../shared/ui/format-display.js";
import {
  AdministrativeIconView,
  EditDialog,
  IconActionButton,
  InfoTooltip,
  type AdministrativeIcon,
} from "../../shared/ui/AdministrativeUi.js";
import { ExpandablePanel } from "../../shared/ui/ExpandablePanel.js";
import { DataGrid, type DataGridColumn } from "../../shared/ui/DataGrid.js";
import { FilterDropdown } from "../../shared/ui/FilterDropdown.js";
import { useFeedback } from "../../shared/ui/Feedback.js";
import { PageNavigation } from "../../shared/ui/PageNavigation.js";
import { portalApi, privatePortalKey } from "./portal-api.js";
import { PortalPurchaseReceipt } from "./PortalPurchaseReceipt.js";
import { isDecimalAmountDraft, WrappedArs } from "../f05/shared.js";
import { parsePortalAmount } from "./portal-amount-input.js";

type ActiveSession = NonNullable<PortalSession["session"]>;
type Area = "balances" | "movements" | "statement" | "simulation";
const sections: Record<Area, string> = {
  balances: "Saldos",
  simulation: "Calculadora",
  movements: "Movimientos",
  statement: "Rendición",
};
const icons: Record<Area, AdministrativeIcon> = {
  balances: "tag",
  simulation: "cart",
  movements: "layers",
  statement: "view",
};
const destinations: Record<Area, string> = {
  balances: "/portal",
  movements: "/portal/movimientos",
  statement: "/portal/rendicion",
  simulation: "/portal/calculadora",
};
const portalTimeZone = "America/Argentina/Cordoba";
const date = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "medium",
  timeZone: portalTimeZone,
});
const dateText = (value: string) => date.format(new Date(value));
const dateTime = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "medium",
  timeStyle: "short",
  hourCycle: "h23",
  timeZone: portalTimeZone,
});
const dateTimeText = (value: string) => dateTime.format(new Date(value));
const day = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: portalTimeZone,
});
function localDay(value: Date) {
  const parts = day.formatToParts(value);
  const year = Number(parts.find(({ type }) => type === "year")?.value);
  const month = Number(parts.find(({ type }) => type === "month")?.value);
  const date = Number(parts.find(({ type }) => type === "day")?.value);
  return Date.UTC(year, month - 1, date);
}
function coveredPurchase(debit: string, benefit: string) {
  const cents =
    BigInt(debit.replace(".", "")) + BigInt(benefit.replace(".", ""));
  const value = cents.toString().padStart(3, "0");
  return `${value.slice(0, -2)}.${value.slice(-2)}`;
}
function withdrawalText(origin: PortalBalance["origins"][number]) {
  if (origin.eligible) return "Disponible para retirar";
  if (!origin.withdrawalAt) return "Fecha de retiro pendiente";
  const days =
    (localDay(new Date(origin.withdrawalAt)) - localDay(new Date())) /
    86_400_000;
  const available = `Disponible para retirar desde el ${dateText(origin.withdrawalAt)}`;
  return days > 0
    ? `${available} · faltan ${days} ${days === 1 ? "día" : "días"}`
    : available;
}

function usePages<T extends { next: string | null }>(
  session: ActiveSession,
  resource: string,
  read: (after?: string) => Promise<T>,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: [...privatePortalKey, session.csrfToken, resource],
    queryFn: ({ pageParam }) => read(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next ?? undefined,
    enabled,
    retry: false,
  });
}

function PagedContent({
  query,
  children,
}: {
  query: {
    isPending: boolean;
    isError: boolean;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    isFetchNextPageError: boolean;
    refetch(): Promise<unknown>;
    fetchNextPage(): Promise<unknown>;
  };
  children: ReactNode;
}) {
  if (query.isPending) return <p role="status">Cargando tus datos…</p>;
  if (query.isError && !query.isFetchNextPageError)
    return (
      <div role="alert">
        <p>No pudimos cargar esta consulta.</p>
        <button
          className="button button--quiet"
          type="button"
          onClick={() => void query.refetch()}
        >
          Reintentar
        </button>
      </div>
    );
  return (
    <>
      {children}
      {query.isFetchNextPageError ? (
        <p role="alert">No pudimos cargar más resultados.</p>
      ) : null}
      {query.hasNextPage ? (
        <button
          className="button button--quiet"
          type="button"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? "Cargando…" : "Ver más"}
        </button>
      ) : null}
    </>
  );
}

export function PortalAccount({ session }: { session: ActiveSession }) {
  const { pathname, search } = useLocation();
  const receiptId =
    pathname === destinations.movements
      ? new URLSearchParams(search).get("comprobante")
      : null;
  if (receiptId !== null) {
    return (
      <PortalPurchaseReceipt
        applicationId={receiptId}
        csrfToken={session.csrfToken}
      />
    );
  }
  const areas = Object.keys(sections) as Area[];
  const area =
    areas.find((section) => destinations[section] === pathname) ?? "balances";
  return (
    <>
      <p className="portal-owner">
        Cuenta de <strong>{session.name}</strong>
      </p>
      <nav className="portal-nav" aria-label="Consultas de la cuenta">
        {areas.map((section) => (
          <NavLink
            end
            className="button button--quiet"
            key={section}
            to={destinations[section]}
          >
            <AdministrativeIconView name={icons[section]} />
            {sections[section]}
          </NavLink>
        ))}
      </nav>
      <section className="portal-card" aria-labelledby="portal-section-heading">
        {area !== "movements" && (
          <h2 id="portal-section-heading">{sections[area]}</h2>
        )}
        {area === "balances" ? <Balances session={session} /> : null}
        {area === "movements" ? <Movements session={session} /> : null}
        {area === "statement" ? <Statement session={session} /> : null}
        {area === "simulation" ? <Calculator session={session} /> : null}
      </section>
    </>
  );
}

function Amounts({
  entries,
}: {
  entries: ReadonlyArray<readonly [string, string]>;
}) {
  return (
    <dl className="portal-amounts">
      {entries.map(([label, amount]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{money(amount)}</dd>
        </div>
      ))}
    </dl>
  );
}

function originTitle(origin: { code: string | null; product?: string | null }) {
  return origin.code
    ? (origin.product || "Prenda") + " #" + origin.code
    : "Saldo anterior";
}

function AccountAmounts({
  balance,
}: {
  balance: Pick<PortalBalance, "balance" | "eligible" | "waiting" | "power">;
}) {
  return (
    <dl className="portal-amounts portal-account-amounts">
      {(
        [
          [
            "Saldo monetario total",
            balance.balance,
            "El dinero disponible para retirar más el que todavía está en espera.",
          ],
          [
            "Disponible para retirar",
            balance.eligible,
            "Dinero que ya podés pedirle a Reinventarse que te entregue.",
          ],
          [
            "En espera para retirar",
            balance.waiting,
            "Ya podés usarlo para comprar. Cada saldo indica su propia fecha de retiro.",
          ],
          [
            "Poder de compra",
            balance.power,
            "Cuánto podés comprar hoy usando tu saldo y los beneficios que correspondan.",
          ],
        ] as const
      ).map(([title, value, help]) => (
        <div key={title}>
          <dt>
            {title}{" "}
            <InfoTooltip label={`Sobre ${title.toLowerCase()}`}>
              {help}
            </InfoTooltip>
          </dt>
          <dd>{money(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Balances({ session }: { session: ActiveSession }) {
  const query = usePages(session, "balance", portalApi.balance);
  const balance = query.data?.pages[0];
  const origins = query.data?.pages.flatMap((part) => part.origins) ?? [];
  return (
    <PagedContent query={query}>
      {balance ? (
        <>
          <AccountAmounts balance={balance} />
          <details className="portal-explanation disclosure-motion">
            <summary>Cómo se genera y se usa tu saldo</summary>
            <p>
              Cada vez que vendemos una de tus prendas, el dinero que te
              corresponde se suma a tu cuenta. Podés usarlo para comprar desde
              ese momento o retirarlo cuando se cumpla el plazo de esa prenda.
            </p>
            <div className="portal-balance-example">
              <h3>Ejemplo ilustrativo para una venta de $10.000</h3>
              <ul>
                <li>
                  <AdministrativeIconView name="tag" />
                  <strong>$5.000</strong>
                  <span>se suman a tu cuenta.</span>
                </li>
                <li>
                  <AdministrativeIconView name="arrow-down" />
                  <strong>30 días corridos</strong>
                  <span>desde la venta para retirar ese dinero.</span>
                </li>
                <li>
                  <AdministrativeIconView name="cart" />
                  <strong>$6.000</strong>
                  <span>
                    para comprar desde el primer día, si ese saldo tiene un
                    beneficio del 20 %.
                  </span>
                </li>
              </ul>
              <p>
                Los plazos y beneficios dependen de las condiciones de cada
                saldo.
              </p>
            </div>
          </details>
        </>
      ) : null}
      <h3>Dinero que te queda por prenda o saldo anterior</h3>
      {origins.length ? (
        <ul className="portal-list">
          {origins.map((origin) => (
            <li key={origin.id}>
              <div className="portal-row">
                <strong>{originTitle(origin)}</strong>
                <strong>{money(origin.remaining)}</strong>
              </div>
              <span>{withdrawalText(origin)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p>No tenés créditos pendientes.</p>
      )}
    </PagedContent>
  );
}

type Movement = PortalMovements["items"][number];

function Movements({ session }: { session: ActiveSession }) {
  const { notify } = useFeedback();
  const query = usePages(session, "movements", portalApi.movements);
  const [detail, setDetail] = useState<{
    kind: "credit" | "operation";
    id: string;
    open: boolean;
  }>();
  const [exporting, setExporting] = useState(false);
  const activeExport = useRef<AbortController | null>(null);
  useEffect(() => () => activeExport.current?.abort(), []);
  const creditId = detail?.kind === "credit" ? detail.id : undefined;
  const operationId = detail?.kind === "operation" ? detail.id : undefined;
  const credit = useQuery({
    queryKey: [...privatePortalKey, session.csrfToken, "credit", creditId],
    queryFn: () => portalApi.credit(creditId!),
    enabled: Boolean(creditId && detail?.open),
    retry: false,
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const close = () =>
    setDetail((current) => current && { ...current, open: false });

  async function download() {
    if (activeExport.current) return;
    const controller = new AbortController();
    activeExport.current = controller;
    setExporting(true);
    notify({
      kind: "info",
      title: "Exportando a Excel…",
      message: "",
      dismissible: false,
      recentOnly: true,
    });
    try {
      const file = await portalApi.exportMovements(controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = "reinventarse-movimientos.xlsx";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      if (!controller.signal.aborted) {
        notify({
          kind: "error",
          title: "No pudimos exportar tus movimientos",
          message: "Volvé a intentarlo.",
          dismissible: false,
          recentOnly: true,
        });
      }
    } finally {
      activeExport.current = null;
      if (!controller.signal.aborted) setExporting(false);
    }
  }

  const columns: readonly DataGridColumn<Movement>[] = [
    {
      id: "date",
      label: "Fecha",
      showCompactLabel: true,
      render: (movement) => (
        <time dateTime={movement.at}>{dateText(movement.at)}</time>
      ),
    },
    {
      id: "kind",
      label: "Movimiento",
      render: (movement) => <strong>{kindLabel[movement.kind]}</strong>,
    },
    {
      id: "detail",
      label: "Detalle",
      render: (movement) => (
        <div className="portal-grid-notes">
          {movement.code && <span>{originTitle(movement)}</span>}
          {movement.benefit !== "0.00" && (
            <span>
              Beneficio obtenido en la compra{" "}
              <WrappedArs amount={movement.benefit} />
            </span>
          )}
          {movement.corrected && <span>Incluye una corrección</span>}
        </div>
      ),
    },
    {
      id: "action",
      label: "Consulta",
      render: (movement) => {
        const isOperation =
          movement.kind === "purchase" || movement.kind === "withdrawal";
        const id = isOperation ? movement.id : movement.originId;
        return id ? (
          <button
            className="button button--quiet"
            type="button"
            aria-haspopup="dialog"
            onClick={() =>
              setDetail({
                kind: isOperation ? "operation" : "credit",
                id,
                open: true,
              })
            }
          >
            {movement.kind === "purchase"
              ? "Ver compra"
              : movement.kind === "withdrawal"
                ? "Ver retiro"
                : "Ver crédito"}
            <span className="visually-hidden"> de {dateText(movement.at)}</span>
          </button>
        ) : null;
      },
    },
    {
      id: "balance",
      label: "Saldo resultante",
      align: "end",
      showCompactLabel: true,
      render: ({ resultingBalance }) =>
        resultingBalance === undefined ? (
          "—"
        ) : (
          <WrappedArs amount={resultingBalance} />
        ),
    },
    {
      id: "amount",
      label: "Importe",
      align: "end",
      render: ({ amount }) => (
        <strong
          className={amount.startsWith("-") ? "portal-debit" : "portal-credit"}
        >
          <WrappedArs
            amount={amount}
            prefix={amount.startsWith("-") ? "" : "+ "}
          />
        </strong>
      ),
    },
  ];
  return (
    <>
      <div className="portal-movements-heading">
        <h2 id="portal-section-heading">Movimientos</h2>
        <button
          className="button button--quiet"
          type="button"
          disabled={!items.length || exporting}
          onClick={() => void download()}
        >
          <AdministrativeIconView name="arrow-down" />
          {exporting ? "Preparando Excel…" : "Exportar a Excel"}
        </button>
      </div>
      <PagedContent query={query}>
        {items.length ? (
          <DataGrid
            className="portal-movement-grid"
            label="Movimientos de mi cuenta"
            compactHeading={{ start: "Movimiento", end: "Importe" }}
            columns={columns}
            rows={items}
            rowKey={({ id }) => id}
          />
        ) : (
          <p>Todavía no tenés movimientos.</p>
        )}
      </PagedContent>
      <CreditDetail
        open={Boolean(creditId && detail?.open)}
        credit={credit.data}
        session={session}
        error={credit.isError}
        retry={() => void credit.refetch()}
        close={close}
      />
      <EditDialog
        open={Boolean(operationId && detail?.open)}
        centered
        fitVisualViewport
        title="Detalle de la operación"
        closeLabel="Cerrar detalle de la operación"
        onRequestClose={close}
      >
        <div className="portal-detail">
          {operationId && (
            <Operation
              key={operationId}
              session={session}
              applicationId={operationId}
              open={Boolean(detail?.open)}
              showPurchaseDetails
            />
          )}
        </div>
      </EditDialog>
    </>
  );
}

const statementViews = {
  pending: {
    name: "Créditos pendientes",
    empty: "No tenés créditos pendientes.",
  },
  spent: {
    name: "Créditos utilizados por completo",
    empty: "Todavía no tenés créditos utilizados por completo.",
  },
  all: {
    name: "Todos los créditos",
    empty: "Todavía no tenés créditos para consultar en Rendición.",
  },
} as const;
const statementPageSizes = ["10", "25", "50"] as const;

function Statement({ session }: { session: ActiveSession }) {
  const [options, setOptions] = useState<
    Required<Omit<PortalStatementQuery, "after">>
  >({ view: "pending", page: "1", pageSize: "10" });
  const controls = useRef<HTMLDivElement>(null);
  const query = useQuery({
    queryKey: [...privatePortalKey, session.csrfToken, "statement", options],
    queryFn: () => portalApi.statement(options),
    retry: false,
  });
  const [selected, setSelected] = useState<PortalCredit>();
  const current = query.data;
  const size = Number(options.pageSize);
  const items = current?.origins ?? [];
  const first = current ? (current.page - 1) * size + 1 : 0;
  const pages = current ? Math.ceil(current.total / size) : 0;

  function goToPage(page: number) {
    setOptions((previous) => ({ ...previous, page: String(page) }));
    controls.current?.focus();
  }

  return (
    <>
      <div
        className="portal-statement-controls"
        ref={controls}
        tabIndex={-1}
        role="group"
        aria-label="Filtros y tamaño de página de créditos"
      >
        <div
          className="portal-statement-views"
          role="group"
          aria-label="Vista de créditos"
        >
          {(
            Object.keys(statementViews) as Array<keyof typeof statementViews>
          ).map((view) => (
            <button
              key={view}
              className="button button--quiet button--small"
              type="button"
              aria-pressed={options.view === view}
              onClick={() =>
                setOptions((previous) => ({ ...previous, view, page: "1" }))
              }
            >
              {statementViews[view].name}
            </button>
          ))}
        </div>
        <label className="portal-statement-size">
          Créditos por página
          <FilterDropdown
            value={options.pageSize}
            onChange={(event) => {
              const value = event.currentTarget.value;
              const pageSize = statementPageSizes.find(
                (size) => size === value,
              );
              if (pageSize)
                setOptions((previous) => ({
                  ...previous,
                  pageSize,
                  page: "1",
                }));
            }}
          >
            {statementPageSizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </FilterDropdown>
        </label>
      </div>
      {query.isPending && <p role="status">Cargando tus créditos…</p>}
      {query.isError && (
        <div role="alert">
          <p>No pudimos cargar tus créditos.</p>
          <button
            className="button button--quiet"
            type="button"
            onClick={() => void query.refetch()}
          >
            Reintentar
          </button>
        </div>
      )}
      {current && !current.reconciled ? (
        <p role="status" className="portal-notice">
          Hay créditos cuya rendición requiere revisión. Consultá al personal de
          Reinventarse.
        </p>
      ) : null}
      {items.length ? (
        <ul className="portal-list portal-statement-list">
          {items.map((origin) => (
            <li key={origin.id}>
              <div className="portal-row">
                <strong>{originTitle(origin)}</strong>
                <span>{dateText(origin.creditedAt)}</span>
              </div>
              {origin.corrected ? <span>Crédito rectificado</span> : null}
              {origin.reversed ? <span>Crédito revertido</span> : null}
              <Amounts
                entries={[
                  [
                    origin.code
                      ? "Recibiste por la venta"
                      : "Saldo anterior acreditado",
                    origin.initial,
                  ],
                  ["Todavía te queda", origin.remaining],
                ]}
              />
              <button
                className="button button--quiet"
                type="button"
                aria-haspopup="dialog"
                onClick={() => setSelected(origin)}
              >
                Ver detalle
                <span className="visually-hidden">
                  {" "}
                  de {originTitle(origin)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        current && <p role="status">{statementViews[options.view].empty}</p>
      )}
      {current && items.length > 0 && (
        <div className="portal-statement-footer">
          <p role="status">
            Mostrando {first}–{first + items.length - 1} de {current.total}{" "}
            {current.total === 1 ? "crédito" : "créditos"}
          </p>
          {pages > 1 && (
            <PageNavigation
              page={current.page}
              totalPages={pages}
              label="Paginación de créditos"
              onPrevious={
                current.page > 1 ? () => goToPage(current.page - 1) : undefined
              }
              onNext={
                current.page < pages
                  ? () => goToPage(current.page + 1)
                  : undefined
              }
            />
          )}
        </div>
      )}
      <CreditDetail
        open={Boolean(selected)}
        credit={selected}
        session={session}
        close={() => setSelected(undefined)}
      />
    </>
  );
}

function CreditDetail({
  open,
  credit: selected,
  session,
  close,
  error,
  retry,
}: {
  open: boolean;
  credit: PortalCredit | undefined;
  session: ActiveSession;
  close: () => void;
  error?: boolean;
  retry?: () => void;
}) {
  return (
    <EditDialog
      open={open}
      centered
      fitVisualViewport
      title={selected ? originTitle(selected) : "Detalle del saldo"}
      closeLabel="Cerrar detalle del saldo"
      onRequestClose={close}
    >
      <div className="portal-detail">
        {selected ? (
          <>
            <p>
              {selected.code
                ? "Acreditado por la venta el "
                : "Saldo anterior acreditado el "}
              <time dateTime={selected.creditedAt}>
                {dateTimeText(selected.creditedAt)}
              </time>
            </p>
            <Amounts
              entries={[
                [
                  selected.code
                    ? "Dinero que recibiste por la venta"
                    : "Saldo anterior acreditado",
                  selected.initial,
                ],
                ["Dinero que usaste para comprar", selected.purchased],
                ["Dinero que retiraste", selected.withdrawn],
                ["Dinero que todavía te queda", selected.remaining],
                ["Beneficio que aprovechaste al comprar", selected.benefit],
              ]}
            />
            {selected.benefit !== "0.00" ? (
              <p className="portal-notice">
                Usaste {money(selected.purchased)} de tu saldo y obtuviste{" "}
                {money(selected.benefit)} de beneficio. Juntos cubrieron{" "}
                {money(coveredPurchase(selected.purchased, selected.benefit))}{" "}
                de tus compras.
              </p>
            ) : null}
            <h3>Cómo usaste este saldo</h3>
            <Applications
              key={selected.id}
              session={session}
              originId={selected.id}
              corrected={selected.corrected}
            />
          </>
        ) : error ? (
          <>
            <p role="alert">No pudimos cargar el detalle del saldo.</p>
            <button
              className="button button--quiet"
              type="button"
              onClick={retry}
            >
              Reintentar
            </button>
          </>
        ) : (
          <p role="status">Cargando detalle…</p>
        )}
      </div>
    </EditDialog>
  );
}

function Applications({
  session,
  originId,
  corrected,
}: {
  session: ActiveSession;
  originId: string;
  corrected: boolean;
}) {
  const operationGroup = useId();
  const query = usePages(session, "applications-" + originId, (after) =>
    portalApi.applications(originId, after),
  );
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <div className="portal-applications">
      <PagedContent query={query}>
        {items.length ? (
          <ul className="portal-list portal-credit-operations">
            {items.map((item) => (
              <li key={item.id}>
                <div className="portal-row">
                  <strong>{kindLabel[item.kind]}</strong>
                  <strong>{money(item.debit)}</strong>
                </div>
                <span>
                  <time dateTime={item.at}>{dateTimeText(item.at)}</time>
                </span>
                {item.benefit !== "0.00" ? (
                  <span>Beneficio usado {money(item.benefit)}</span>
                ) : null}
                <OperationDisclosure
                  session={session}
                  applicationId={item.id}
                  group={operationGroup}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p>Este crédito todavía no tiene aplicaciones.</p>
        )}
      </PagedContent>
      {corrected ? <Revisions session={session} originId={originId} /> : null}
    </div>
  );
}

function Revisions({
  session,
  originId,
}: {
  session: ActiveSession;
  originId: string;
}) {
  const query = usePages(session, "revisions-" + originId, (after) =>
    portalApi.revisions(originId, after),
  );
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      <h4>Rectificaciones del crédito</h4>
      <PagedContent query={query}>
        {items.length > 0 ? (
          <ul className="portal-list">
            {items.map((item) => (
              <li key={item.id}>
                <strong>
                  <time dateTime={item.at}>{dateTimeText(item.at)}</time>
                </strong>
                <span>
                  Antes{" "}
                  {item.before === null
                    ? "sin importe disponible"
                    : money(item.before)}
                </span>
                <span>
                  Después{" "}
                  {item.after === null
                    ? "sin importe disponible"
                    : money(item.after)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p>No hay rectificaciones aplicadas a este crédito.</p>
        )}
      </PagedContent>
    </>
  );
}

function OperationDisclosure({
  session,
  applicationId,
  group,
}: {
  session: ActiveSession;
  applicationId: string;
  group: string;
}) {
  const [disclosure, setDisclosure] = useState<"unopened" | "open" | "closed">(
    "unopened",
  );
  return (
    <details
      className="portal-operation disclosure-motion disclosure-chevron"
      name={group}
      onToggle={(event) =>
        setDisclosure(event.currentTarget.open ? "open" : "closed")
      }
    >
      <summary>Ver operación</summary>
      {disclosure !== "unopened" ? (
        <Operation
          session={session}
          applicationId={applicationId}
          open={disclosure === "open"}
        />
      ) : null}
    </details>
  );
}

function Operation({
  session,
  applicationId,
  open,
  showPurchaseDetails = false,
}: {
  session: ActiveSession;
  applicationId: string;
  open: boolean;
  showPurchaseDetails?: boolean;
}) {
  const { notify } = useFeedback();
  const query = usePages(
    session,
    "operation-" + applicationId,
    (after) => portalApi.operation(applicationId, after),
    open,
  );
  const operation = query.data?.pages[0];
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <PagedContent query={query}>
      {operation ? (
        <>
          <p>
            <strong>{kindLabel[operation.kind]}</strong> ·{" "}
            <time dateTime={operation.at}>{dateTimeText(operation.at)}</time>
          </p>
          <div className="portal-reference">
            <span className="portal-reference-id">
              Referencia <code>{operation.reference}</code>
            </span>
            <IconActionButton
              icon="copy"
              label="Copiar referencia"
              hideTooltipAfterClick="until-next-hover"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(operation.reference);
                  notify({
                    kind: "info",
                    title: "Referencia copiada",
                    message: "",
                    dismissible: false,
                    recentOnly: true,
                  });
                } catch {
                  notify({
                    kind: "error",
                    title: "No pudimos copiar la referencia",
                    message: "Podés seleccionarla y copiarla manualmente.",
                    dismissible: false,
                    recentOnly: true,
                  });
                }
              }}
            />
            {showPurchaseDetails && operation.kind === "purchase" && (
              <a
                className="button button--quiet portal-receipt-link"
                href={`${destinations.movements}?comprobante=${encodeURIComponent(applicationId)}`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Ver comprobante (abre en otra pestaña)"
                onClick={() =>
                  notify({
                    kind: "info",
                    title: "Abriendo comprobante…",
                    message: "",
                    dismissible: false,
                    recentOnly: true,
                  })
                }
              >
                Ver comprobante
              </a>
            )}
          </div>
          <Amounts
            entries={
              operation.kind === "purchase"
                ? [
                    ["Saldo utilizado en esta compra", operation.debit],
                    ["Beneficio aplicado", operation.benefit],
                    [
                      "Total cubierto mediante saldo y beneficio",
                      coveredPurchase(operation.debit, operation.benefit),
                    ],
                  ]
                : [["Dinero retirado", operation.debit]]
            }
          />
          {showPurchaseDetails && operation.purchasedProducts.length > 0 && (
            <>
              <h3>Prendas de la compra</h3>
              <ul className="portal-list">
                {operation.purchasedProducts.map((product, index) => (
                  <li key={index}>{product}</li>
                ))}
              </ul>
            </>
          )}
          <h4>
            {operation.kind === "withdrawal"
              ? "Importe retirado de cada crédito"
              : "¿De dónde salió el saldo utilizado?"}
          </h4>
          <ul className="portal-list">
            {items.map((item) => (
              <li key={item.id}>
                <div className="portal-row">
                  <strong>
                    {operation.kind === "withdrawal" && !item.code
                      ? "Crédito de saldo anterior"
                      : originTitle(item)}
                  </strong>
                  <strong>{money(item.debit)}</strong>
                </div>
                {operation.kind === "purchase" && item.benefit !== "0.00" ? (
                  <span>Beneficio aplicado {money(item.benefit)}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </PagedContent>
  );
}

function Calculator({ session }: { session: ActiveSession }) {
  const [mode, setMode] = useState<SimulationRequest["mode"]>("price");
  const [amount, setAmount] = useState("");
  const balanceQuery = usePages(session, "balance", portalApi.balance);
  const balance = balanceQuery.data?.pages[0];
  const value = parsePortalAmount(amount);
  const positive = value !== null && value !== "0.00";
  const exceedsBalance = Boolean(
    mode === "balance" &&
    value &&
    positive &&
    balance &&
    BigInt(value.replace(".", "")) > BigInt(balance.balance.replace(".", "")),
  );
  const valid = positive && !exceedsBalance;
  const simulation = useMutation({
    gcTime: 0,
    mutationFn: (input: SimulationRequest) =>
      portalApi.simulate(input, session.csrfToken),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || !value || simulation.isPending) return;
    simulation.mutate({ mode, amount: value });
  }
  function changeAmount(next: string) {
    if (next === amount) return;
    setAmount(next);
    simulation.reset();
  }
  if (!balance || (balanceQuery.isError && !balanceQuery.isFetchNextPageError))
    return <PagedContent query={balanceQuery}>{null}</PagedContent>;
  return (
    <>
      <AccountAmounts balance={balance} />
      <p>
        Simulá cuánto cubre tu saldo y cuánto tendrías que pagar aparte. La
        simulación no modifica tu cuenta.
      </p>
      <form className="portal-form portal-calculator" onSubmit={submit}>
        <fieldset className="portal-modes" disabled={simulation.isPending}>
          <legend>¿Qué querés calcular?</legend>
          {(
            [
              ["price", "Sé cuánto cuesta lo que quiero comprar"],
              ["balance", "Sé cuánto saldo quiero utilizar"],
            ] as const
          ).map(([value, title]) => (
            <label key={value}>
              <input
                type="radio"
                name="portal-mode"
                value={value}
                checked={mode === value}
                onChange={() => {
                  setMode(value);
                  simulation.reset();
                }}
              />{" "}
              {title}
            </label>
          ))}
        </fieldset>
        <div className="portal-calculator-amount">
          <label htmlFor="portal-amount">
            {mode === "price"
              ? "Precio de la compra en pesos"
              : "Saldo que querés usar en pesos"}
          </label>
          <div className="portal-currency">
            <span aria-hidden="true">$</span>
            <input
              id="portal-amount"
              inputMode="decimal"
              value={amount}
              disabled={simulation.isPending}
              aria-invalid={exceedsBalance}
              aria-describedby={
                exceedsBalance ? "portal-amount-error" : undefined
              }
              onFocus={() => {
                const value = parsePortalAmount(amount);
                if (value !== null && money(value).slice(1) === amount) {
                  setAmount(amount.replaceAll(".", ""));
                }
              }}
              onBlur={() => {
                const value = parsePortalAmount(amount);
                if (value !== null) setAmount(money(value).slice(1));
              }}
              onChange={(event) => {
                const next = event.target.value.replace(".", ",");
                if (isDecimalAmountDraft(next)) changeAmount(next);
              }}
              onPaste={(event) => {
                event.preventDefault();
                const input = event.currentTarget;
                const text = event.clipboardData.getData("text");
                const start = input.selectionStart ?? amount.length;
                const end = input.selectionEnd ?? start;
                const pasted = parsePortalAmount(
                  amount.slice(0, start) + text + amount.slice(end),
                );
                if (pasted !== null) changeAmount(pasted.replace(".", ","));
              }}
            />
          </div>
          <button
            className="button"
            type="submit"
            disabled={!valid || simulation.isPending}
          >
            {simulation.isPending ? "Calculando…" : "Simular"}
          </button>
        </div>
      </form>
      <div
        className="portal-calculator-validation"
        data-visible={exceedsBalance}
      >
        <div inert={!exceedsBalance}>
          <div className="portal-error" id="portal-amount-error">
            <div role={exceedsBalance ? "alert" : undefined}>
              <strong>Estás excediendo tu saldo disponible</strong>
              <p>Podés utilizar hasta {money(balance.balance)}</p>
            </div>
            <button
              className="button button--quiet"
              type="button"
              disabled={!exceedsBalance}
              onClick={() => changeAmount(money(balance.balance).slice(1))}
            >
              Utilizar mi saldo máximo
            </button>
          </div>
        </div>
      </div>
      {valid && simulation.isError ? (
        <p role="alert" className="portal-error">
          {simulation.error.message}
        </p>
      ) : null}
      <ExpandablePanel
        content={
          valid && simulation.data ? (
            <div role="status" className="portal-result">
              <p>
                {mode === "price"
                  ? "Valor de la compra"
                  : "Podrías comprar por"}{" "}
                <strong>{money(simulation.data.total)}</strong>
              </p>
              <Amounts
                entries={[
                  ["Saldo que usarías", simulation.data.debit],
                  ["Beneficio", simulation.data.benefit],
                  ["A pagar aparte", simulation.data.external],
                  ["Saldo monetario restante", simulation.data.remaining],
                  ["Poder de compra restante", simulation.data.remainingPower],
                ]}
              />
            </div>
          ) : null
        }
      />
    </>
  );
}
