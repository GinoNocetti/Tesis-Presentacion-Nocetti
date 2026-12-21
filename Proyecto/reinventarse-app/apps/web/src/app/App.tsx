import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BrowserRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router";
import {
  EMPLOYEE_ASSIGNABLE_CAPABILITIES,
  OPENING_FUND_CAPABILITY,
  OPENING_BALANCES_CAPABILITY,
  STAFF_CAPABILITIES,
  type AdminSessionActor,
  type StaffAccount,
  type StaffCapability,
  type StaffList,
  type StaffRole,
} from "@reinventarse/contracts";
import { requestJson } from "../shared/api-client.js";
import { FormField } from "../shared/ui/FormField.js";
import { FeedbackProvider } from "../shared/ui/Feedback.js";
import {
  AdministrativeIconView,
  EditDialog,
  type AdministrativeIcon,
} from "../shared/ui/AdministrativeUi.js";
import googleLogo from "../features/security/google-g.png";
import { FilterDropdown } from "../shared/ui/FilterDropdown.js";
import "../features/security/access.css";
import {
  SessionProvider,
  useSession,
} from "../features/security/session-context.js";
import { F03Page } from "../features/f03/F03Page.js";
import { canOpenReports } from "../features/f08/report-access.js";
const ManagementHomePage = lazy(async () => ({
  default: (await import("../features/management-home/ManagementHomePage.js")).ManagementHomePage,
}));
const EconomicPage = lazy(async () => ({
  default: (await import("../features/f04/EconomicPage.js")).EconomicPage,
}));
const F05Page = lazy(async () => ({
  default: (await import("../features/f05/F05Page.js")).F05Page,
}));
const ReportsPage = lazy(async () => ({
  default: (await import("../features/f08/ReportsPage.js")).ReportsPage,
}));
const PortalPage = lazy(async () => ({
  default: (await import("../features/f09/PortalPage.js")).PortalPage,
}));
const ShopPage = lazy(async () => ({
  default: (await import("../features/f10/ShopPage.js")).ShopPage,
}));
const CatalogManagement = lazy(async () => ({
  default: (await import("../features/f10/CatalogManagement.js"))
    .CatalogManagement,
}));
const OrdersPage = lazy(async () => ({
  default: (await import("../features/f11/OrdersPage.js")).OrdersPage,
}));

const capabilityLabels: Record<StaffCapability, string> = {
  "security.staff.manage": "Administrar accesos de personal",
  "suppliers.read": "Consultar proveedoras",
  "inventory.manage": "Gestionar inventario",
  "sales.manage": "Gestionar ventas",
  "orders.manage": "Gestionar pedidos",
  "supplierPayout.manage": "Gestionar pagos a proveedoras",
  "supplierBalance.adjust": "Corregir saldos de proveedoras",
  "supplierAccount.read": "Consultar cuentas de proveedoras",
  "supplierAccount.statement": "Preparar rendiciones de proveedoras",
  "campaigns.manage": "Gestionar campañas",
  "priceList.manage": "Gestionar lista de precios",
  "catalog.manage": "Gestionar catálogo",
  "providerLinks.manage": "Gestionar vínculos de proveedoras",
  "cash.read": "Consultar Caja",
  [OPENING_FUND_CAPABILITY]: "Registrar el fondo inicial de Caja",
  [OPENING_BALANCES_CAPABILITY]: "Cargar arrastres en la puesta en marcha",
  "cash.expense.manage": "Registrar gastos de Caja",
  "cash.contribution.manage": "Registrar aportes a Caja",
  "cash.transfer.manage": "Registrar traslados de Caja",
  "cash.partnerPayout.manage": "Gestionar retiros de socias",
  "businessPercentages.manage": "Gestionar porcentajes comerciales",
  "reports.export": "Exportar informes",
};

type ManagementNavItem = {
  readonly label: string;
  readonly path: string;
  readonly icon: AdministrativeIcon;
};

function managementNavigation(actor?: AdminSessionActor): ManagementNavItem[] {
  const isSocia = actor?.role === "socia";
  const can = (capability: StaffCapability) =>
    Boolean(
      actor && (isSocia || actor.capabilities.includes(capability)),
    );
  return [
    ...(isSocia ? [{ label: "Inicio", path: "/gestion", icon: "home" as const }] : []),
    ...(can("sales.manage")
      ? [{ label: "Ventas", path: "/gestion/ventas", icon: "cart" as const }]
      : []),
    ...(can("suppliers.read")
      ? [
          {
            label: "Proveedoras",
            path: "/gestion/proveedoras",
            icon: "people" as const,
          },
        ]
      : []),
    ...(can("suppliers.read") && can("inventory.manage")
      ? [
          {
            label: "Recepción",
            path: "/gestion/recepcion",
            icon: "package-plus" as const,
          },
        ]
      : []),
    ...(can("inventory.manage")
      ? [
          {
            label: "Inventario",
            path: "/gestion/inventario",
            icon: "layers" as const,
          },
        ]
      : []),
    ...(can("cash.read") ||
    can("cash.expense.manage") ||
    can("cash.contribution.manage") ||
    can("cash.transfer.manage")
      ? [{ label: "Caja", path: "/gestion/caja", icon: "wallet" as const }]
      : []),
    ...(can("supplierAccount.read") ||
    can("supplierAccount.statement") ||
    can("supplierPayout.manage")
      ? [
          {
            label: "Saldos y rendición",
            path: "/gestion/saldos",
            icon: "hand-coins" as const,
          },
        ]
      : []),
    ...(can("priceList.manage")
      ? [
          {
            label: "Tarifario",
            path: "/gestion/tarifario",
            icon: "tags" as const,
          },
        ]
      : []),
    ...(can("campaigns.manage")
      ? [
          {
            label: "Promociones",
            path: "/gestion/promociones",
            icon: "campaigns" as const,
          },
        ]
      : []),
    ...(actor && canOpenReports(actor)
      ? [
          {
            label: "Reportes",
            path: "/gestion/reportes",
            icon: "chart-trend" as const,
          },
        ]
      : []),
    ...(can("catalog.manage")
      ? [
          {
            label: "Catálogo público",
            path: "/gestion/catalogo",
            icon: "store" as const,
          },
        ]
      : []),
    ...(can("orders.manage")
      ? [
          {
            label: "Pedidos",
            path: "/gestion/pedidos",
            icon: "clipboard-list" as const,
          },
        ]
      : []),
    ...(can("businessPercentages.manage")
      ? [
          {
            label: "Porcentajes comerciales",
            path: "/gestion/porcentajes",
            icon: "percent" as const,
          },
        ]
      : []),
    ...(can("cash.read") || can(OPENING_FUND_CAPABILITY)
      ? [
          {
            label: "Fondo inicial",
            path: "/gestion/fondo-inicial",
            icon: "landmark" as const,
          },
        ]
      : []),
    ...(isSocia
      ? [{ label: "Personal", path: "/personal", icon: "contact" as const }]
      : []),
  ];
}

function PublicAccessLinks() {
  return (
    <nav className="public-access-links" aria-label="Accesos públicos">
      <Link className="button button--quiet" to="/portal">
        Portal de proveedoras
      </Link>
      <Link className="button button--quiet" to="/tienda/catalogo">
        Catálogo
      </Link>
    </nav>
  );
}

function ManagementSidebar({
  collapsed,
  onToggle,
  mobileOpen,
  onToggleMobile,
  onCloseMobile,
}: {
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  readonly mobileOpen: boolean;
  readonly onToggleMobile: () => void;
  readonly onCloseMobile: () => void;
}) {
  const { session, signOut } = useSession();
  const mobileToggleRef = useRef<HTMLButtonElement>(null);
  const mobileWasOpenRef = useRef(false);
  const location = useLocation();
  const items = managementNavigation(session?.actor);
  const currentPath = location.pathname.replace(/\/+$/, "") || "/";

  useEffect(() => {
    if (mobileWasOpenRef.current && !mobileOpen) {
      mobileToggleRef.current?.focus();
    }
    mobileWasOpenRef.current = mobileOpen;
  }, [mobileOpen]);

  return (
    <aside
      className={`management-sidebar${collapsed ? " management-sidebar--collapsed" : ""}${mobileOpen ? " management-sidebar--mobile-open" : ""}`}
    >
      <div className="management-sidebar__brand">
        <Link
          className="management-sidebar__logo"
          to={items[0]?.path ?? "/gestion"}
          aria-label={session?.actor.role === "socia" ? "Reinventarse, Inicio de Gestión" : "Reinventarse, Gestión"}
          onClick={onCloseMobile}
        >
          <span className="brand__mark" aria-hidden="true">
            R
          </span>
          <span className="management-sidebar__name">Reinventarse</span>
        </Link>
        <button
          className="management-sidebar__toggle management-sidebar__toggle--desktop"
          type="button"
          aria-label={collapsed ? "Desplegar menú" : "Recoger menú"}
          aria-expanded={!collapsed}
          aria-controls="management-navigation"
          title={collapsed ? "Desplegar menú" : "Recoger menú"}
          onClick={onToggle}
        >
          <AdministrativeIconView
            name={collapsed ? "chevron-right" : "chevron-left"}
          />
        </button>
        <button
          ref={mobileToggleRef}
          className="management-sidebar__toggle management-sidebar__toggle--mobile"
          type="button"
          aria-label={mobileOpen ? "Cerrar menú" : "Abrir menú"}
          aria-expanded={mobileOpen}
          aria-controls="management-navigation"
          onClick={onToggleMobile}
        >
          <AdministrativeIconView name={mobileOpen ? "close" : "menu"} />
        </button>
      </div>
      <nav
        id="management-navigation"
        className="management-nav"
        aria-label="Módulos de Gestión"
      >
        {items.map((item) => {
          const active =
            item.path === "/gestion"
              ? currentPath === "/gestion"
              : currentPath === item.path ||
                currentPath.startsWith(`${item.path}/`);
          return (
            <Link
              key={item.path}
              className={`management-nav__link${active ? " management-nav__link--active" : ""}`}
              to={item.path}
              aria-label={item.label}
              title={collapsed && !mobileOpen ? item.label : undefined}
              aria-current={active ? "page" : undefined}
              onClick={onCloseMobile}
            >
              <AdministrativeIconView name={item.icon} />
              <span className="management-nav__label">{item.label}</span>
              <span className="management-nav__tooltip" aria-hidden="true">
                {item.label}
              </span>
            </Link>
          );
        })}
      </nav>
      {session ? (
        <details className="management-account" open>
          <summary className="management-account__summary">
            <span>Cuenta</span>
            <span className="management-account__identity">
              {session.actor.role === "socia" ? "Socia" : "Empleada"}
            </span>
          </summary>
          <div className="management-account__actions">
            <PublicAccessLinks />
            <button
              className="button button--quiet button--danger-quiet"
              type="button"
              onClick={() => void signOut()}
              aria-label={`Cerrar sesión de ${session.actor.email}`}
            >
              Cerrar sesión
            </button>
          </div>
        </details>
      ) : null}
    </aside>
  );
}

function PageFrame({ children }: { readonly children: React.ReactNode }) {
  const { session, isLoading, signOut, message } = useSession();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const location = useLocation();
  const mainContent = useRef<HTMLElement>(null);
  const previousPath = useRef(location.pathname);
  const isManagementPage =
    location.pathname.startsWith("/gestion") ||
    location.pathname === "/personal";
  const isSignInPage = location.pathname === "/" && !session;

  useLayoutEffect(() => {
    const changedModule = previousPath.current !== location.pathname;
    previousPath.current = location.pathname;
    if (
      !isManagementPage ||
      !changedModule ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const entrance = mainContent.current?.animate?.(
      [{ opacity: 0.78 }, { opacity: 1 }],
      { duration: 160, easing: "ease-out" },
    );
    return () => entrance?.cancel();
  }, [isManagementPage, location.pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [mobileMenuOpen]);

  if (isManagementPage && !isLoading && !session) {
    return <Navigate to="/" replace />;
  }

  const pageContent = (
    <>
      <header
        className={`app-header${isManagementPage ? " app-header--management" : ""}${isSignInPage ? " access-header" : ""}`}
      >
        <div className="topbar">
          {!isManagementPage ? (
            <Link className="brand" to="/" aria-label="Reinventarse, inicio">
              <span className="brand__mark" aria-hidden="true">
                R
              </span>
              <span>Reinventarse</span>
            </Link>
          ) : session ? (
            <div className="topbar__identity" aria-label="Sesión activa">
              <span className="topbar__identity-name">
                {session.actor.displayName || session.actor.email}
              </span>
              <span className="role-chip">
                {session.actor.role === "socia" ? "Socia" : "Empleada"}
              </span>
            </div>
          ) : null}
          <div className="topbar__actions">
            {(isSignInPage || session) && <PublicAccessLinks />}
            {session ? (
              <button
                className="button button--quiet button--danger-quiet"
                type="button"
                onClick={() => void signOut()}
                aria-label={`Cerrar sesión de ${session.actor.email}`}
              >
                Cerrar sesión
              </button>
            ) : null}
          </div>
        </div>
        {session && !isManagementPage ? (
          <nav className="session-line" aria-label="Navegación principal">
            <div className="session-line__identity" aria-label="Sesión activa">
              <span className="session-line__name">
                {session.actor.displayName || session.actor.email}
              </span>
              <span className="role-chip">
                {session.actor.role === "socia" ? "Socia" : "Empleada"}
              </span>
            </div>
            <div className="session-line__links">
              {session.actor.role === "socia" ? (
                <Link
                  className={
                    location.pathname === "/personal"
                      ? "nav-link nav-link--active"
                      : "nav-link"
                  }
                  to="/personal"
                  aria-current={
                    location.pathname === "/personal" ? "page" : undefined
                  }
                >
                  Personal
                </Link>
              ) : null}
              {session.actor.role === "socia" ||
              session.actor.capabilities.some((capability) =>
                [
                  "suppliers.read",
                  "inventory.manage",
                  "priceList.manage",
                  "campaigns.manage",
                  "sales.manage",
                  "orders.manage",
                  "supplierAccount.read",
                  "supplierAccount.statement",
                  "supplierPayout.manage",
                  "cash.read",
                  "cash.expense.manage",
                  "cash.contribution.manage",
                  "cash.transfer.manage",
                  OPENING_FUND_CAPABILITY,
                ].includes(capability),
              ) ? (
                <Link
                  className={
                    location.pathname.startsWith("/gestion")
                      ? "nav-link nav-link--active"
                      : "nav-link"
                  }
                  to="/gestion"
                  aria-current={
                    location.pathname === "/gestion" ? "page" : undefined
                  }
                >
                  Gestión F03
                </Link>
              ) : null}
            </div>
          </nav>
        ) : null}
      </header>
      <main
        ref={mainContent}
        className={`page-shell${isManagementPage ? " page-shell--management" : ""}${isSignInPage ? " access-shell" : ""}`}
        id="main-content"
        tabIndex={-1}
      >
        {message && location.pathname !== "/" ? (
          <p className="message message--error" role="alert">
            {message}
          </p>
        ) : null}
        {children}
      </main>
    </>
  );

  return (
    <div className="app-frame">
      <a className="skip-link" href="#main-content">
        Saltar al contenido
      </a>
      {isManagementPage ? (
        <div
          className={`management-shell${sidebarCollapsed ? " management-shell--collapsed" : ""}`}
        >
          {mobileMenuOpen ? (
            <button
              className="management-mobile-backdrop"
              type="button"
              aria-label="Cerrar menú"
              onClick={() => setMobileMenuOpen(false)}
            />
          ) : null}
          <ManagementSidebar
            collapsed={sidebarCollapsed}
            onToggle={() => setSidebarCollapsed((current) => !current)}
            mobileOpen={mobileMenuOpen}
            onToggleMobile={() => setMobileMenuOpen((current) => !current)}
            onCloseMobile={() => setMobileMenuOpen(false)}
          />
          <div className="management-workspace">{pageContent}</div>
        </div>
      ) : (
        pageContent
      )}
    </div>
  );
}

function SignInPage() {
  const { session, isLoading, googleStatus, message, signIn } = useSession();
  const [isSigningIn, setIsSigningIn] = useState(false);

  if (isLoading) {
    return (
      <section className="surface-card auth-card" aria-busy="true">
        <p className="state-pill" role="status">
          Comprobando la sesión…
        </p>
      </section>
    );
  }

  if (session) {
    return (
      <section className="surface-card auth-card" aria-labelledby="home-title">
        <h1 id="home-title">Hola, {session.actor.displayName || ""}</h1>
        <p className="intro-copy">
          Ingresaste con una identidad Google vinculada a una cuenta de
          personal.
        </p>
        {session.actor.role === "socia" ? (
          <div className="f03-actions">
            <Link className="button" to="/personal">
              Administrar personal
            </Link>
            <Link className="button button--quiet" to="/gestion">
              Abrir gestión F03
            </Link>
          </div>
        ) : session.actor.capabilities.some((capability) =>
            [
              "suppliers.read",
              "inventory.manage",
              "priceList.manage",
              "campaigns.manage",
              "sales.manage",
              "orders.manage",
              "supplierAccount.read",
              "supplierAccount.statement",
              "supplierPayout.manage",
              "cash.read",
              "cash.expense.manage",
              "cash.contribution.manage",
              "cash.transfer.manage",
              OPENING_FUND_CAPABILITY,
            ].includes(capability),
          ) ? (
          <Link className="button" to="/gestion">
            Abrir gestión F03
          </Link>
        ) : (
          <section className="notice-card" aria-labelledby="modules-title">
            <h2 id="modules-title">Acceso de personal habilitado</h2>
            <p>
              Los módulos disponibles dependen de los permisos de tu cuenta.
            </p>
            <CapabilitySummary capabilities={session.actor.capabilities} />
          </section>
        )}
      </section>
    );
  }

  return (
    <section
      className="surface-card access-card"
      aria-labelledby="welcome-title"
    >
      <div className="access-card__art" aria-hidden="true" />
      <div className="access-card__content">
        <h1 id="welcome-title">Ingresar a Reinventarse</h1>
        <p className="intro-copy">
          Usá la cuenta de Google que Reinventarse habilitó para tu acceso a
          Gestión.
        </p>
        {message ? (
          <p className="message message--error" role="alert">
            {message}
          </p>
        ) : googleStatus === "unavailable" ? (
          <p className="message message--error" role="alert">
            No pudimos preparar el acceso con Google. Podés volver a conectarte.
          </p>
        ) : null}
        <button
          className="button access-card__google"
          type="button"
          disabled={isSigningIn || googleStatus === "preparing"}
          onClick={() => {
            setIsSigningIn(true);
            void signIn().finally(() => setIsSigningIn(false));
          }}
        >
          <span className="access-card__google-mark">
            <img src={googleLogo} alt="" width="24" height="24" />
          </span>
          {isSigningIn || googleStatus === "preparing"
            ? "Conectando con Google…"
            : googleStatus === "unavailable"
              ? "Reintentar conexión"
              : "Ingresar con Google"}
        </button>
      </div>
    </section>
  );
}

function CapabilitySummary({
  capabilities,
}: {
  readonly capabilities: readonly StaffCapability[];
}) {
  if (capabilities.length === 0)
    return <p>No hay facultades operativas asignadas.</p>;
  return (
    <div>
      <h3>Facultades registradas</h3>
      <ul className="capability-list">
        {capabilities.map((capability) => (
          <li key={capability}>{capabilityLabels[capability]}</li>
        ))}
      </ul>
    </div>
  );
}

function StaffManagementPage() {
  const { session } = useSession();
  const queryClient = useQueryClient();
  const staffQuery = useQuery({
    queryKey: ["staff", "list", 1],
    queryFn: () => requestJson<StaffList>("/api/v1/staff?page=1&pageSize=100"),
    enabled: session?.actor.role === "socia",
    staleTime: 0,
  });
  const createMutation = useMutation({
    mutationFn: (input: {
      email: string;
      role: StaffRole;
      capabilities: StaffCapability[];
    }) =>
      requestJson<StaffAccount>("/api/v1/staff", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": session?.csrfToken ?? "",
        },
        body: JSON.stringify(input),
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["staff", "list"] }),
  });
  const updateMutation = useMutation({
    mutationFn: (input: {
      id: string;
      body: {
        role?: StaffRole;
        capabilities?: StaffCapability[];
        isEnabled?: boolean;
      };
    }) =>
      requestJson<StaffAccount>(`/api/v1/staff/${input.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": session?.csrfToken ?? "",
        },
        body: JSON.stringify(input.body),
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["staff", "list"] }),
  });

  if (!session) {
    return (
      <section
        className="surface-card staff-page"
        aria-labelledby="session-required-title"
      >
        <p className="eyebrow">Sesión requerida</p>
        <h1 id="session-required-title">Iniciá sesión para continuar</h1>
        <p>Esta pantalla requiere una cuenta de personal habilitada.</p>
        <Link to="/">Ir al inicio de sesión</Link>
      </section>
    );
  }

  if (session.actor.role !== "socia") {
    return (
      <section
        className="surface-card staff-page"
        aria-labelledby="denied-title"
      >
        <p className="eyebrow">Acceso restringido</p>
        <h1 id="denied-title">No tenés permiso para administrar personal</h1>
        <p>
          Solo una Socia habilitada puede consultar o modificar estos accesos.
        </p>
        <Link to="/">Volver al inicio</Link>
      </section>
    );
  }

  return (
    <section
      className="surface-card staff-page personal-page"
      aria-labelledby="staff-title"
    >
      <p className="eyebrow">Administración de accesos</p>
      <h1 id="staff-title" className="visually-hidden">
        Personal
      </h1>
      <p className="intro-copy">
        Una Socia vincula la cuenta Google verificada y asigna el perfil de acceso.
      </p>

      <details className="personal-link">
        <summary>
          Vincular una cuenta Google
          <AdministrativeIconView name="chevron-right" />
        </summary>
        <StaffCreateForm
          pending={createMutation.isPending}
          error={createMutation.error}
          onCreate={(input) => createMutation.mutateAsync(input)}
        />
      </details>

      <div className="staff-list" aria-labelledby="staff-list-title">
        <h2 id="staff-list-title">Cuentas vinculadas</h2>
        {staffQuery.isPending ? <p role="status">Cargando cuentas…</p> : null}
        {staffQuery.isError ? (
          <p className="message message--error" role="alert">
            {staffQuery.error.message}
          </p>
        ) : null}
        {staffQuery.data?.data.length === 0 ? (
          <p>Aún no hay cuentas vinculadas.</p>
        ) : null}
        {staffQuery.data?.data.map((account) => (
          <StaffEditor
            key={account.id}
            account={account}
            isCurrent={account.id === session.actor.id}
            pending={updateMutation.isPending}
            onEdit={() => updateMutation.reset()}
            error={
              updateMutation.variables?.id === account.id
                ? updateMutation.error
                : null
            }
            onUpdate={(body) =>
              updateMutation.mutateAsync({ id: account.id, body })
            }
          />
        ))}
      </div>
    </section>
  );
}

function StaffCreateForm({
  pending,
  error,
  onCreate,
}: {
  readonly pending: boolean;
  readonly error: Error | null;
  readonly onCreate: (input: {
    email: string;
    role: StaffRole;
    capabilities: StaffCapability[];
  }) => Promise<unknown>;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<StaffRole>("empleada");
  const [capabilities, setCapabilities] = useState<StaffCapability[]>([]);
  const [success, setSuccess] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSuccess(false);
    try {
      await onCreate({
        email: email.trim(),
        role,
        capabilities: role === "socia" ? [] : capabilities,
      });
      setEmail("");
      setRole("empleada");
      setCapabilities([]);
      setSuccess(true);
    } catch {
      // The shared mutation exposes the normalized error below.
    }
  }

  return (
    <form className="staff-form" onSubmit={(event) => void submit(event)}>
      <div className="staff-create-identity">
        <FormField
          id="staff-email"
          label="Correo Google verificado"
          type="email"
          autoComplete="email"
          required
          maxLength={320}
          value={email}
          onClear={() => setEmail("")}
          onChange={(event) => setEmail(event.currentTarget.value)}
          hint="Primero, la persona debe elegir su cuenta en «Ingresar con Google» desde el inicio de Gestión. Hasta que una Socia la vincule, Gestión mostrará que aún no tiene acceso."
        />
        <label className="form-field" htmlFor="staff-role">
          <span>Perfil</span>
          <FilterDropdown
            id="staff-role"
            value={role}
            onChange={(event) => {
              setRole(event.currentTarget.value as StaffRole);
              setCapabilities([]);
            }}
          >
            <option value="empleada">Empleada</option>
            <option value="socia">Socia</option>
          </FilterDropdown>
        </label>
      </div>
      {role === "empleada" ? (
        <CapabilityPicker
          idPrefix="new-staff"
          selected={capabilities}
          onChange={setCapabilities}
        />
      ) : (
        <p className="form-field__hint">
          El perfil Socia incluye las facultades administrativas.
        </p>
      )}
      {error ? (
        <p className="message message--error" role="alert">
          {error.message}
        </p>
      ) : null}
      {success ? (
        <p className="message message--success" role="status">
          La cuenta quedó vinculada.
        </p>
      ) : null}
      <button className="button" type="submit" disabled={pending}>
        {pending ? "Vinculando…" : "Vincular cuenta"}
      </button>
    </form>
  );
}

function StaffEditor({
  account,
  isCurrent,
  pending,
  error,
  onEdit,
  onUpdate,
}: {
  readonly account: StaffAccount;
  readonly isCurrent: boolean;
  readonly pending: boolean;
  readonly error: Error | null;
  readonly onEdit: () => void;
  readonly onUpdate: (body: {
    role?: StaffRole;
    capabilities?: StaffCapability[];
    isEnabled?: boolean;
  }) => Promise<unknown>;
}) {
  const [role, setRole] = useState<StaffRole>(account.role);
  const [capabilities, setCapabilities] = useState<StaffCapability[]>(
    account.capabilities,
  );
  const [enabled, setEnabled] = useState(account.isEnabled);
  const [success, setSuccess] = useState(false);
  const [editing, setEditing] = useState(false);
  const name = account.displayName || account.email;
  const roleName = account.role === "socia" ? "Socia" : "Empleada";

  function openEditor() {
    onEdit();
    setRole(account.role);
    setCapabilities(account.capabilities);
    setEnabled(account.isEnabled);
    setSuccess(false);
    setEditing(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSuccess(false);
    try {
      await onUpdate({
        role,
        capabilities: role === "socia" ? [] : capabilities,
        isEnabled: enabled,
      });
      setSuccess(true);
      setEditing(false);
    } catch {
      // The shared mutation exposes the normalized error below.
    }
  }

  return (
    <article className="staff-card personal-account">
      <div className="personal-account__info">
        <h3>{name}</h3>
        {account.displayName && account.displayName !== account.email ? (
          <p>{account.email}</p>
        ) : null}
        <span
          className={`status-label status-label--${account.isEnabled ? "enabled" : "disabled"}`}
        >
          {account.isEnabled ? "Habilitada" : "Deshabilitada"}
        </span>
        <p>Perfil · {roleName}</p>
        {isCurrent ? (
          <p className="form-field__hint">
            Tu propia cuenta. Otra Socia debe administrar tu acceso.
          </p>
        ) : account.role === "socia" ? (
          <p className="form-field__hint">
            El perfil Socia incluye las facultades administrativas.
          </p>
        ) : (
          <>
            <p className="personal-account__count">
              {account.capabilities.length === 1
                ? "1 permiso habilitado"
                : `${account.capabilities.length} permisos habilitados`}
            </p>
            {account.capabilities.length > 0 && (
              <ul
                className="personal-account__capabilities"
                aria-label="Permisos habilitados"
              >
                {account.capabilities.map((capability) => (
                  <li key={capability}>{capabilityLabels[capability]}</li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      {!isCurrent && (
        <button
          className="button button--quiet button--small personal-account__edit"
          type="button"
          onClick={openEditor}
          disabled={pending}
        >
          Editar permisos<span className="visually-hidden"> de {name}</span>
        </button>
      )}
      {success && (
        <p
          className="message message--success personal-account__feedback"
          role="status"
        >
          Cambios guardados. Las sesiones anteriores fueron revocadas.
        </p>
      )}
      {!isCurrent && (
        <EditDialog
          open={editing}
          title="Editar permisos"
          description={
            name === account.email
              ? account.email
              : `${name} · ${account.email}`
          }
          onRequestClose={() => {
            if (!pending) setEditing(false);
          }}
        >
          <form
            className="personal-editor"
            onSubmit={(event) => void submit(event)}
          >
            <div className="personal-editor__fields">
              <span className="role-chip">
                {role === "empleada" ? "Empleada" : "Socia"}
              </span>
              {role === "empleada" ? (
                <CapabilityPicker
                  idPrefix={account.id}
                  selected={capabilities}
                  onChange={setCapabilities}
                />
              ) : (
                <p className="form-field__hint">
                  El perfil Socia incluye las facultades administrativas.
                </p>
              )}
              <div className="personal-editor__options">
                <div>
                  <label
                    className="form-select-label"
                    htmlFor={`role-${account.id}`}
                  >
                    Perfil
                  </label>
                  <FilterDropdown
                    id={`role-${account.id}`}
                    value={role}
                    onChange={(event) => {
                      const nextRole = event.currentTarget.value as StaffRole;
                      setRole(nextRole);
                      if (nextRole === "socia") setCapabilities([]);
                    }}
                  >
                    <option value="empleada">Empleada</option>
                    <option value="socia">Socia</option>
                  </FilterDropdown>
                </div>
                <label
                  className="checkbox-row"
                  htmlFor={`enabled-${account.id}`}
                >
                  <input
                    id={`enabled-${account.id}`}
                    type="checkbox"
                    role="switch"
                    checked={enabled}
                    onChange={(event) =>
                      setEnabled(event.currentTarget.checked)
                    }
                  />
                  Cuenta habilitada
                </label>
              </div>
              {error && (
                <p className="message message--error" role="alert">
                  {error.message}
                </p>
              )}
            </div>
            <div className="personal-editor__actions">
              <button
                className="button button--quiet"
                type="button"
                disabled={pending}
                onClick={() => setEditing(false)}
              >
                Cancelar
              </button>
              <button className="button" type="submit" disabled={pending}>
                {pending ? "Guardando…" : "Guardar cambios"}
              </button>
            </div>
          </form>
        </EditDialog>
      )}
    </article>
  );
}

function CapabilityPicker({
  idPrefix,
  selected,
  onChange,
}: {
  readonly idPrefix: string;
  readonly selected: readonly StaffCapability[];
  readonly onChange: (next: StaffCapability[]) => void;
}) {
  const options = EMPLOYEE_ASSIGNABLE_CAPABILITIES.filter((capability) =>
    STAFF_CAPABILITIES.includes(capability),
  );
  return (
    <fieldset className="capability-fieldset">
      <legend>Facultades de Empleada</legend>
      <div className="capability-grid">
        {options.map((capability) => {
          const checked = selected.includes(capability);
          return (
            <label
              className="checkbox-row"
              key={capability}
              htmlFor={`${idPrefix}-${capability}`}
            >
              <input
                id={`${idPrefix}-${capability}`}
                type="checkbox"
                checked={checked}
                onChange={() =>
                  onChange(
                    checked
                      ? selected.filter((value) => value !== capability)
                      : [...selected, capability],
                  )
                }
              />
              {capabilityLabels[capability]}
            </label>
          );
        })}
      </div>
      <p className="form-field__hint">
        Las facultades financieras reservadas a Socia no se pueden asignar a
        Empleada.
      </p>
    </fieldset>
  );
}

function NotFoundPage() {
  return (
    <section
      className="surface-card auth-card"
      aria-labelledby="not-found-title"
    >
      <p className="eyebrow">Reinventarse</p>
      <h1 id="not-found-title">No encontramos esa página</h1>
      <Link to="/">Volver al inicio</Link>
    </section>
  );
}

function RoutedApplication() {
  const { isLoading, session } = useSession();
  const location = useLocation();
  if (isLoading) {
    return (
      <PageFrame>
        <p className="state-pill" role="status">
          Comprobando la sesión…
        </p>
      </PageFrame>
    );
  }
  const landing = managementNavigation(session?.actor)[0]?.path;
  if (location.pathname === "/" && landing) {
    return <Navigate to={landing} replace />;
  }
  const homeRoute = session?.actor.role === "socia" ? (
    <Suspense fallback={<p role="status">Cargando Inicio…</p>}>
      <ManagementHomePage actor={session.actor} csrf={session.csrfToken} />
    </Suspense>
  ) : landing ? (
    <Navigate to={landing} replace />
  ) : session ? (
    <section className="surface-card auth-card">
      <h1>Acceso restringido</h1>
      <p>Tu cuenta no tiene módulos operativos habilitados.</p>
    </section>
  ) : (
    <Navigate to="/" replace />
  );
  return (
    <PageFrame>
      <Routes>
        <Route path="/" element={<SignInPage />} />
        <Route path="/gestion" element={homeRoute} />
        <Route path="/personal" element={<StaffManagementPage />} />
        <Route
          path="/gestion/porcentajes"
          element={
            <Suspense fallback={<p role="status">Cargando…</p>}>
              <EconomicPage key="conditions" area="conditions" />
            </Suspense>
          }
        />
        <Route
          path="/gestion/fondo-inicial"
          element={
            <Suspense fallback={<p role="status">Cargando…</p>}>
              <EconomicPage key="fund" area="fund" />
            </Suspense>
          }
        />
        <Route
          path="/gestion/ventas"
          element={
            <Suspense fallback={<p role="status">Cargando…</p>}>
              <F05Page area="sales" />
            </Suspense>
          }
        />
        <Route
          path="/gestion/saldos"
          element={
            <Suspense fallback={<p role="status">Cargando…</p>}>
              <F05Page area="accounts" />
            </Suspense>
          }
        />
        <Route
          path="/gestion/caja"
          element={
            <Suspense fallback={<p role="status">Cargando…</p>}>
              <F05Page area="cash" />
            </Suspense>
          }
        />
        <Route
          path="/gestion/reportes"
          element={
            <Suspense fallback={<p role="status">Cargando reportes…</p>}>
              <ReportsPage />
            </Suspense>
          }
        />
        <Route
          path="/gestion/catalogo"
          element={
            <Suspense fallback={<p role="status">Cargando publicaciones…</p>}>
              <CatalogManagement />
            </Suspense>
          }
        />
        <Route
          path="/gestion/pedidos/*"
          element={
            <Suspense fallback={<p role="status">Cargando pedidos…</p>}>
              <OrdersPage />
            </Suspense>
          }
        />
        <Route path="/gestion/*" element={<F03Page />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </PageFrame>
  );
}

function ApplicationEntry() {
  const { pathname } = useLocation();
  if (pathname === "/tienda" || pathname.startsWith("/tienda/")) {
    return (
      <Suspense fallback={<p role="status">Cargando tienda…</p>}>
        <Routes>
          <Route path="/tienda/*" element={<ShopPage />} />
        </Routes>
      </Suspense>
    );
  }
  if (pathname === "/portal" || pathname.startsWith("/portal/")) {
    return (
      <Suspense fallback={<p role="status">Cargando portal…</p>}>
        <PortalPage />
      </Suspense>
    );
  }
  return (
    <SessionProvider>
      <RoutedApplication />
    </SessionProvider>
  );
}

export function App() {
  return (
    <FeedbackProvider>
      <BrowserRouter>
        <ApplicationEntry />
      </BrowserRouter>
    </FeedbackProvider>
  );
}
