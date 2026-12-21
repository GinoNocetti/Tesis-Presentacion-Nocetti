import type { StaffCapability, DirectCash } from "@reinventarse/contracts";
import { Link } from "react-router";
import { useSession } from "../security/session-context.js";
import { AccountsPage } from "./AccountsPage.js";
import { SalesPage } from "./SalesPage.js";
import { CashPage } from "../f06/CashPage.js";
import { cashPermissions } from "../f06/CashOperationsPanel.js";
import "./economics.css";

export function F05Page({
  area,
}: {
  readonly area: "sales" | "accounts" | "cash";
}) {
  const { session } = useSession();
  const can = (capability: StaffCapability) =>
    Boolean(
      session &&
      (session.actor.role === "socia" ||
        session.actor.capabilities.includes(capability)),
    );
  const sales = can("sales.manage");
  const balance = can("supplierAccount.read");
  const statement = can("supplierAccount.statement");
  const payout = can("supplierPayout.manage");
  const cashRead = can("cash.read");
  const kinds = (Object.keys(cashPermissions) as DirectCash["kind"][]).filter(
    (kind) => can(cashPermissions[kind]),
  );
  const permitted =
    area === "sales"
      ? sales
      : area === "accounts"
        ? balance || statement || payout
        : cashRead || kinds.length > 0;
  const title = { sales: "Ventas", accounts: "Saldos", cash: "Caja" }[area];
  return (
    <div className="f05-page">
      {(area !== "sales" || !session || !permitted) && (
        <h1 className={session && permitted ? "visually-hidden" : undefined}>
          {title}
        </h1>
      )}
      {!session ? (
        <p role="status">
          Iniciá sesión para acceder a esta sección.{" "}
          <Link to="/">Ir al inicio</Link>
        </p>
      ) : !permitted ? (
        <p role="alert">
          Tu cuenta no tiene permiso para acceder a esta sección.
        </p>
      ) : area === "sales" ? (
        <SalesPage
          key={session.actor.id}
          actorId={session.actor.id}
          csrf={session.csrfToken}
          canInventory={can("inventory.manage")}
          canStatement={statement}
          canPayout={payout}
          canAdjust={can("supplierBalance.adjust")}
        />
      ) : area === "accounts" ? (
        <AccountsPage
          canRead={balance}
          canStatement={statement}
          canSeeSales={sales}
          canInventory={can("inventory.manage")}
          canPayout={payout}
          canAdjust={can("supplierBalance.adjust")}
          isSocia={session.actor.role === "socia"}
          csrf={session.csrfToken}
        />
      ) : (
        <CashPage
          key={session.actor.id}
          canPayout={payout}
          canCorrect={session.actor.role === "socia"}
          canSeeSales={sales}
          canStatement={statement}
          canAdjust={can("supplierBalance.adjust")}
          canInventory={can("inventory.manage")}
          canRead={cashRead}
          kinds={kinds}
          csrf={session.csrfToken}
          actorId={session.actor.id}
        />
      )}
    </div>
  );
}
