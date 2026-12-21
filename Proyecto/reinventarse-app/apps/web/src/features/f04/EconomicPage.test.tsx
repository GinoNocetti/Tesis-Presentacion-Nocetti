// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type {
  EconomicConditions,
  OpeningFundStatus,
} from "@reinventarse/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { requestJson } from "../../shared/api-client.js";
import { FeedbackProvider } from "../../shared/ui/Feedback.js";
import { EconomicPage } from "./EconomicPage.js";

vi.mock("../../shared/api-client.js", () => ({ requestJson: vi.fn() }));
vi.mock("../security/session-context.js", () => ({
  useSession: () => ({
    session: { actor: { role: "socia" }, csrfToken: "synthetic" },
  }),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function renderPage(area: "conditions" | "fund") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: 0 } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider>
        <EconomicPage area={area} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

const fixtureDate = "2026-11-22T00:24:00Z";

it("updates the proportional segments from the draft and keeps the existing validation before review", async () => {
  vi.mocked(requestJson).mockResolvedValue({
    version: 1,
    effectiveAt: fixtureDate,
    algorithm: "f00-budget-v2",
    monetarySupplierBps: 5000,
    monetaryBusinessBps: 5000,
    reinvestmentSupplierBps: 6000,
    reinvestmentBusinessBps: 4000,
  } satisfies EconomicConditions);
  renderPage("conditions");
  const monetary = await screen.findByLabelText(
    /Parte monetaria de la proveedora/,
  );
  const reinvestment = screen.getByLabelText(
    /Parte de reinversión de la proveedora/,
  );
  const review = screen.getByRole("button", { name: "Revisar cambios" });

  fireEvent.change(monetary, { target: { value: "45abc" } });
  expect(monetary).toHaveValue("50");
  fireEvent.change(monetary, { target: { value: "24" } });
  expect(monetary).toHaveValue("24");
  fireEvent.change(monetary, { target: { value: "244" } });
  expect(monetary).toHaveValue("100");
  fireEvent.change(reinvestment, { target: { value: "100,01" } });
  expect(reinvestment).toHaveValue("100");
  fireEvent.change(reinvestment, { target: { value: "6000" } });
  expect(reinvestment).toHaveValue("100");
  fireEvent.change(reinvestment, { target: { value: "" } });
  expect(reinvestment).toHaveValue("0");
  fireEvent.change(reinvestment, { target: { value: "06" } });
  expect(reinvestment).toHaveValue("6");
  fireEvent.change(reinvestment, { target: { value: "60" } });
  fireEvent.change(monetary, { target: { value: "" } });
  expect(monetary).toHaveValue("0");
  fireEvent.click(review);
  expect(monetary).toHaveAttribute("aria-invalid", "true");

  fireEvent.change(monetary, { target: { value: "70,25" } });
  fireEvent.click(review);
  expect(reinvestment).toHaveAttribute("aria-invalid", "true");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

  const [supplierAmount, businessAmount] = ["70,25 %", "29,75 %"].map((label) =>
    screen.getByText(label, { selector: '[aria-hidden="true"] strong' }),
  );
  expect(supplierAmount?.parentElement?.parentElement).toHaveStyle({
    width: "70.25%",
  });
  expect(businessAmount?.parentElement?.parentElement).toHaveStyle({
    width: "29.75%",
  });

  fireEvent.change(reinvestment, { target: { value: "75" } });
  fireEvent.click(review);
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  expect(screen.getByText("Versión 1")).toBeInTheDocument();
  expect(requestJson).toHaveBeenCalledTimes(1);
});

it("masks all registered amounts and restores them with the same control", async () => {
  vi.mocked(requestJson).mockResolvedValue({
    fund: {
      cash: "1200.00",
      transfer: "200.00",
      total: "1400.00",
      recordedAt: fixtureDate,
    },
  } satisfies OpeningFundStatus);
  renderPage("fund");
  const summary = await screen.findByRole("region", {
    name: "Fondo registrado",
  });
  const total = /1\.400,00/;
  expect(within(summary).getByText(total)).toBeInTheDocument();
  fireEvent.click(
    within(summary).getByRole("button", { name: "Ocultar valores" }),
  );
  expect(within(summary).getAllByText("Importe oculto")).toHaveLength(3);
  expect(within(summary).queryByText(total)).not.toBeInTheDocument();
  fireEvent.click(
    within(summary).getByRole("button", { name: "Vista de grilla de datos" }),
  );
  const grid = within(summary).getByRole("table", { name: "Fondo registrado" });
  expect(within(grid).getAllByText("Importe oculto")).toHaveLength(3);
  expect(within(grid).queryByText(total)).not.toBeInTheDocument();
  fireEvent.click(
    within(summary).getByRole("button", { name: "Mostrar valores" }),
  );
  expect(within(grid).getByText(total)).toBeInTheDocument();
  fireEvent.click(
    within(summary).getByRole("button", { name: "Vista de tarjetas" }),
  );
  expect(grid).not.toBeInTheDocument();
  expect(within(summary).getByText(total)).toBeInTheDocument();
});
