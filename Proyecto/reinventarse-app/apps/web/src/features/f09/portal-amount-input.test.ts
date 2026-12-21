import { describe, expect, it } from "vitest";
import { parsePortalAmount } from "./portal-amount-input.js";

describe("portal amount input", () => {
  it.each([
    ["1500", "1500.00"],
    ["$ 1.500,50", "1500.50"],
    ["1.500", "1500.00"],
    ["12.50", "12.50"],
    ["9.999.999.999.999.999,99", "9999999999999999.99"],
  ])("normalizes %s without losing cents", (input, expected) => {
    expect(parsePortalAmount(input)).toBe(expected);
  });

  it.each([
    "",
    "-1500",
    "1,234",
    "texto",
    "12.34,50",
    "10.000.000.000.000.000,00",
  ])("rejects invalid or out-of-range input %j", (input) =>
    expect(parsePortalAmount(input)).toBeNull(),
  );
});
