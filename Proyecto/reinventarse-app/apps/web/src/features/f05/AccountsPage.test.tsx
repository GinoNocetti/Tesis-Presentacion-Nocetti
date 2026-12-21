// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import type { Withdrawal } from "@reinventarse/contracts";
import { FeedbackProvider } from "../../shared/ui/Feedback.js";
import { AccountsPage } from "./AccountsPage.js";
import type { MovementReference } from "./movement-consultation.js";

vi.mock("../security/session-context.js", () => ({
  useSession: () => ({ session: null }),
}));

vi.mock("./MovementConsultation.js", () => ({
  MovementConsultation: ({
    visible,
    detail,
    close,
  }: {
    readonly visible: boolean;
    readonly detail: MovementReference | null;
    readonly close: () => void;
  }) =>
    visible && detail ? (
      <section role="dialog" aria-label="Consulta compartida">
        <span>
          {detail.kind} {detail.id}
        </span>
        <button type="button" onClick={close}>
          Cerrar consulta
        </button>
      </section>
    ) : null,
}));

const supplier = {
  id: "c7f21a9e-410d-4ec0-a199-7c6463f4543e",
  name: "Proveedora de prueba",
  archived: false,
  reference: "c7f21a9e",
};
const withdrawal: Withdrawal = {
  id: "f7f21a9e-410d-4ec0-a199-7c6463f4543e",
  supplierId: supplier.id,
  supplierName: supplier.name,
  status: "protected",
  amount: "100.00",
  method: "cash",
  preparedAt: "2026-11-21T10:00:00Z",
  deliveryUntil: "2026-11-21T10:02:00Z",
  resolvedAt: null,
  mayDeliver: false,
  applications: [],
};

function renderAccount(client: QueryClient, query = "") {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter
        initialEntries={[`/gestion/saldos?cuenta=${supplier.id}${query}`]}
      >
        <FeedbackProvider>
          <AccountsPage
            canPayout
            isSocia
            csrf="synthetic"
            canRead={false}
            canStatement={false}
            canSeeSales={false}
            canInventory={false}
            canAdjust={false}
          />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("opens a recent withdrawal in the shared consultation and preserves the account view", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/withdrawals/active"))
        return Response.json({ intent: null });
      if (url.endsWith("/withdrawals"))
        return Response.json({
          items: [
            {
              ...withdrawal,
              status: "confirmed",
              resolvedAt: "2026-11-21T10:01:00Z",
            },
          ],
        });
      if (url.endsWith(supplier.id)) return Response.json(supplier);
      return Response.json({ items: [], next: null });
    }),
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  try {
    localStorage.removeItem("reinventarse.withdrawal-history.view");
    renderAccount(client);
    fireEvent.click(screen.getByText("Retiros recientes"));
    await screen.findByRole("button", {
      name: "Consultar retiro f7f21a9e",
    });
    const requestsBeforeSwitch = vi.mocked(fetch).mock.calls.length;
    fireEvent.click(
      screen.getByRole("button", { name: "Vista de grilla de datos" }),
    );
    const grid = screen.getByRole("table", {
      name: "Grilla de retiros recientes",
    });
    const consult = within(grid).getByRole("button", {
      name: "Consultar retiro f7f21a9e",
    });
    expect(vi.mocked(fetch).mock.calls).toHaveLength(requestsBeforeSwitch);
    fireEvent.click(consult);

    const dialog = await screen.findByRole("dialog", {
      name: "Consulta compartida",
    });
    expect(dialog).toHaveTextContent(`retiro ${withdrawal.id}`);
    expect(
      screen.getByRole("heading", { name: "Preparar retiro" }),
    ).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Cerrar consulta" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(consult).toBeVisible();
  } finally {
    localStorage.removeItem("reinventarse.withdrawal-history.view");
    cleanup();
    client.clear();
    vi.unstubAllGlobals();
  }
});

it.each([
  { decision: "Confirmar dinero ya entregado", status: "confirmed" },
  { decision: "Cancelar con certeza de no entrega", status: "cancelled" },
  { decision: "Marcar entrega incierta", status: "uncertain" },
  { decision: null, status: "confirmed" },
] as const)(
  "opens the consultation for $status and preserves the account when it closes ($decision)",
  async ({ decision, status }) => {
    let current: Withdrawal = decision ? withdrawal : { ...withdrawal, status };
    const resolve = vi.fn(() => {
      current = { ...withdrawal, status };
      return Response.json(current);
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/resolution")) return resolve();
        if (url.endsWith(`/withdrawals/${withdrawal.id}`))
          return Response.json(current);
        if (url.endsWith("/withdrawals/active"))
          return Response.json({
            intent:
              current.status === "protected" || current.status === "uncertain"
                ? current
                : null,
          });
        if (url.endsWith("/withdrawals"))
          return Response.json({ items: [current] });
        if (url.endsWith(supplier.id)) return Response.json(supplier);
        return Response.json({ items: [], next: null });
      }),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    try {
      renderAccount(client, `&retiro=${withdrawal.id}`);
      if (decision) {
        fireEvent.click(await screen.findByRole("button", { name: decision }));
        const confirmation = screen.getByRole("alertdialog", {
          name: "Resolver el retiro",
        });
        expect(confirmation).toHaveClass("confirm-dialog--columns");
        fireEvent.click(
          within(confirmation).getByRole("button", {
            name: "Confirmar decisión",
          }),
        );
      }

      const dialog = await screen.findByRole("dialog", {
        name: "Consulta compartida",
      });
      expect(dialog).toHaveTextContent(`retiro ${withdrawal.id}`);
      expect(resolve).toHaveBeenCalledTimes(decision ? 1 : 0);
      expect(
        screen.queryByRole("button", { name: "Volver a la cuenta" }),
      ).not.toBeInTheDocument();
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Cerrar consulta" }),
      );
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      expect(screen.getByText("Cuenta activa")).toBeVisible();
      if (status === "uncertain") {
        expect(await screen.findByLabelText("Qué verificaste")).toBeVisible();
        expect(
          screen.getByRole("button", { name: "Confirmar dinero ya entregado" }),
        ).toBeDisabled();
      } else {
        expect(
          await screen.findByRole("heading", { name: "Preparar retiro" }),
        ).toBeVisible();
        expect(
          screen.queryByRole("heading", { name: "Retiro de saldo" }),
        ).not.toBeInTheDocument();
      }
    } finally {
      cleanup();
      client.clear();
      vi.unstubAllGlobals();
    }
  },
);
