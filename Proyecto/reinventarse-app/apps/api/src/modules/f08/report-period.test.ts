import { describe, expect, it } from "vitest";
import { decimalDifference, reportPeriod } from "./report-snapshot.js";
import { normalizeReportPeriods } from "./routes.js";

describe("Calendario de reportes F08", () => {
  it("corta a medianoche local y conserva los días de ambos extremos del rango libre", () => {
    expect(
      reportPeriod({ unit: "custom", from: "2026-11-09", to: "2026-11-13" }),
    ).toEqual({
      unit: "custom",
      from: "2026-11-09",
      to: "2026-11-13",
      fromInclusive: "2026-11-09T03:00:00.000Z",
      toExclusive: "2026-11-14T03:00:00.000Z",
    });
  });

  it("normaliza semanas de lunes a domingo, meses y años con su año explícito", () => {
    expect(reportPeriod({ unit: "week", date: "2027-01-01" })).toMatchObject({
      from: "2026-12-28",
      to: "2027-01-03",
    });
    expect(reportPeriod({ unit: "month", date: "2028-02-29" })).toMatchObject({
      from: "2028-02-01",
      to: "2028-02-29",
    });
    expect(reportPeriod({ unit: "year", date: "2027-11-16" })).toMatchObject({
      from: "2027-01-01",
      to: "2027-12-31",
    });
  });

  it("rechaza fechas inválidas, rangos invertidos y comparaciones incompletas", () => {
    expect(() => reportPeriod({ unit: "day", date: "2026-02-29" })).toThrow();
    expect(() =>
      reportPeriod({ unit: "custom", from: "2026-11-13", to: "2026-11-09" }),
    ).toThrow();
    expect(() =>
      normalizeReportPeriods({
        from: "2026-11-10",
        to: "2026-11-10",
        compareFrom: "2026-11-15",
      }),
    ).toThrow();
    expect(() =>
      normalizeReportPeriods({
        unit: "month",
        from: "2026-11-10",
        to: "2026-12-10",
      }),
    ).toThrow();
    expect(() =>
      normalizeReportPeriods({
        unit: "day",
        from: "2026-11-10",
        compareTo: "2026-11-15",
      }),
    ).toThrow();
  });

  it("calcula la diferencia en centavos exactos por encima del entero seguro", () => {
    expect(
      decimalDifference("9007199254740993.01", "9007199254740993.02"),
    ).toBe("-0.01");
    expect(decimalDifference("0.00", "0.00")).toBe("0.00");
    expect(decimalDifference("10.00", "-1.13")).toBe("11.13");
  });
});
