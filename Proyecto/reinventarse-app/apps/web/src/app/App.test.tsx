// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Campaign,
  SaleDetail,
  SaleQuoteRequest,
} from "@reinventarse/contracts";
import { startGooglePopup } from "../features/security/firebase-client.js";
vi.mock("../features/security/firebase-client.js", () => ({
  initializeProjectGoogleAuth: vi.fn().mockResolvedValue(undefined),
  startGooglePopup: vi.fn(() => {
    throw new Error("Firebase popup is not part of this UI test.");
  }),
}));
import { App } from "./App.js";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  window.history.replaceState({}, "", "/");
});

const sociaSession = {
  actor: {
    id: "a7f21a9e-410d-4ec0-a199-7c6463f4543e",
    email: "socia.synthetic@example.invalid",
    displayName: "Socia sintética",
    role: "socia",
    capabilities: [],
    expiresAt: "2026-11-11T12:00:00.000Z",
  },
  csrfToken: "c".repeat(43),
};

const employeeSession = {
  actor: {
    id: "b7f21a9e-410d-4ec0-a199-7c6463f4543e",
    email: "employee.synthetic@example.invalid",
    displayName: "Empleada sintética",
    role: "empleada",
    capabilities: ["suppliers.read"],
    expiresAt: "2026-11-11T12:00:00.000Z",
  },
  csrfToken: "d".repeat(43),
};

const readOnlySupplierSession = {
  ...employeeSession,
  actor: { ...employeeSession.actor, capabilities: ["suppliers.read"] },
};
const tariffManagerSession = {
  ...employeeSession,
  actor: { ...employeeSession.actor, capabilities: ["priceList.manage"] },
};
const campaignManagerSession = {
  ...employeeSession,
  actor: { ...employeeSession.actor, capabilities: ["campaigns.manage"] },
};

const intakeCategory = { id: "c7f21a9e-410d-4ec0-a199-7c6463f45440", name: "Abrigos de prueba", isActive: true, parentId: null };
const intakeSubcategory = { id: "c7f21a9e-410d-4ec0-a199-7c6463f45441", name: "Camperas de prueba", isActive: true, parentId: intakeCategory.id };
const intakeSegment = { id: "c7f21a9e-410d-4ec0-a199-7c6463f45442", name: "Segmento de prueba", isActive: true, parentId: null };
const intakeFixture = {
  categories: [intakeCategory],
  subcategories: [intakeSubcategory],
  segments: [intakeSegment],
  tariffs: [{ label: "F03 UAT base", priceCents: 25000, version: 1, updatedAt: "2026-11-13T12:00:00.000Z" }],
};

function mockApi(
  session:
    | typeof sociaSession
    | typeof employeeSession
    | typeof readOnlySupplierSession
    | typeof tariffManagerSession
    | typeof campaignManagerSession
    | null,
  options: {
    readonly tariffs?: readonly Record<string, unknown>[];
    readonly categories?: readonly Record<string, unknown>[];
    readonly subcategories?: readonly Record<string, unknown>[];
    readonly segments?: readonly Record<string, unknown>[];
    readonly inventoryTotal?: number;
    readonly inventoryItems?: readonly {
      id: string;
      code: string;
      productName: string;
      supplierName: string;
      status: string;
      tariffLabel: string;
      donationConsent: string;
    }[];
    readonly supplierCount?: number;
    readonly supplierContacts?: boolean;
    readonly blockSupplierDelete?: boolean;
    readonly sales?: readonly SaleDetail[];
    readonly campaigns?: readonly Campaign[];
    readonly duplicateClassification?: boolean;
  } = {},
) {
  const requests: { url: string; init?: RequestInit }[] = [];
  const supplierIdAt = (index: number) =>
    index === 0
      ? "c7f21a9e-410d-4ec0-a199-7c6463f4543e"
      : `c7f21a9e-410d-4ec0-a199-${(0x500000000000 + index).toString(16).padStart(12, "0")}`;
  const supplierNameAt = (index: number) =>
    index === 0 ? "F03 UAT — Alba" : `F03 UAT — Ficha sintética ${index + 1}`;
  let supplierArchived = false;
  let supplierConsent: "yes" | "no" | "unknown" = "unknown";
  let supplierDeleted = false;
  let categories = [...(options.categories ?? [])];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      requests.push(
        init
          ? { url: url.pathname + url.search, init }
          : { url: url.pathname + url.search },
      );
      if (url.pathname === "/api/v1/auth/session" && init?.method === "POST") {
        return new Response(JSON.stringify({ session }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/api/v1/auth/session") {
        return new Response(JSON.stringify({ session }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/api/v1/management/home") {
        return Response.json({
          asOf: "2026-11-30T15:00:00.000Z",
          today: "2026-11-30",
          salesByDay: Array.from({ length: 30 }, (_, index) => ({
            day: `2026-11-${String(index + 1).padStart(2, "0")}`,
            count: Number(index === 29),
            amount: index === 29 ? "2500.00" : "0.00",
          })),
          inventory: { available: 4, withoutTariff: 1, eligibleForDonation: 0, withoutPhotos: 2, unpublished: 3 },
          recentSales: [],
          pendingOrders: 0,
          withdrawable: { amount: "400.00", suppliers: 1 },
        });
      }
      if (url.pathname === "/api/v1/public-config") {
        return new Response(
          JSON.stringify({
            apiKey: "synthetic-public-api-key",
            authDomain: "reinventarse---demo.firebaseapp.com",
            projectId: "reinventarse---demo",
            appId: "1:492980167220:web:fd3aa5f57f92297965a061",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/api/v1/auth/challenge") {
        return new Response(
          JSON.stringify({
            csrfToken: "x".repeat(43),
            expiresAt: "2026-11-11T12:00:00.000Z",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/api/v1/auth/logout") {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/api/v1/staff") {
        return new Response(
          JSON.stringify({ data: [], page: 1, pageSize: 100, total: 0 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/api/v1/business-date") {
        return new Response(JSON.stringify({ businessDate: "2026-11-13" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/api/v1/inventory/recent") {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/api/v1/inventory" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          supplierId: string;
          tariffLabel: string;
          productName?: string | null;
        };
        return new Response(
          JSON.stringify({
            id: "c7f21a9e-410d-4ec0-a199-7c6463f45441",
            code: "900000",
            supplierId: body.supplierId,
            supplierName: "F03 UAT — Alba",
            donationConsent: "unknown",
            categoryId: null,
            categoryName: null,
            subcategoryId: null,
            subcategoryName: null,
            segmentId: null,
            segmentName: null,
            productName: body.productName ?? null,
            tariffLabel: body.tariffLabel,
            color: null,
            size: null,
            brand: null,
            receivedOn: "2026-11-13",
            status: "available",
            version: 1,
            createdAt: "2026-11-13T12:00:00.000Z",
            updatedAt: "2026-11-13T12:00:00.000Z",
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (
        url.pathname === "/api/v1/inventory/batches" &&
        init?.method === "POST"
      ) {
        const body = JSON.parse(String(init.body)) as {
          supplierId: string;
          items: { tariffLabel: string }[];
        };
        return new Response(
          JSON.stringify(
            body.items.map((item, index) => ({
              id: `c7f21a9e-410d-4ec0-a199-7${String(index).padStart(3, "0")}`,
              code: String(900001 + index),
              supplierId: body.supplierId,
              supplierName: "F03 UAT — Alba",
              donationConsent: "unknown",
              categoryId: null,
              categoryName: null,
              subcategoryId: null,
              subcategoryName: null,
              segmentId: null,
              segmentName: null,
              productName: "productName" in item ? item.productName : null,
              tariffLabel: item.tariffLabel,
              color: null,
              size: null,
              brand: null,
              receivedOn: "2026-11-13",
              status: "available",
              version: 1,
              createdAt: "2026-11-13T12:00:00.000Z",
              updatedAt: "2026-11-13T12:00:00.000Z",
            })),
          ),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/api/v1/inventory" && init?.method !== "POST") {
        const page = Number(url.searchParams.get("page") ?? 1);
        const pageSize = Number(url.searchParams.get("pageSize") ?? 25);
        return new Response(
          JSON.stringify({
            data: options.inventoryItems ?? [],
            page,
            pageSize,
            total:
              options.inventoryTotal ?? options.inventoryItems?.length ?? 0,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/api/v1/sales/inventory") {
        const codes = url.searchParams.get("codes")?.split(",");
        const items = (options.inventoryItems ?? [])
          .filter(({ code }) => !codes || codes.includes(code))
          .map(({ code, productName, supplierName }) => ({
            code,
            product: productName,
            supplier: supplierName,
            price: "2500.00",
          }));
        return new Response(JSON.stringify({ items, total: items.length }), {
          status: 200,
        });
      }
      if (url.pathname === "/api/v1/sales/quote" && init?.method === "POST") {
        const { codes } = JSON.parse(String(init.body)) as SaleQuoteRequest;
        const total = `${codes.length * 2500}.00`;
        return Response.json({
          total,
          debit: "0.00",
          benefit: "0.00",
          external: total,
          revision: "a".repeat(64),
          lines: [],
        });
      }
      if (url.pathname === "/api/v1/sales" && init?.method !== "POST") {
        const items = options.sales ?? [];
        return Response.json({ items, total: items.length, next: null });
      }
      const sale = options.sales?.find(
        ({ id }) => url.pathname === `/api/v1/sales/${id}`,
      );
      if (sale) return Response.json(sale);
      if (url.pathname === "/api/v1/pricing/tariffs") {
        return new Response(JSON.stringify(options.tariffs ?? []), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/api/v1/pricing/tariff-removals") {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/api/v1/pricing/campaigns")
        return Response.json(options.campaigns ?? []);
      if (url.pathname.startsWith("/api/v1/classifications/")) {
        if (options.duplicateClassification && init?.method === "POST") {
          return Response.json(
            {
              error: {
                code: "RESOURCE_CONFLICT",
                message:
                  "El registro entra en conflicto con un dato existente.",
              },
              requestId: "duplicate-classification",
            },
            { status: 409 },
          );
        }
        if (url.pathname.endsWith("/category") && init?.method === "DELETE") {
          const { ids } = JSON.parse(String(init.body)) as { ids: string[] };
          categories = categories.filter(({ id }) => !ids.includes(String(id)));
          return Response.json({ deletedCount: ids.length });
        }
        const classifications = url.pathname.endsWith("/category")
          ? categories
          : url.pathname.endsWith("/subcategory")
            ? (options.subcategories ?? [])
            : (options.segments ?? []);
        return new Response(JSON.stringify(classifications), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (
        url.pathname === "/api/v1/suppliers/bulk-delete/preflight" &&
        init?.method === "POST"
      ) {
        const body = JSON.parse(String(init.body)) as {
          supplierIds: string[];
        };
        return new Response(
          JSON.stringify({
            results: body.supplierIds.map((supplierId) => ({
              supplierId,
              eligible: !options.blockSupplierDelete,
              reason: options.blockSupplierDelete ? "related_records" : null,
            })),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (
        [
          "/api/v1/suppliers/bulk-archive",
          "/api/v1/suppliers/bulk-restore",
        ].includes(url.pathname) &&
        init?.method === "POST"
      ) {
        const body = JSON.parse(String(init.body)) as {
          supplierIds: string[];
        };
        supplierArchived = url.pathname.endsWith("bulk-archive");
        return new Response(
          JSON.stringify({
            data: body.supplierIds.map((id) => ({
              id,
              name: supplierNameAt(
                Array.from(
                  { length: options.supplierCount ?? 1 },
                  (_, index) => index,
                ).find((index) => supplierIdAt(index) === id) ?? 0,
              ),
              email: null,
              phone: null,
              donationConsent: "unknown",
              archivedAt: supplierArchived ? "2026-11-13T12:00:00.000Z" : null,
              createdAt: "2026-11-12T12:00:00.000Z",
              updatedAt: "2026-11-13T12:00:00.000Z",
              version: supplierArchived ? 2 : 3,
            })),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (
        url.pathname === "/api/v1/suppliers/bulk-delete" &&
        init?.method === "POST"
      ) {
        const body = JSON.parse(String(init.body)) as {
          supplierIds: string[];
        };
        supplierDeleted = true;
        return new Response(
          JSON.stringify({ ok: true, deletedCount: body.supplierIds.length }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/api/v1/suppliers" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          name: string;
          donationConsent: "yes" | "no" | "unknown";
        };
        return new Response(
          JSON.stringify({
            id: "e7f21a9e-410d-4ec0-a199-7c6463f4543e",
            name: body.name,
            email: null,
            phone: null,
            donationConsent: body.donationConsent,
            archivedAt: null,
            createdAt: "2026-11-13T12:00:00.000Z",
            updatedAt: "2026-11-13T12:00:00.000Z",
            version: 1,
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/api/v1/suppliers/summary") {
        const total = supplierDeleted ? 0 : (options.supplierCount ?? 1);
        return Response.json({
          total,
          active: supplierArchived ? 0 : total,
          archived: supplierArchived ? total : 0,
          acceptsDonation: total > 0 && supplierConsent === "yes" ? 1 : 0,
          declinesDonation: total > 0 && supplierConsent === "no" ? 1 : 0,
          unknownDonationConsent:
            total > 0 && supplierConsent !== "unknown" ? total - 1 : total,
        });
      }
      if (url.pathname === "/api/v1/suppliers") {
        const query = (url.searchParams.get("q") ?? "").toLocaleLowerCase();
        const status = url.searchParams.get("status") ?? "all";
        const matchesStatus =
          status === "active"
            ? !supplierArchived
            : status === "archived"
              ? supplierArchived
              : true;
        const data = Array.from(
          { length: options.supplierCount ?? 1 },
          (_, index) => ({
            id: supplierIdAt(index),
            name: supplierNameAt(index),
            email: options.supplierContacts
              ? "proveedora.sintetica@example.invalid"
              : null,
            phone: options.supplierContacts ? "+54 11 4567-8901" : null,
            donationConsent: index === 0 ? supplierConsent : "unknown",
            archivedAt: supplierArchived ? "2026-11-13T12:00:00.000Z" : null,
            createdAt: "2026-11-12T12:00:00.000Z",
            updatedAt: "2026-11-12T12:00:00.000Z",
            version: supplierArchived ? 2 : 1,
          }),
        ).filter(
          (supplier) =>
            !supplierDeleted &&
            matchesStatus &&
            (!query ||
              supplier.name.toLocaleLowerCase().includes(query) ||
              supplier.id.startsWith(query)),
        );
        return new Response(
          JSON.stringify({
            data,
            page: Number(url.searchParams.get("page") ?? 1),
            pageSize: Number(url.searchParams.get("pageSize") ?? 10),
            total: data.length,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (
        url.pathname ===
          "/api/v1/suppliers/c7f21a9e-410d-4ec0-a199-7c6463f4543e/archive" &&
        init?.method === "POST"
      ) {
        supplierArchived = true;
        return new Response(
          JSON.stringify({
            id: "c7f21a9e-410d-4ec0-a199-7c6463f4543e",
            name: "F03 UAT — Alba",
            email: null,
            phone: null,
            donationConsent: "unknown",
            archivedAt: "2026-11-13T12:00:00.000Z",
            createdAt: "2026-11-12T12:00:00.000Z",
            updatedAt: "2026-11-13T12:00:00.000Z",
            version: 2,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (
        url.pathname ===
          "/api/v1/suppliers/c7f21a9e-410d-4ec0-a199-7c6463f4543e/restore" &&
        init?.method === "POST"
      ) {
        supplierArchived = false;
        return new Response(
          JSON.stringify({
            id: "c7f21a9e-410d-4ec0-a199-7c6463f4543e",
            name: "F03 UAT — Alba",
            email: null,
            phone: null,
            donationConsent: "unknown",
            archivedAt: null,
            createdAt: "2026-11-12T12:00:00.000Z",
            updatedAt: "2026-11-13T12:00:00.000Z",
            version: 3,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (
        url.pathname.endsWith("/c7f21a9e-410d-4ec0-a199-7c6463f4543e") &&
        init?.method === "DELETE"
      ) {
        supplierDeleted = true;
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/c7f21a9e-410d-4ec0-a199-7c6463f4543e")) {
        if (supplierDeleted) return new Response("not found", { status: 404 });
        if (init?.method === "PATCH") {
          const body = JSON.parse(String(init.body)) as {
            donationConsent: typeof supplierConsent;
          };
          supplierConsent = body.donationConsent;
          return Response.json({ ok: true });
        }
        return new Response(
          JSON.stringify({
            supplier: {
              id: "c7f21a9e-410d-4ec0-a199-7c6463f4543e",
              name: "F03 UAT — Alba",
              email: null,
              phone: null,
              donationConsent: supplierConsent,
              archivedAt: supplierArchived ? "2026-11-13T12:00:00.000Z" : null,
              createdAt: "2026-11-12T12:00:00.000Z",
              updatedAt: "2026-11-12T12:00:00.000Z",
              version: 1,
            },
            history: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    }),
  );
  return requests;
}

function renderApp() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>,
  );
}

describe("F02 administrative access UI", () => {
  it("shows a safe session-loading state before resolving a visitor", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    renderApp();

    expect(screen.getByRole("status")).toHaveTextContent(
      "Comprobando la sesión",
    );
  });

  it("offers Google login and links to the public catalog and supplier portal", async () => {
    mockApi(null);
    renderApp();

    expect(
      await screen.findByRole("button", { name: "Ingresar con Google" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/la cuenta de Google que Reinventarse habilitó/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Portal de proveedoras" })).toHaveAttribute("href", "/portal");
    expect(screen.getByRole("link", { name: "Catálogo" })).toHaveAttribute("href", "/tienda/catalogo");
    expect(screen.queryByText(/DEMO · solo pruebas|Entorno de pruebas/)).not.toBeInTheDocument();
  });

  it("shows a safe Firebase error code when Google sign-in fails", async () => {
    mockApi(null);
    vi.mocked(startGooglePopup).mockImplementationOnce(() => ({
      credential: Promise.reject(
        Object.assign(new Error("synthetic internal detail"), {
          code: "auth/invalid-api-key",
        }),
      ),
      clear: async () => {},
    }));
    renderApp();

    fireEvent.click(
      await screen.findByRole("button", { name: "Ingresar con Google" }),
    );

    const message = await screen.findByRole("alert");
    expect(message).toHaveTextContent("auth/invalid-api-key");
    expect(message).not.toHaveTextContent("synthetic internal detail");
  });

  it("obtains the login challenge after Google and refreshes a rejected challenge without opening Google again", async () => {
    const requests: string[] = [];
    let challengeCount = 0;
    let allowGoogle: () => void = () => {};
    const waitingForGoogle = new Promise<void>((resolve) => {
      allowGoogle = resolve;
    });
    const popup = vi.mocked(startGooglePopup);
    popup.mockClear();
    popup.mockImplementationOnce(() => ({
      credential: waitingForGoogle.then(() => ({
        user: { getIdToken: async () => "synthetic-google-token" },
      })),
      clear: async () => {},
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input), "http://localhost").pathname;
        const method = init?.method ?? "GET";
        requests.push(`${method} ${path}`);
        if (path.endsWith("/challenge")) {
          challengeCount += 1;
          return Response.json({
            csrfToken: `synthetic-${challengeCount}`,
            expiresAt: "2026-11-11T12:00:00.000Z",
          });
        }
        if (method === "POST" && path.endsWith("/session")) {
          expect(new Headers(init?.headers).get("x-csrf-token")).toBe(
            `synthetic-${challengeCount}`,
          );
          return challengeCount === 1
            ? Response.json(
                {
                  error: { code: "LOGIN_CHALLENGE_INVALID", message: "Venció" },
                  requestId: "synthetic",
                },
                { status: 403 },
              )
            : Response.json({ session: employeeSession });
        }
        if (path === "/api/v1/suppliers") {
          return Response.json({ data: [], total: 0, page: 1, pageSize: 25 });
        }
        return Response.json(
          path.endsWith("/session") ? { session: null } : {},
        );
      }),
    );
    renderApp();
    fireEvent.click(
      await screen.findByRole("button", { name: "Ingresar con Google" }),
    );
    expect(popup).toHaveBeenCalledTimes(1);
    expect(requests).not.toContain("GET /api/v1/auth/challenge");
    allowGoogle();
    expect(
      await screen.findByRole("heading", { name: "Proveedoras registradas" }, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(
      requests.filter(
        (entry) => entry.includes("/challenge") || entry.startsWith("POST"),
      ),
    ).toEqual([
      "GET /api/v1/auth/challenge",
      "POST /api/v1/auth/session",
      "GET /api/v1/auth/challenge",
      "POST /api/v1/auth/session",
    ]);
    expect(popup).toHaveBeenCalledTimes(1);
  });

  it("sends a Socia session to Gestión and shows its assigned modules", async () => {
    mockApi(sociaSession);
    renderApp();

    expect(
      await screen.findByRole("link", { name: "Inicio" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Inicio" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Personal" })).toHaveAttribute(
      "href",
      "/personal",
    );
    expect(
      screen.queryByRole("link", { name: "Administrar personal" }),
    ).not.toBeInTheDocument();
  });

  it("denies the staff page to an Empleada and does not show its navigation", async () => {
    mockApi(employeeSession);
    window.history.pushState({}, "", "/personal");
    renderApp();

    expect(
      await screen.findByRole("heading", {
        name: "No tenés permiso para administrar personal",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Personal" }),
    ).not.toBeInTheDocument();
  });

  it("keeps supplier management read-only without inventory.manage", async () => {
    mockApi(readOnlySupplierSession);
    window.history.pushState({}, "", "/gestion/proveedoras");
    renderApp();

    expect(
      await screen.findByRole("heading", { name: "Proveedoras registradas" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("checkbox", {
        name: /Seleccionar F03 UAT — Alba/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Registrar proveedora" }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Seleccionar F03 UAT — Alba/,
      }),
    );
    expect(
      screen.queryByRole("heading", { name: "F03 UAT — Alba" }),
    ).not.toBeInTheDocument();
    const row = screen.getByRole("button", { name: /^F03 UAT — Alba/ });
    fireEvent.click(row);
    expect(
      await screen.findByRole("heading", { name: "F03 UAT — Alba" }),
    ).toBeInTheDocument();
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(
      within(screen.getByRole("article", { name: "F03 UAT — Alba" })).getByText(
        "Consentimiento de donación",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Guardar cambios" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Nombre")).not.toBeInTheDocument();
  });

  it("filters suppliers on the server and defaults the directory to active", async () => {
    const requests = mockApi(sociaSession, { supplierCount: 12 });
    window.history.pushState({}, "", "/gestion/proveedoras");
    renderApp();

    await screen.findByRole("heading", { name: "Proveedoras registradas" });
    const summary = within(
      screen.getByRole("region", { name: "Resumen de proveedoras" }),
    );
    expect(await summary.findAllByText("12")).toHaveLength(3);
    await waitFor(() => {
      expect(
        requests.some((request) =>
          request.url.includes("/api/v1/suppliers?q=&status=active&page=1"),
        ),
      ).toBe(true);
    });
    fireEvent.click(
      screen.getByText("Filtros de proveedoras", { exact: true }),
    );
    fireEvent.change(screen.getByLabelText("Estado de las proveedoras"), {
      target: { value: "archived" },
    });
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Buscar proveedoras" }),
      {
        target: { value: "sintética" },
      },
    );
    fireEvent.change(
      screen.getByLabelText("Consentimiento de donación", {
        selector: ".f03-supplier-filter-fields select",
      }),
      { target: { value: "unknown" } },
    );
    fireEvent.change(screen.getByLabelText("Proveedoras por página"), {
      target: { value: "50" },
    });
    await waitFor(() => {
      expect(
        requests.some((request) =>
          request.url.includes(
            "/api/v1/suppliers?q=sint%C3%A9tica&status=archived&page=1&pageSize=50&donationConsent=unknown",
          ),
        ),
      ).toBe(true);
    });
    expect(summary.getAllByText("12")).toHaveLength(3);
    expect(
      requests.filter(({ url }) => url === "/api/v1/suppliers/summary"),
    ).toHaveLength(1);
  });

  it("refreshes the summary when the recorded donation consent changes", async () => {
    mockApi(sociaSession);
    window.history.pushState({}, "", "/gestion/proveedoras");
    renderApp();

    const summary = await screen.findByRole("region", {
      name: "Resumen de proveedoras",
    });
    const countFor = (label: string) =>
      within(summary).getByText(label).parentElement?.querySelector("dd");
    await waitFor(() => {
      expect(countFor("Sin informar")).toHaveTextContent("1");
      expect(countFor("No aceptan")).toHaveTextContent("0");
    });
    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: /Seleccionar F03 UAT — Alba/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Editar proveedora" }));
    const edit = await screen.findByRole("dialog", { name: "Editar proveedora" });
    fireEvent.change(within(edit).getByLabelText("Consentimiento de donación vigente"), {
      target: { value: "no" },
    });
    fireEvent.click(within(edit).getByRole("button", { name: "Guardar cambios" }));

    await waitFor(() => {
      expect(countFor("Sin informar")).toHaveTextContent("0");
      expect(countFor("No aceptan")).toHaveTextContent("1");
    });
  });

  it("shows contact data and status with the supplier card disclosure", async () => {
    const requests = mockApi(sociaSession, { supplierContacts: true });
    window.history.pushState({}, "", "/gestion/proveedoras");
    renderApp();

    await screen.findByRole("heading", { name: "Proveedoras registradas" });
    const email = "proveedora.sintetica@example.invalid";
    const card = (await screen.findByText("F03 UAT — Alba")).closest("article");
    expect(card).not.toBeNull();
    expect(within(card!).getByText(email)).toBeInTheDocument();
    expect(within(card!).getByText("+54 11 4567-8901")).toBeInTheDocument();
    expect(within(card!).getByText("Desconocido")).toBeInTheDocument();
    expect(within(card!).getByText("Activa")).toBeInTheDocument();
    expect(
      within(card!).getByRole("button", { name: /^F03 UAT — Alba/ }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(
      within(card!).queryByText("c7f21a9e-410d-4ec0-a199-7c6463f4543e"),
    ).not.toBeInTheDocument();
    expect(
      requests.some((request) => request.url.includes("/suppliers?")),
    ).toBe(true);
  });

  it("sends an authorized atomic supplier delete with CSRF and idempotency", async () => {
    const requests = mockApi(sociaSession);
    window.history.pushState({}, "", "/gestion/proveedoras");
    renderApp();

    await screen.findByRole("heading", { name: "Proveedoras registradas" });
    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: /Seleccionar F03 UAT — Alba/,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Eliminar definitivamente" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Eliminar definitivamente 1 ficha",
    });
    expect(dialog.textContent).not.toMatch(/[0-9a-f]{8}-[0-9a-f-]{27}/i);
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Eliminar 1 definitivamente",
      }),
    );

    await waitFor(() => {
      expect(
        requests.some(
          (request) =>
            request.url === "/api/v1/suppliers/bulk-delete" &&
            request.init?.method === "POST",
        ),
      ).toBe(true);
    });
    const deletion = requests.find(
      (request) =>
        request.url === "/api/v1/suppliers/bulk-delete" &&
        request.init?.method === "POST",
    )!;
    const headers = new Headers(deletion.init?.headers);
    expect(headers.get("content-type")).toContain("application/json");
    expect(headers.has("x-csrf-token")).toBe(true);
    expect(headers.has("idempotency-key")).toBe(true);
  });

  it("shows a single blocked supplier deletion only in the detailed notice", async () => {
    const requests = mockApi(sociaSession, {
      blockSupplierDelete: true,
      supplierContacts: true,
    });
    window.history.pushState({}, "", "/gestion/proveedoras");
    renderApp();

    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: /Seleccionar F03 UAT — Alba/,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Eliminar definitivamente" }),
    );

    const notice = await within(
      screen.getByLabelText("Notificaciones"),
    ).findByRole("alert");
    expect(notice).toHaveTextContent("No se eliminó ninguna ficha.");
    expect(notice).toHaveTextContent("F03 UAT — Alba");
    expect(notice).toHaveTextContent(
      "Tiene prendas o relaciones que deben conservarse.",
    );
    expect(notice).not.toHaveTextContent(
      "proveedora.sintetica@example.invalid",
    );
    expect(screen.getAllByText("No se eliminó ninguna ficha.")).toHaveLength(1);
    expect(
      requests.some(({ url }) => url === "/api/v1/suppliers/bulk-delete"),
    ).toBe(false);
  });

  it("archives ten selected suppliers with one coordinated request", async () => {
    const requests = mockApi(sociaSession, { supplierCount: 10 });
    window.history.pushState({}, "", "/gestion/proveedoras");
    renderApp();

    await screen.findByRole("heading", { name: "Proveedoras registradas" });
    for (let index = 0; index < 10; index += 1) {
      const name = index === 0 ? "Alba" : `Ficha sintética ${index + 1}`;
      fireEvent.click(
        await screen.findByRole("checkbox", {
          name: `Seleccionar F03 UAT — ${name} · Sin contacto registrado`,
        }),
      );
      if (index === 1) {
        expect(
          screen.getByText("2 proveedoras seleccionadas"),
        ).toBeInTheDocument();
        expect(
          screen.getByRole("button", { name: "Editar proveedora" }),
        ).toBeDisabled();
        expect(
          screen.getByRole("button", { name: "Redactar correo" }),
        ).toBeDisabled();
        expect(screen.getByRole("button", { name: "Archivar" })).toBeEnabled();
      }
    }

    expect(
      screen.getByText("10 proveedoras seleccionadas"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Archivar" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Archivar 10 fichas",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Archivar fichas" }),
    );
    await waitFor(() => {
      const archiveRequests = requests.filter(
        (request) =>
          request.url === "/api/v1/suppliers/bulk-archive" &&
          request.init?.method === "POST",
      );
      expect(archiveRequests).toHaveLength(1);
      expect(
        (
          JSON.parse(String(archiveRequests[0]?.init?.body)) as {
            supplierIds: string[];
          }
        ).supplierIds,
      ).toHaveLength(10);
    });
  });

  it("does not create a supplier until the shared confirmation is accepted and preserves the draft on cancel", async () => {
    const requests = mockApi(sociaSession);
    window.history.pushState({}, "", "/gestion/proveedoras");
    renderApp();

    await screen.findByRole("heading", { name: "Proveedoras registradas" });
    fireEvent.click(
      screen.getByRole("button", { name: "Registrar proveedora" }),
    );
    const registration = screen.getByRole("complementary", {
      name: "Registrar proveedora",
    });
    const name = within(registration).getByLabelText(/Nombre/);
    fireEvent.change(name, { target: { value: "F03 UAT — Confirmación" } });
    fireEvent.click(
      within(registration).getByRole("button", {
        name: "Registrar proveedora",
      }),
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Registrar proveedora",
    });
    expect(
      requests.some(
        (request) =>
          request.url === "/api/v1/suppliers" &&
          request.init?.method === "POST",
      ),
    ).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.getByLabelText(/Nombre/)).toHaveValue(
      "F03 UAT — Confirmación",
    );
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    fireEvent.click(
      within(registration).getByRole("button", {
        name: "Registrar proveedora",
      }),
    );
    const secondDialog = await screen.findByRole("alertdialog", {
      name: "Registrar proveedora",
    });
    fireEvent.click(
      within(secondDialog).getByRole("button", {
        name: "Registrar proveedora",
      }),
    );
    await waitFor(() => {
      expect(
        requests.some(
          (request) =>
            request.url === "/api/v1/suppliers" &&
            request.init?.method === "POST",
        ),
      ).toBe(true);
    });
  });

  it("shows accessible contact validation before creating a supplier", async () => {
    const requests = mockApi(sociaSession);
    window.history.pushState({}, "", "/gestion/proveedoras");
    renderApp();

    await screen.findByRole("heading", { name: "Proveedoras registradas" });
    fireEvent.click(
      screen.getByRole("button", { name: "Registrar proveedora" }),
    );
    const registration = screen.getByRole("complementary", {
      name: "Registrar proveedora",
    });
    fireEvent.change(screen.getByLabelText(/Nombre/), {
      target: { value: "F03 UAT — Validación" },
    });
    fireEvent.change(screen.getByLabelText("Correo (opcional)"), {
      target: { value: "correo-inválido" },
    });
    const phone = screen.getByLabelText("Teléfono (opcional)", {
      selector: "input#supplier-phone",
    });
    fireEvent.change(phone, { target: { value: "3532a499968" } });
    expect(phone).toHaveValue("3532 49-9968");
    fireEvent.change(phone, { target: { value: "+54 8 3532 49-9968" } });
    expect(phone).toHaveValue("+54 8 3532 49-9968");
    fireEvent.change(phone, { target: { value: "+54 8 3532 49-99680123" } });
    expect(phone).toHaveValue("54835324999680123");
    fireEvent.change(phone, { target: { value: "letras12" } });
    expect(phone).toHaveValue("12");
    fireEvent.click(
      within(registration).getByRole("button", {
        name: "Registrar proveedora",
      }),
    );

    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent("Ingresá un correo válido");
    expect(notice).toHaveTextContent(
      "Ingresá al menos 6 dígitos para el teléfono.",
    );
    expect(
      requests.some(
        (request) =>
          request.url === "/api/v1/suppliers" &&
          request.init?.method === "POST",
      ),
    ).toBe(false);
  });

  it("shows accessible contact validation before updating a supplier", async () => {
    const requests = mockApi(sociaSession);
    window.history.pushState({}, "", "/gestion/proveedoras");
    renderApp();

    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: /Seleccionar F03 UAT — Alba/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Editar proveedora" }));
    await screen.findByRole("dialog", { name: "Editar proveedora" });
    fireEvent.change(screen.getByLabelText("Correo", { exact: true }), {
      target: { value: "correo-inválido" },
    });
    fireEvent.change(
      screen.getByLabelText("Teléfono (opcional)", {
        selector: "input#supplier-edit-phone",
      }),
      { target: { value: "letras12" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));

    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent("Ingresá un correo válido");
    expect(notice).toHaveTextContent(
      "Ingresá al menos 6 dígitos para el teléfono.",
    );
    expect(
      requests.some(
        (request) =>
          request.url ===
            "/api/v1/suppliers/c7f21a9e-410d-4ec0-a199-7c6463f4543e" &&
          request.init?.method === "PATCH",
      ),
    ).toBe(false);
  });

  it("opens the Socia dashboard with live indicators and the management navigation", async () => {
    const requests = mockApi(sociaSession);
    window.history.pushState({}, "", "/gestion");
    renderApp();

    expect(
      await screen.findByRole("heading", { name: /Socia sintética/ }, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Módulos de Gestión" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Inicio" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: /Proveedoras/ })).toHaveAttribute(
      "href",
      "/gestion/proveedoras",
    );
    expect(screen.getByRole("link", { name: /Recepción/ })).toHaveAttribute(
      "href",
      "/gestion/recepcion",
    );
    expect(screen.getByRole("link", { name: /Inventario/ })).toHaveAttribute(
      "href",
      "/gestion/inventario",
    );
    expect(screen.getByRole("link", { name: /Tarifario/ })).toHaveAttribute(
      "href",
      "/gestion/tarifario",
    );
    expect(screen.getByRole("link", { name: /Promociones/ })).toHaveAttribute(
      "href",
      "/gestion/promociones",
    );
    expect(
      screen.getByRole("link", { name: "Porcentajes comerciales" }),
    ).toHaveAttribute("href", "/gestion/porcentajes");
    expect(screen.getByRole("link", { name: "Fondo inicial" })).toHaveAttribute(
      "href",
      "/gestion/fondo-inicial",
    );
    expect(await screen.findByText("1 venta registrada")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Nueva venta" })).toHaveAttribute("href", "/gestion/ventas");
    expect(screen.getByRole("button", { name: "Últimos 7 días" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Últimos 15 días" }));
    expect(screen.getByRole("button", { name: "Últimos 15 días" })).toHaveAttribute("aria-pressed", "true");
    expect(
      requests.filter((request) => request.url.startsWith("/api/v1/suppliers"))
        .length,
    ).toBe(0);
  });

  it("redirects an Empleada from the dashboard to her first permitted module", async () => {
    const requests = mockApi(employeeSession);
    window.history.pushState({}, "", "/gestion");
    renderApp();

    await waitFor(() => expect(window.location.pathname).toBe("/gestion/proveedoras"), { timeout: 10_000 });
    expect(await screen.findByRole("heading", { name: "Proveedoras registradas" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Inicio" })).not.toBeInTheDocument();
    expect(requests.some(({ url }) => url === "/api/v1/management/home")).toBe(false);
  });

  it("keeps the active module accessible when the sidebar is collapsed", async () => {
    mockApi(sociaSession);
    window.history.pushState({}, "", "/gestion/tarifario");
    renderApp();

    const tarifario = await screen.findByRole("link", { name: "Tarifario" });
    expect(tarifario).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Recoger menú" }));

    const expandButton = screen.getByRole("button", { name: "Desplegar menú" });
    expect(expandButton).toHaveAttribute("aria-expanded", "false");
    expect(tarifario).toHaveAttribute("title", "Tarifario");
    expect(tarifario).toHaveAccessibleName("Tarifario");
    expect(tarifario).toHaveAttribute("href", "/gestion/tarifario");
  });

  it("opens and closes the mobile menu with the existing module links", async () => {
    mockApi(employeeSession);
    window.history.pushState({}, "", "/gestion/proveedoras");
    renderApp();

    const openMenu = await screen.findByRole("button", { name: "Abrir menú" });
    fireEvent.click(openMenu);

    const closeMenu = screen
      .getAllByRole("button", { name: "Cerrar menú" })
      .find((button) => button.getAttribute("aria-expanded") === "true")!;
    expect(closeMenu).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Proveedoras" })).toHaveAttribute(
      "href",
      "/gestion/proveedoras",
    );

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Abrir menú" })).toHaveFocus(),
    );
  });

  it("uses a single supplier search selection with server-side combined inventory filters", async () => {
    const supplierId = "c7f21a9e-410d-4ec0-a199-7c6463f4543e";
    const categoryId = "c7f21a9e-410d-4ec0-a199-7c6463f45440";
    const requests = mockApi(sociaSession, {
      inventoryTotal: 50,
      categories: [
        {
          id: categoryId,
          name: "F03 UAT Abrigos",
          parentId: null,
          isActive: true,
        },
      ],
    });
    window.history.pushState({}, "", "/gestion/inventario");
    renderApp();

    await screen.findByRole("heading", { name: "Inventario" });
    fireEvent.click(screen.getByRole("button", { name: "Filtro de detalle" }));
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Buscar por código o atributos" }),
      {
        target: { value: "900000" },
      },
    );
    fireEvent.change(screen.getByLabelText("Estado"), {
      target: { value: "all" },
    });
    const category = screen.getByLabelText("Categoría");
    await within(category).findByRole("option", {
      name: "F03 UAT Abrigos",
    });
    fireEvent.change(category, { target: { value: categoryId } });
    fireEvent.change(screen.getByLabelText("Publicación en la tienda"), {
      target: { value: "unpublished" },
    });
    fireEvent.change(screen.getByLabelText("Fotografías de inventario"), {
      target: { value: "with" },
    });
    await waitFor(() => {
      const request = requests
        .filter((entry) => entry.url.startsWith("/api/v1/inventory?"))
        .pop();
      expect(request?.url).toContain("page=1");
      expect(request?.url).toContain("publication=unpublished");
      expect(request?.url).toContain("inventoryPhotos=with");
      expect(request?.url).toContain("q=900000");
      expect(request?.url).toContain("categoryId=" + categoryId);
    });

    const nextPage = await screen.findByRole("button", {
      name: "Página siguiente",
    });
    await waitFor(() => expect(nextPage).toBeEnabled());
    fireEvent.click(nextPage);
    await waitFor(() =>
      expect(
        requests.some((entry) =>
          entry.url.includes("/api/v1/inventory?status=all&page=2"),
        ),
      ).toBe(true),
    );

    const supplierLookup = screen.getByRole("combobox", {
      name: "Proveedora",
    });
    fireEvent.change(supplierLookup, { target: { value: "Alba" } });
    fireEvent.click(
      await screen.findByRole("option", { name: /F03 UAT — Alba/ }),
    );
    await waitFor(() => {
      const request = requests.find((entry) => {
        if (!entry.url.startsWith("/api/v1/inventory?")) return false;
        const params = new URLSearchParams(entry.url.split("?")[1]);
        return params.get("supplierId") === supplierId;
      });
      expect(request).toBeDefined();
      const params = new URLSearchParams(request!.url.split("?")[1]);
      expect(params.get("page")).toBe("1");
      expect(params.get("status")).toBe("all");
      expect(params.get("categoryId")).toBe(categoryId);
      expect(params.get("q")).toBe("900000");
    });
    expect(
      screen.queryByLabelText("Buscar proveedora por nombre"),
    ).not.toBeInTheDocument();
    expect(supplierLookup).toHaveValue("F03 UAT — Alba");
    expect(supplierLookup).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(
      screen.getByRole("button", { name: "Limpiar proveedora seleccionada" }),
    );
    expect(supplierLookup).toHaveValue("");
    expect(supplierLookup).toHaveFocus();
    expect(category).toHaveValue(categoryId);
  });

  it("invalidates a receipt selection after archive and offers the supplier again after restore", async () => {
    const requests = mockApi(sociaSession, intakeFixture);
    window.history.pushState({}, "", "/gestion/recepcion");
    renderApp();

    await screen.findByRole("heading", { name: "Recepción de prendas" });
    const supplierLookup = screen.getByRole("combobox", {
      name: "Proveedora de la recepción",
    });
    expect(supplierLookup.closest("form")).toHaveClass("f03-reception-form");
    expect(
      screen.queryByRole("button", {
        name: "Ayuda: Proveedora de la recepción",
      }),
    ).not.toBeInTheDocument();
    fireEvent.change(supplierLookup, { target: { value: "Alba" } });
    fireEvent.click(
      await screen.findByRole("option", { name: /F03 UAT — Alba/ }),
    );
    fireEvent.change(screen.getByLabelText(/Etiqueta tarifaria/), { target: { value: "F03 UAT base" } });
    expect(screen.queryByText(/^Seleccionada:/)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Agregar a precarga" }),
      ).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole("link", { name: /Proveedoras/ }));
    await screen.findByRole("heading", { name: "Proveedoras registradas" });
    await waitFor(() =>
      expect(
        requests.some((request) =>
          request.url.startsWith("/api/v1/suppliers?"),
        ),
      ).toBe(true),
    );
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Seleccionar F03 UAT — Alba/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Archivar" }));
    const archiveDialog = await screen.findByRole("alertdialog", {
      name: "Archivar 1 ficha",
    });
    fireEvent.click(
      within(archiveDialog).getByRole("button", { name: "Archivar fichas" }),
    );
    await waitFor(() =>
      expect(screen.getByText("Proveedoras archivadas")).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("link", { name: /Recepción/ }));
    await screen.findByRole("heading", { name: "Recepción de prendas" });
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", {
          name: "Proveedora de la recepción",
        }),
      ).toHaveValue(""),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "La proveedora seleccionada ya no está activa.",
    );
    expect(
      screen.getByRole("button", { name: "Agregar a precarga" }),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("link", { name: /Proveedoras/ }));
    await screen.findByRole("heading", { name: "Proveedoras registradas" });
    fireEvent.click(
      screen.getByText("Filtros de proveedoras", { exact: true }),
    );
    fireEvent.change(screen.getByLabelText("Estado de las proveedoras"), {
      target: { value: "archived" },
    });
    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: /Seleccionar F03 UAT — Alba/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Restaurar" }));
    const restoreDialog = await screen.findByRole("alertdialog", {
      name: "Restaurar 1 ficha",
    });
    fireEvent.click(
      within(restoreDialog).getByRole("button", { name: "Restaurar fichas" }),
    );
    await waitFor(() =>
      expect(screen.getByText("Proveedoras restauradas")).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("link", { name: /Recepción/ }));
    await screen.findByRole("heading", { name: "Recepción de prendas" });
    const restoredLookup = screen.getByRole("combobox", {
      name: "Proveedora de la recepción",
    });
    fireEvent.change(restoredLookup, { target: { value: "Alba" } });
    expect(
      await screen.findByRole("option", { name: /F03 UAT — Alba/ }),
    ).toBeInTheDocument();
  });

  it("sends an optional product name when receiving a single item", async () => {
    const requests = mockApi(sociaSession, intakeFixture);
    window.history.pushState({}, "", "/gestion/recepcion");
    renderApp();

    await screen.findByRole("heading", { name: "Recepción de prendas" });
    const supplierLookup = screen.getByRole("combobox", {
      name: "Proveedora de la recepción",
    });
    fireEvent.change(supplierLookup, { target: { value: "Alba" } });
    fireEvent.click(
      await screen.findByRole("option", { name: /F03 UAT — Alba/ }),
    );
    await screen.findByRole("option", { name: /F03 UAT base ·/ });
    fireEvent.change(screen.getByLabelText(/Etiqueta tarifaria/), {
      target: { value: "F03 UAT base" },
    });
    fireEvent.change(screen.getByLabelText("Nombre (opcional)"), {
      target: { value: "Campera azul" },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Registrar prenda" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrar prenda" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Registrar una prenda",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Registrar prenda" }),
    );
    await waitFor(() => {
      expect(
        requests.some(
          (request) =>
            request.url === "/api/v1/inventory" &&
            request.init?.method === "POST",
        ),
      ).toBe(true);
    });
    const request = requests.find(
      (entry) =>
        entry.url === "/api/v1/inventory" && entry.init?.method === "POST",
    )!;
    expect(JSON.parse(String(request.init?.body))).toMatchObject({
      productName: "Campera azul",
    });
    expect(
      await screen.findByText(/Prenda #900000 — Campera azul quedó registrada/),
    ).toBeInTheDocument();
  });

  it("keeps one supplier at receipt level and confirms a one-item batch", async () => {
    const requests = mockApi(sociaSession, intakeFixture);
    window.history.pushState({}, "", "/gestion/recepcion");
    renderApp();

    await screen.findByRole("heading", { name: "Recepción de prendas" });
    const supplierSelect = screen.getByRole("combobox", {
      name: "Proveedora de la recepción",
    });
    fireEvent.change(supplierSelect, { target: { value: "Alba" } });
    fireEvent.click(
      await screen.findByRole("option", { name: /F03 UAT — Alba/ }),
    );
    await screen.findByRole("option", { name: /F03 UAT base ·/ });
    const categorySelect = screen.getByRole("combobox", { name: /^Categoría(?: \*)?$/ });
    await within(categorySelect).findByRole("option", {
      name: intakeCategory.name,
    });
    expect(categorySelect).toHaveValue(intakeCategory.id);
    fireEvent.change(categorySelect, { target: { value: "" } });
    expect(categorySelect).toHaveValue("");
    expect(screen.getByLabelText(/Fecha de ingreso/)).toHaveValue("2026-11-13");
    expect(screen.getByRole("button", { name: "Agregar a precarga" })).toBeDisabled();
    fireEvent.change(categorySelect, { target: { value: intakeCategory.id } });
    fireEvent.change(screen.getByLabelText(/^Subcategoría/), { target: { value: intakeSubcategory.id } });
    fireEvent.change(screen.getByLabelText(/Etiqueta tarifaria/), {
      target: { value: "F03 UAT base" },
    });
    fireEvent.change(screen.getByLabelText("Nombre (opcional)"), {
      target: { value: "Campera azul" },
    });
    const draftPhoto = new File(["synthetic image bytes"], "f03-cart.jpg", {
      type: "image/jpeg",
    });
    fireEvent.change(screen.getByLabelText("Subir fotos de la prenda"), {
      target: { files: [draftPhoto] },
    });
    expect(await screen.findAllByText(/f03-cart\.jpg/)).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Agregar a precarga" }));

    expect(supplierSelect).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Registrar prenda" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Registrar prenda" }));
    expect(
      requests.some(
        (request) =>
          request.url === "/api/v1/inventory" &&
          request.init?.method === "POST",
      ),
    ).toBe(false);
    expect(screen.getByText("1 prenda preparada")).toBeInTheDocument();
    expect(
      screen.getByText("F03 UAT — Alba", { selector: "strong" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Prenda pendiente — Campera azul/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Tarifa F03 UAT base · 1 foto\(s\)/),
    ).toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: "Editar precarga" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Cambiar proveedora" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Quitar prenda precargada 1" }),
    );
    expect(
      screen.queryByText(/Prenda pendiente — Campera azul/),
    ).not.toBeInTheDocument();
    expect(supplierSelect).toBeEnabled();

    fireEvent.change(supplierSelect, { target: { value: "Alba" } });
    fireEvent.click(
      await screen.findByRole("option", { name: /F03 UAT — Alba/ }),
    );
    fireEvent.change(screen.getByLabelText(/Etiqueta tarifaria/), {
      target: { value: "F03 UAT base" },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Agregar a precarga" }),
      ).toBeEnabled(),
    );
    fireEvent.change(screen.getByLabelText("Nombre (opcional)"), {
      target: { value: "Campera azul" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Agregar a precarga" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Registrar recepción (1)" }),
    );
    const confirmDialog = await screen.findByRole("alertdialog", {
      name: "Confirmar recepción por lote",
    });
    expect(confirmDialog).toHaveTextContent("1 prenda");
    expect(confirmDialog).toHaveTextContent("F03 UAT — Alba");
    expect(confirmDialog.textContent).not.toMatch(/[0-9a-f]{8}-[0-9a-f-]{27}/i);
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Registrar 1 prenda" }),
    );

    await waitFor(() => {
      expect(
        requests.some(
          (request) =>
            request.url === "/api/v1/inventory/batches" &&
            request.init?.method === "POST",
        ),
      ).toBe(true);
    });
    const batchRequest = requests.find(
      (request) =>
        request.url === "/api/v1/inventory/batches" &&
        request.init?.method === "POST",
    )!;
    const payload = JSON.parse(String(batchRequest.init?.body)) as {
      supplierId: string;
      items: Record<string, unknown>[];
    };
    expect(payload.supplierId).toBe("c7f21a9e-410d-4ec0-a199-7c6463f4543e");
    expect(payload.items).toHaveLength(1);
    expect(payload.items[0]).not.toHaveProperty("supplierId");
    expect(payload.items[0]).toMatchObject({ productName: "Campera azul" });
  });

  it("shows only the supplier module to a read-only Empleada", async () => {
    mockApi(readOnlySupplierSession);
    window.history.pushState({}, "", "/gestion");
    renderApp();

    expect(
      await screen.findByRole("link", { name: /Proveedoras/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Recepción/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Inventario/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: /Proveedoras/ }));
    expect(
      await screen.findByRole("heading", { name: "Proveedoras registradas" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Proveedoras" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("shows only Tarifario for an Empleada with priceList.manage", async () => {
    mockApi(tariffManagerSession);
    window.history.pushState({}, "", "/gestion");
    renderApp();

    expect(
      await screen.findByRole("link", { name: /Tarifario/ }),
    ).toHaveAttribute("href", "/gestion/tarifario");
    expect(
      screen.queryByRole("link", { name: /Promociones/ }),
    ).not.toBeInTheDocument();
  });

  it("shows only Promociones for an Empleada with campaigns.manage", async () => {
    mockApi(campaignManagerSession);
    window.history.pushState({}, "", "/gestion");
    renderApp();

    expect(
      await screen.findByRole("link", { name: /Promociones/ }),
    ).toHaveAttribute("href", "/gestion/promociones");
    expect(
      screen.queryByRole("link", { name: /Tarifario/ }),
    ).not.toBeInTheDocument();
  });

  it("confirms and removes a batch of selected classifications", async () => {
    const categories = ["Categoría de prueba A", "Categoría de prueba B"].map(
      (name, index) => ({
        id: `11111111-1111-4111-8111-11111111111${index}`,
        name,
        parentId: null,
        isActive: true,
      }),
    );
    const requests = mockApi(sociaSession, { categories });
    window.history.pushState({}, "", "/gestion/recepcion");
    renderApp();
    fireEvent.click(
      await screen.findByRole("button", { name: "Clasificaciones" }),
    );
    for (const category of categories)
      fireEvent.click(
        await screen.findByRole("checkbox", {
          name: `Seleccionar categoría ${category.name}`,
        }),
      );
    fireEvent.click(
      screen.getByRole("button", { name: "Eliminar selección de categoría" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Eliminar clasificaciones",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Eliminar" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("checkbox", {
          name: /Seleccionar categoría Categoría de prueba/,
        }),
      ).not.toBeInTheDocument(),
    );
    expect(requests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          url: "/api/v1/classifications/category",
          init: expect.objectContaining({
            method: "DELETE",
            body: JSON.stringify({ ids: categories.map(({ id }) => id) }),
          }),
        }),
      ]),
    );
  });

  it("reports a duplicate classification using the selected type", async () => {
    mockApi(sociaSession, { duplicateClassification: true });
    window.history.pushState({}, "", "/gestion/recepcion");
    renderApp();
    fireEvent.click(
      await screen.findByRole("button", { name: "Clasificaciones" }),
    );
    const name = screen.getByRole("textbox", { name: "Nuevo segmento" });
    fireEvent.change(name, { target: { value: "Segmento de prueba" } });
    fireEvent.click(screen.getByRole("button", { name: "Agregar segmento" }));
    const confirmation = await screen.findByRole("alertdialog", {
      name: "Crear segmento",
    });
    fireEvent.click(
      within(confirmation).getByRole("button", { name: "Crear segmento" }),
    );
    expect(
      await screen.findByText("Ya existe un segmento con ese nombre."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/El registro entra en conflicto/),
    ).not.toBeInTheDocument();
    expect(name).toHaveValue("Segmento de prueba");
  });

  it("filters promotions by business date and bounds the discount in both forms", async () => {
    const campaigns: Campaign[] = [
      {
        name: "Promo en curso",
        startsOn: "2026-11-01",
        endsOn: "2026-11-14",
        isActive: true,
      },
      {
        name: "Promo pasada",
        startsOn: "2026-11-01",
        endsOn: "2026-11-13",
        isActive: true,
      },
      {
        name: "Promo futura",
        startsOn: "2026-11-14",
        endsOn: "2026-11-28",
        isActive: true,
      },
    ].map((campaign, index) => ({
      ...campaign,
      id: `11111111-1111-4111-8111-11111111111${index}`,
      scope: "all",
      categoryId: null,
      segmentId: null,
      percentBasisPoints: 2000,
      version: 1,
      updatedAt: "2026-11-01T12:00:00.000Z",
    }));
    mockApi(campaignManagerSession, { campaigns });
    window.history.pushState({}, "", "/gestion/promociones");
    renderApp();
    await screen.findByText("Promo en curso");
    fireEvent.click(screen.getByLabelText("Mostrar promociones: Todas"));
    const activeFilter = await screen.findByRole("button", { name: "Activas" });
    await waitFor(() => expect(activeFilter).toBeEnabled());
    expect(
      screen.queryByRole("button", { name: "En curso" }),
    ).not.toBeInTheDocument();
    fireEvent.click(activeFilter);
    expect(screen.getByText("Promo en curso")).toBeInTheDocument();
    expect(screen.queryByText("Promo pasada")).not.toBeInTheDocument();
    expect(screen.queryByText("Promo futura")).not.toBeInTheDocument();
    const campaignName = screen.getByRole("searchbox", { name: "Buscar por nombre de campaña" });
    fireEvent.change(campaignName, { target: { value: "PASADA" } });
    expect(screen.queryByText("Promo en curso")).not.toBeInTheDocument();
    expect(screen.queryByText("Promo pasada")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Mostrar promociones: Activas"));
    fireEvent.click(screen.getByRole("button", { name: "Pasadas" }));
    expect(screen.getByText("Promo pasada")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Limpiar búsqueda" }));
    expect(campaignName).toHaveValue("");
    expect(campaignName).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Nueva campaña" }));
    const addDiscount = screen.getByRole("textbox", { name: "Descuento %" });
    expect(addDiscount).toHaveValue("0");
    fireEvent.change(addDiscount, { target: { value: "123" } });
    expect(addDiscount).toHaveValue("100");
    fireEvent.click(screen.getByRole("button", { name: "Limpiar descuento %" }));
    expect(addDiscount).toHaveValue("");
    fireEvent.change(addDiscount, { target: { value: "100" } });
    fireEvent.change(addDiscount, { target: { value: "" } });
    expect(addDiscount).toHaveValue("0");
    fireEvent.change(screen.getByRole("textbox", { name: "Nombre de campaña" }), { target: { value: "Campaña de prueba" } });
    fireEvent.change(addDiscount, { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText(/^Desde/), { target: { value: "2026-11-14" } });
    fireEvent.change(screen.getByLabelText(/^Hasta/), { target: { value: "2026-11-18" } });
    const scope = screen.getByRole("combobox", { name: "Alcance" });
    const create = screen.getByRole("button", { name: "Crear campaña" });
    expect(create).toBeEnabled();
    for (const value of ["category", "segment"]) {
      fireEvent.change(scope, { target: { value } });
      expect(create).toBeDisabled();
    }
    fireEvent.change(scope, { target: { value: "all" } });
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Seleccionar promoción Promo pasada",
      }),
    );
    const editButton = screen.getByRole("button", { name: "Editar promoción" });
    fireEvent.click(editButton);
    const dialog = await screen.findByRole("dialog", {
      name: "Editar promoción",
    });
    const editDiscount = within(dialog).getByRole("textbox", {
      name: "Descuento %",
    });
    fireEvent.change(editDiscount, { target: { value: "55,5" } });
    expect(editDiscount).toHaveValue("55,5");
    fireEvent.change(editDiscount, { target: { value: "55,5a" } });
    expect(editDiscount).toHaveValue("55,5");
    fireEvent.change(editDiscount, { target: { value: "101" } });
    expect(editDiscount).toHaveValue("100");
    fireEvent.change(editDiscount, { target: { value: "" } });
    expect(editDiscount).toHaveValue("0");
    expect(
      within(dialog).getByRole("button", { name: "Guardar cambios" }),
    ).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    const discard = await screen.findByRole("alertdialog", {
      name: "Descartar cambios",
    });
    fireEvent.click(
      within(discard).getByRole("button", { name: "Descartar cambios" }),
    );
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(editButton.parentElement).toHaveAttribute(
      "data-tooltip-dismissed",
      "true",
    );
  });

  it("keeps the Tarifario route separate from promotions", async () => {
    mockApi(tariffManagerSession);
    window.history.pushState({}, "", "/gestion/tarifario");
    renderApp();

    expect(
      await screen.findByRole("heading", { name: "Tarifario" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Guardar tarifa" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Nueva tarifa" }));
    expect(
      screen.getByRole("button", { name: "Guardar tarifa" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Crear campaña")).not.toBeInTheDocument();
  });

  it("preloads inventory and refreshes the quote without resetting the payment or recording a sale", async () => {
    const inventoryItems = ["101", "102"].map((code) => ({
      id: `11111111-1111-4111-8111-111111111${code}`,
      code,
      productName: `Prenda sintética ${code}`,
      supplierName: "Proveedora sintética",
      status: "available",
      tariffLabel: "Básica",
      donationConsent: "yes",
    }));
    const requests = mockApi(sociaSession, { inventoryItems });
    window.history.pushState({}, "", "/gestion/inventario");
    renderApp();
    fireEvent.click(
      await screen.findByRole("checkbox", { name: /Seleccionar Prenda #101/ }),
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Seleccionar Prenda #102/ }),
    );
    expect(screen.getByRole("button", { name: /Prenda #101/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.getByText("2 prendas seleccionadas")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Añadir a una venta" }));
    expect(
      sessionStorage.getItem(
        `reinventarse.sale-preload.${sociaSession.actor.id}`,
      ),
    ).toBe('["101","102"]');
    fireEvent.click(screen.getByRole("link", { name: "Ventas" }));
    await waitFor(
      () =>
        expect(
          requests.some(({ url }) =>
            url.includes("/api/v1/sales/inventory?codes="),
          ),
        ).toBe(true),
      { timeout: 5_000 },
    );
    expect(
      await screen.findByText(
        /2 prendas agregadas · \$\s*5\.000,00/,
        {},
        { timeout: 5_000 },
      ),
    ).toBeInTheDocument();
    const review = screen.getByRole("button", { name: "Revisar y confirmar" });
    await waitFor(() => expect(review).toBeEnabled());
    const method = screen.getByRole("combobox", { name: "Medio de cobro" });
    fireEvent.change(method, { target: { value: "transfer" } });
    fireEvent.click(screen.getByRole("button", { name: "Quitar prenda 102" }));
    expect(
      screen.getByText(/1 prenda agregada · \$\s*2\.500,00/),
    ).toBeInTheDocument();
    expect(review).toBeDisabled();
    expect(method).toHaveValue("transfer");
    await waitFor(() => expect(review).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Agregar prenda 102" }));
    await waitFor(() => expect(review).toBeEnabled());
    expect(method).toHaveValue("transfer");
    fireEvent.click(review);
    const dialog = screen.getByRole("alertdialog", { name: "Confirmar venta" });
    expect(dialog).toHaveTextContent(/5\.000,00 en transferencia/i);
    expect(
      requests.some(({ url }) =>
        /\/api\/v1\/inventory\/[0-9a-f-]{36}/.test(url),
      ),
    ).toBe(false);
    expect(
      requests.some(
        ({ url, init }) => url === "/api/v1/sales" && init?.method === "POST",
      ),
    ).toBe(false);
  });

  it("updates sales filters as they change and closes the sale consultation back to the same list", async () => {
    const prototype = HTMLDialogElement.prototype;
    const originalShow = Object.getOwnPropertyDescriptor(
      prototype,
      "showModal",
    );
    const originalClose = Object.getOwnPropertyDescriptor(prototype, "close");
    Object.defineProperties(prototype, {
      showModal: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = true;
        },
      },
      close: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = false;
        },
      },
    });
    try {
      const sale: SaleDetail = {
        id: "11111111-1111-4111-8111-111111111111",
        registeredAt: "2026-11-23T22:00:00.000Z",
        actor: "Operadora sintética",
        buyer: null,
        method: "cash",
        total: "100.00",
        external: "100.00",
        benefit: "0.00",
        debit: "0.00",
        conditionsVersion: 1,
        lines: [],
      };
      const requests = mockApi(sociaSession, { sales: [sale] });
      window.history.pushState({}, "", "/gestion/ventas?vista=historial");
      renderApp();
      await screen.findByRole(
        "link",
        { name: "Ver venta 11111111" },
        { timeout: 5_000 },
      );
      fireEvent.click(screen.getByText("Filtros de ventas"));
      const amount = screen.getByRole("textbox", { name: "Importe vigente" });
      fireEvent.change(amount, { target: { value: "a500" } });
      expect(amount).toHaveValue("500");
      fireEvent.change(
        screen.getByLabelText("Comparación del importe vigente"),
        { target: { value: "lt" } },
      );
      await waitFor(() =>
        expect(
          requests.some(
            ({ url }) =>
              url.includes("amount=500.00") &&
              url.includes("amountOperator=lt"),
          ),
        ).toBe(true),
      );
      fireEvent.click(
        await screen.findByRole("link", { name: "Ver venta 11111111" }),
      );
      const detail = await screen.findByRole("dialog", {
        name: "Detalle de venta",
      });
      expect(
        await within(detail).findByText("Prendas de la venta"),
      ).toBeInTheDocument();
      fireEvent.pointerDown(detail, { button: 0, clientX: 10 });
      fireEvent.click(detail, { button: 0, clientX: 10 });
      await waitFor(() => expect(detail).not.toBeInTheDocument());
      expect(
        screen.getByRole("link", { name: "Ver venta 11111111" }),
      ).toBeInTheDocument();
      expect(amount).toHaveValue("500");
    } finally {
      cleanup();
      for (const [method, descriptor] of [
        ["showModal", originalShow],
        ["close", originalClose],
      ] as const) {
        if (descriptor) Object.defineProperty(prototype, method, descriptor);
        else Reflect.deleteProperty(prototype, method);
      }
    }
  });

  it("keeps tariff prices numeric and enables a removal request for multiple tariffs", async () => {
    const updatedAt = "2026-11-23T22:00:00.000Z";
    mockApi(tariffManagerSession, {
      tariffs: [
        {
          label: "Básica de prueba",
          priceCents: 450000,
          version: 1,
          updatedAt,
        },
        {
          label: "Especial de prueba",
          priceCents: 1100000,
          version: 1,
          updatedAt,
        },
      ],
    });
    window.history.pushState({}, "", "/gestion/tarifario");
    renderApp();
    const basicTariff = { name: "Seleccionar tarifa Básica de prueba" };
    await screen.findByRole("checkbox", basicTariff);
    expect(screen.queryByText("0 tarifas seleccionadas")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Filtros de tarifas" }));
    const filters = document.getElementById("tariff-filters")!;
    const filterPrice = within(filters).getByRole("textbox", { name: "Precio" });
    fireEvent.change(filterPrice, { target: { value: "11000" } });
    expect(screen.queryByRole("checkbox", basicTariff)).not.toBeInTheDocument();
    fireEvent.click(within(filters).getByRole("button", { name: "Limpiar precio" }));
    expect(filterPrice).toHaveValue("");
    expect(filterPrice).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Nueva tarifa" }));
    const price = screen.getByRole("textbox", { name: "Precio" });
    expect(price).toHaveValue("0");
    fireEvent.change(price, { target: { value: "abc $1.250,40" } });
    expect(price).toHaveValue("1250,40");
    fireEvent.change(price, { target: { value: "" } });
    expect(price).toHaveValue("");

    fireEvent.click(await screen.findByRole("checkbox", basicTariff));
    const edit = screen.getByRole("button", {
      name: "Editar precio de tarifa",
    });
    expect(edit).toBeEnabled();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Seleccionar tarifa Especial de prueba",
      }),
    );
    expect(edit).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Solicitar eliminación de tarifas" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Solicitar eliminación",
    });
    expect(dialog).toHaveTextContent("Básica de prueba, Especial de prueba");
    expect(
      within(dialog).getByRole("button", { name: "Enviar solicitud" }),
    ).toBeEnabled();
  });

  it("keeps the Promociones route separate from the Tarifario", async () => {
    mockApi(campaignManagerSession);
    window.history.pushState({}, "", "/gestion/promociones");
    renderApp();

    expect(
      await screen.findByRole("heading", { name: "Promociones", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Crear campaña" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Nueva campaña" }));
    expect(
      screen.getByRole("button", { name: "Crear campaña" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Guardar tarifa" }),
    ).not.toBeInTheDocument();
  });

  it("keeps public access links next to logout in Gestión", async () => {
    mockApi(sociaSession);
    window.history.pushState({}, "", "/gestion");
    renderApp();

    const header = await screen.findByRole("banner");
    const actions = within(header);
    expect(await actions.findByRole("button", { name: /Cerrar sesión/ })).toBeInTheDocument();
    const links = within(actions.getByRole("navigation", { name: "Accesos públicos" }));
    expect(links.getByRole("link", { name: "Portal de proveedoras" })).toHaveAttribute("href", "/portal");
    expect(links.getByRole("link", { name: "Catálogo" })).toHaveAttribute("href", "/tienda/catalogo");
  });

  it("revokes the server session and clears the private view on logout", async () => {
    const requests = mockApi(sociaSession);
    renderApp();

    const logout = (
      await screen.findAllByRole("button", {
        name: "Cerrar sesión de socia.synthetic@example.invalid",
      })
    )[0]!;
    fireEvent.click(logout);
    expect(
      await screen.findByRole("button", { name: "Ingresar con Google" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(
        requests.some((request) => request.url === "/api/v1/auth/logout"),
      ).toBe(true);
    });
    const logoutRequest = requests.find(
      (request) => request.url === "/api/v1/auth/logout",
    );
    expect(new Headers(logoutRequest?.init?.headers).get("x-csrf-token")).toBe(
      "c".repeat(43),
    );
  });

  it("clears the local session in other tabs after a successful logout", async () => {
    class TestBroadcastChannel {
      static readonly channels: TestBroadcastChannel[] = [];
      onmessage: ((event: MessageEvent<unknown>) => void) | null = null;

      constructor(readonly name: string) {
        TestBroadcastChannel.channels.push(this);
      }

      postMessage(data: unknown) {
        for (const channel of TestBroadcastChannel.channels) {
          if (channel !== this && channel.name === this.name) {
            channel.onmessage?.({ data } as MessageEvent<unknown>);
          }
        }
      }

      close() {
        const index = TestBroadcastChannel.channels.indexOf(this);
        if (index >= 0) TestBroadcastChannel.channels.splice(index, 1);
      }
    }
    vi.stubGlobal("BroadcastChannel", TestBroadcastChannel);
    mockApi(sociaSession);
    renderApp();
    renderApp();

    await waitFor(() => {
      expect(
        screen.getAllByRole("button", {
          name: /Cerrar sesión de socia\.synthetic@example\.invalid/,
        }),
      ).toHaveLength(4);
    });
    await waitFor(() => {
      expect(
        TestBroadcastChannel.channels.filter(
          (channel) => channel.onmessage !== null,
        ),
      ).toHaveLength(2);
    });
    const logoutButtons = screen.getAllByRole("button", {
      name: /Cerrar sesión de socia\.synthetic@example\.invalid/,
    });
    fireEvent.click(logoutButtons[0]!);

    await waitFor(() => {
      expect(
        screen.getAllByRole("button", { name: "Ingresar con Google" }),
      ).toHaveLength(2);
    });
  });
});
