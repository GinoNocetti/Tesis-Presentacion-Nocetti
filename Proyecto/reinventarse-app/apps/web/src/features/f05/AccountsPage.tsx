import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import type { EconomicSupplier } from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { WithdrawalPanel } from "../f06/WithdrawalPanel.js";
import { Balance, Calculator } from "./AccountOverview.js";
import { AccountMovementsView } from "./AccountMovementsView.js";
import { MovementConsultation } from "./MovementConsultation.js";
import { StatementView } from "./StatementView.js";
import { useMovementConsultation } from "./movement-consultation.js";
import "./account-overview.css";
import "./movements.css";
import {
  SuggestedAccountPicker,
  QueryFeedback,
  accountsPath,
} from "./shared.js";

export function AccountsPage({
  canRead,
  canStatement,
  canSeeSales,
  canInventory,
  canPayout,
  canAdjust,
  isSocia,
  csrf,
}: {
  readonly canRead: boolean;
  readonly canStatement: boolean;
  readonly canSeeSales: boolean;
  readonly canInventory: boolean;
  readonly canPayout: boolean;
  readonly canAdjust: boolean;
  readonly isSocia: boolean;
  readonly csrf: string;
}) {
  const [params, setParams] = useSearchParams();
  const consultation = useMovementConsultation();
  const [account, setAccount] = useState<EconomicSupplier | null>(null);
  const id = params.get("cuenta");
  const intentId = params.get("retiro");
  const linkedOrigin = params.get("credito");
  const currentAccount = account?.id === id ? account : null;
  const identity = useQuery({
    queryKey: ["supplier-accounts", "identity", id],
    enabled: Boolean(id) && !currentAccount,
    queryFn: ({ signal }) =>
      requestJson<EconomicSupplier>(`${accountsPath}/${id}`, { signal }),
  });
  const selected = currentAccount ?? identity.data;
  const view =
    linkedOrigin || params.get("vista") === "rendicion"
      ? "statement"
      : params.get("vista") === "movimientos"
        ? "movements"
        : "account";
  function setView(next: "account" | "movements" | "statement") {
    const changed = new URLSearchParams(params);
    changed.delete("credito");
    if (next === "account") changed.delete("vista");
    else
      changed.set("vista", next === "statement" ? "rendicion" : "movimientos");
    setParams(changed);
  }
  const focusAccountSearch = useRef(false);
  function chooseAccount() {
    focusAccountSearch.current = true;
    setAccount(null);
    setParams({});
  }
  const activeView =
    !canRead && !canPayout
      ? "statement"
      : view === "statement" && !canStatement
        ? "account"
        : view;
  useEffect(() => {
    if (activeView === "account" && !id && focusAccountSearch.current) {
      focusAccountSearch.current = false;
      document.getElementById("account-search")?.focus();
    }
  }, [activeView, id]);
  function activateAccount(value: EconomicSupplier) {
    setAccount(value);
    setParams({ cuenta: value.id });
  }
  const overview =
    id && canRead && activeView === "account" ? (
      <>
        <Balance
          key={`${id}-balance`}
          id={id}
          canSeeSales={canSeeSales}
          canInventory={canInventory}
          canStatement={canStatement}
        />
        <Calculator key={`${id}-calculator`} id={id} csrf={csrf} />
      </>
    ) : null;
  return (
    <>
      <div
        className="f03-reception-tabs"
        role="group"
        aria-label="Vistas de Saldos y rendición"
      >
        {(canRead || canPayout) && (
          <>
            <button
              className="f03-reception-tabs__button"
              type="button"
              aria-pressed={activeView === "account"}
              onClick={() => setView("account")}
            >
              {canRead ? "Cuenta y saldo" : "Cuenta de proveedora"}
            </button>
            {canRead && (
              <button
                className="f03-reception-tabs__button"
                type="button"
                aria-pressed={activeView === "movements"}
                onClick={() => setView("movements")}
              >
                Movimientos
              </button>
            )}
          </>
        )}
        {canStatement && (
          <button
            className="f03-reception-tabs__button"
            type="button"
            aria-pressed={activeView === "statement"}
            onClick={() => setView("statement")}
          >
            Rendición
          </button>
        )}
      </div>
      {activeView === "account" && (
        <div className="account-overview">
          <section
            className="surface-card account-card economic-panel"
            aria-label="Cuenta de proveedora"
          >
            {!id && canRead && (
              <p>Seleccioná una proveedora para consultar su cuenta.</p>
            )}
            <SuggestedAccountPicker
              key={id ?? "unselected"}
              id="account-search"
              clearable
              onChoose={(value) => {
                if (!value) return;
                activateAccount(value);
                window.requestAnimationFrame(() =>
                  document.getElementById("account-active")?.focus(),
                );
              }}
            />
            {id && (
              <div className="account-identity account-callout">
                {selected ? (
                  <p id="account-active" tabIndex={-1}>
                    <strong>Cuenta activa</strong> ·{" "}
                    <span>
                      {selected.name}
                      {selected.archived ? " · Archivada" : ""}
                    </span>
                  </p>
                ) : (
                  <QueryFeedback query={identity} />
                )}
                <button
                  className="button button--quiet button--small"
                  type="button"
                  onClick={chooseAccount}
                >
                  Cambiar cuenta
                </button>
              </div>
            )}
          </section>
          {canPayout && (id || intentId) ? (
            <WithdrawalPanel
              key={id ?? intentId}
              supplierId={id}
              intentId={intentId}
              csrf={csrf}
              isSocia={isSocia}
              onOpenCredit={(id, account) =>
                consultation.open({ kind: "credito", id, account })
              }
              onConsultWithdrawal={(id) =>
                consultation.open({ kind: "retiro", id })
              }
              onShowWithdrawalResult={(id) =>
                consultation.open(
                  { kind: "retiro", id },
                  { replaceWithdrawalIntent: true },
                )
              }
            >
              {overview}
            </WithdrawalPanel>
          ) : (
            overview
          )}
        </div>
      )}
      {canRead && activeView === "movements" && (
        <AccountMovementsView
          key={id ?? "recent-movements"}
          account={id}
          accountName={selected?.name}
          canSeeSales={canSeeSales}
          canPayout={canPayout}
          canStatement={canStatement}
          chooseAccount={chooseAccount}
          openReference={consultation.open}
        />
      )}
      {canStatement && activeView === "statement" && (
        <StatementView
          key={id ?? "all-credits"}
          account={id}
          accountSupplier={selected}
          canSeeSales={canSeeSales}
          canInventory={canInventory}
          canPayout={canPayout}
          openReference={consultation.open}
        />
      )}
      <MovementConsultation
        {...consultation}
        withinStatement={activeView === "statement"}
        inlineWithdrawal={activeView === "account" && Boolean(intentId)}
        {...{
          csrf,
          canSeeSales,
          canInventory,
          canPayout,
          canStatement,
          canAdjust,
        }}
      />
    </>
  );
}
