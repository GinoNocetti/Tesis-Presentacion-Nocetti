import { describe, expect, it } from "vitest";
import {
  calculateDiscountCents,
  businessDate,
  hashRequest,
  isOlderThanTwoYears,
} from "./rules.js";

describe("F03 date, price and retry rules", () => {
  it("uses the configured Argentine business date across the UTC day boundary", () => {
    expect(businessDate(new Date("2026-11-12T02:00:00.000Z"))).toBe(
      "2026-11-11",
    );
    expect(businessDate(new Date("2026-11-12T15:00:00.000Z"))).toBe(
      "2026-11-12",
    );
  });

  it("requires a known intake date and a day strictly after the two-year anniversary", () => {
    expect(
      isOlderThanTwoYears(null, new Date("2026-11-12T15:00:00.000Z")),
    ).toBe(false);
    expect(
      isOlderThanTwoYears("2024-11-12", new Date("2026-11-12T15:00:00.000Z")),
    ).toBe(false);
    expect(
      isOlderThanTwoYears("2024-11-11", new Date("2026-11-12T15:00:00.000Z")),
    ).toBe(true);
  });

  it("uses the clamped February 29 anniversary in non-leap years", () => {
    expect(
      isOlderThanTwoYears("2024-02-29", new Date("2026-02-28T15:00:00.000Z")),
    ).toBe(false);
    expect(
      isOlderThanTwoYears("2024-02-29", new Date("2026-03-01T15:00:00.000Z")),
    ).toBe(true);
  });

  it("rounds percentage discounts to cents and does not stack them", () => {
    expect(calculateDiscountCents(999, 1_000)).toBe(100);
    expect(calculateDiscountCents(1_000, 2_000)).toBe(200);
    expect(calculateDiscountCents(1_000, 10_000)).toBe(1_000);
  });

  it("hashes equivalent request objects independently of property order", () => {
    expect(
      hashRequest({ name: "A", contact: { phone: "1", email: null } }),
    ).toBe(hashRequest({ contact: { email: null, phone: "1" }, name: "A" }));
    expect(hashRequest({ name: "A" })).not.toBe(hashRequest({ name: "B" }));
  });
});
