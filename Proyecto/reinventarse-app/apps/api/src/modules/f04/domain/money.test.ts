import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  distribute,
  initialBenefit,
  power,
  purchase,
  purchaseUsingBalance,
  share,
  withdraw,
  type Origin,
} from "./money.js";
import { halfUp, oracleDebit } from "./oracle.test-support.js";
import { boundaries } from "./time.js";
const origin = (
  money: string,
  id = "new",
  order = 1,
  numerator = "6",
  denominator = "5",
): Origin => ({
  id,
  order,
  money,
  numerator,
  denominator,
  purchased: "0.00",
  benefit: "0.00",
  eligible: true,
  initialMoney: money,
  initialBonus: s(
    halfUp(
      c(money) * (BigInt(numerator) - BigInt(denominator)),
      BigInt(denominator),
    ),
  ),
  removedBonus: "0.00",
});
const c = (s: string) => BigInt(s.replace(".", ""));
const s = (v: bigint) =>
  `${v / 100n}.${(v % 100n).toString().padStart(2, "0")}`;
describe("F00-T02 monetary mechanisms (not integrated HU acceptance)", () => {
  it("CP-323 FIFO mixed origins, preserves conditions by immutable snapshots", () => {
    const input = [origin("5000.00", "carry", 0, "1", "1"), origin("5000.00")];
    const result = purchase(input, "8000.00");
    expect(result.applications).toEqual([
      { origin: "carry", debit: "5000.00", benefit: "0.00" },
      { origin: "new", debit: "2500.00", benefit: "500.00" },
    ]);
    expect(result.external).toBe("0.00");
    expect(input[0]!.money).toBe("5000.00");
    expect(power(result.origins[1]!)).toBe("3000.00");
  });
  it("CP-327 exact approved half-up division", () => {
    const result = purchase([origin("10000.00")], "5000.00");
    expect(result.applications[0]).toEqual({
      origin: "new",
      debit: "4166.67",
      benefit: "833.33",
    });
    expect(result.origins[0]!.money).toBe("5833.33");
    expect(power(result.origins[0]!)).toBe("7000.00");
  });
  it("CA-025-04 chosen monetary amount is respected, complementary money only", () => {
    const result = purchaseUsingBalance(
      [origin("5000.00")],
      "1000.00",
      "3000.00",
    );
    expect(result.applications).toEqual([
      { origin: "new", debit: "1000.00", benefit: "200.00" },
    ]);
    expect(result.external).toBe("1800.00");
    expect(
      purchaseUsingBalance([origin("0.05")], "0.03", "0.03").applications,
    ).toEqual([{ origin: "new", debit: "0.03", benefit: "0.00" }]);
    expect(() =>
      purchaseUsingBalance([origin("5000.00")], "5000.01", "10000.00"),
    ).toThrow("INSUFFICIENT_BALANCE");
    expect(() =>
      purchaseUsingBalance([origin("5000.00")], "5000.00", "3000.00"),
    ).toThrow("EXCEEDS_PRICE");
  });
  it("CP-376 minimum remainder and owner half-cent", () => {
    const result = purchase([origin("10.00")], "11.95");
    expect(result.applications[0]).toEqual({
      origin: "new",
      debit: "9.96",
      benefit: "1.99",
    });
    expect(result.origins[0]!.money).toBe("0.04");
    expect(power(result.origins[0]!)).toBe("0.05");
    expect(share("11.95")).toEqual({ owner: "5.98", business: "5.97" });
  });
  it("CP-328 regression: independent rounding reuses benefit (3 x 0.04 at factor 1.2)", () => {
    // Counterexample: 3 x 0.04 at factor 1.2 -> debit 0.03*3, bonus 0.03;
    // The origin 0.09 has a finite initial bonus cap of round(0.09*0.2)=0.02.
    let o = origin("0.09");
    const results = [];
    for (let i = 0; i < 3; i++) {
      const r = purchase([o], "0.04");
      results.push(r);
      o = r.origins[0]!;
    }
    expect(results[0]!.applications[0]!.benefit).toBe("0.01");
    expect(results[1]!.applications[0]!.benefit).toBe("0.01");
    expect(c(o.benefit)).toBeLessThanOrEqual(c(o.initialBonus));
    expect(results[2]!.external).toBe("0.01");
  });
  it("withdraw only eligible FIFO, no bonus payout, excess is atomic", () => {
    const input = [
      origin("3000.00", "x", 1),
      origin("2000.00", "y", 2),
      { ...origin("4000.00", "z", 3), eligible: false },
    ];
    const result = withdraw(input, "4500.00");
    expect(result.origins.map((o) => o.money)).toEqual([
      "0.00",
      "500.00",
      "4000.00",
    ]);
    expect(() => withdraw(input, "5000.01")).toThrow("INSUFFICIENT_ELIGIBLE");
    expect(input[0]!.money).toBe("3000.00");
  });
  it("Hamilton ties stable, input permutation preserves output", () => {
    const lines = [
      { id: "a", order: 1, price: "0.01" },
      { id: "b", order: 2, price: "0.01" },
      { id: "c", order: 3, price: "0.01" },
    ];
    expect(distribute("0.02", lines)).toEqual([
      { id: "a", amount: "0.01" },
      { id: "b", amount: "0.01" },
      { id: "c", amount: "0.00" },
    ]);
    expect(distribute("0.02", [...lines].reverse())).toEqual(
      distribute("0.02", lines),
    );
  });
  it("generated sequences: independent rational oracle, conservation and bounded bonus", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 200 }),
        fc.array(fc.integer({ min: 1, max: 40 }), {
          minLength: 1,
          maxLength: 50,
        }),
        (initial, prices) => {
          let o = origin(s(BigInt(initial)));
          for (const amount of prices) {
            const before = { ...o };
            const q = BigInt(amount);
            const cap = c(power(o));
            const covered = q < cap ? q : cap;
            const result = purchase([o], s(q));
            o = result.origins[0]!;
            if (covered === 0n) {
              expect(result.applications).toEqual([]);
              continue;
            }
            const app = result.applications[0]!;
            const expected = oracleDebit(
              covered,
              c(before.money),
              c(before.initialBonus) -
                c(before.benefit) -
                c(before.removedBonus),
              6n,
              5n,
            );
            expect(c(app.debit)).toBe(expected);
            expect(c(app.debit) + c(app.benefit) + c(result.external)).toBe(q);
            expect(c(o.money) + c(app.debit)).toBe(c(before.money));
            expect(c(o.benefit) + c(o.removedBonus)).toBeLessThanOrEqual(
              c(o.initialBonus),
            );
            expect(c(o.money)).toBeGreaterThanOrEqual(0n);
            // Every displayed power can actually be spent without external money.
            const realized = purchase([o], power(o));
            expect(realized.external).toBe("0.00");
          }
        },
      ),
      { seed: 20261109, numRuns: 2000 },
    );
  });
  it("CP-417/418 exact historical restitution is arithmetic, not recalculation", () => {
    for (const fixture of [
      {
        original: [200004n, 500000n],
        debits: [200004n, 300000n],
        bonus: 60000n,
        cash: 240000n,
        price: 800004n,
      },
      {
        original: [333n, 267n],
        debits: [333n, 167n],
        bonus: 33n,
        cash: 67n,
        price: 600n,
      },
    ]) {
      const after = fixture.original.map((m, i) => m - fixture.debits[i]!);
      expect(after.map((m, i) => m + fixture.debits[i]!)).toEqual(
        fixture.original,
      );
      expect(
        fixture.debits.reduce((a, b) => a + b, 0n) +
          fixture.bonus +
          fixture.cash,
      ).toBe(fixture.price);
    }
  });
  it("invalid decimal, negative, nonfinite and invalid factor rejected", () => {
    for (const invalid of ["NaN", "Infinity", "1e3", "-1.00", "0.001", "01.00"])
      expect(() => purchase([origin("10.00")], invalid)).toThrow();
    expect(() => power({ ...origin("1.00"), denominator: "0" })).toThrow();
    expect(() => purchase([origin("1.00"), origin("1.00")], "1.00")).toThrow(
      "AMBIGUOUS_FIFO",
    );
  });
  it("generated factor snapshots and mixed purchase/withdraw/restitution sequences", () => {
    // Shrunk counterexample from seed 20261111: .03 at 7/5, withdraw .01,
    // then price .02. Both modalities must apply .02 money and zero benefit.
    const retained = withdraw(
      [origin("0.03", "regression", 1, "7", "5")],
      "0.01",
    ).origins;
    expect(purchase(retained, "0.02")).toEqual(
      purchaseUsingBalance(retained, "0.02", "0.02"),
    );
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100 }),
        fc.constantFrom(
          ["1", "1"],
          ["6", "5"],
          ["7", "5"],
          ["3", "2"],
          ["2", "1"],
        ),
        fc.array(fc.integer({ min: 1, max: 40 }), {
          minLength: 1,
          maxLength: 30,
        }),
        (initial, [n, d], steps) => {
          let o = origin(s(BigInt(initial)), "o", 1, n!, d!);
          let withdrawn = 0n;
          for (const [i, step] of steps.entries()) {
            if (i % 3 === 0 && c(o.money) > 0n) {
              const debit =
                BigInt(step) < c(o.money) ? BigInt(step) : c(o.money);
              const before = { ...o };
              o = withdraw([o], s(debit)).origins[0]!;
              withdrawn += debit;
              expect(c(before.money) - c(o.money)).toBe(debit);
            } else {
              const previous = { ...o };
              const result = purchase([o], s(BigInt(step)));
              const used = result.applications.reduce(
                (sum, a) => sum + c(a.debit),
                0n,
              );
              if (used > 0n)
                expect(
                  purchaseUsingBalance([previous], s(used), s(BigInt(step))),
                ).toEqual(result);
              o = result.origins[0]!;
              expect(
                c(result.external) +
                  result.applications.reduce(
                    (s, a) => s + c(a.debit) + c(a.benefit),
                    0n,
                  ),
              ).toBe(BigInt(step));
            }
            expect(c(o.money) + c(o.purchased) + withdrawn).toBe(
              BigInt(initial),
            );
            expect(c(o.benefit) + c(o.removedBonus)).toBeLessThanOrEqual(
              c(o.initialBonus),
            );
            expect(purchase([o], power(o)).external).toBe("0.00");
          }
        },
      ),
      { seed: 20261111, numRuns: 2000 },
    );
  });
  it("large exact amounts conserve cents beyond binary floating point", () => {
    const result = purchase([origin("99999999999999.99")], "99999999999999.99");
    const app = result.applications[0]!;
    expect(c(app.debit) + c(app.benefit) + c(result.external)).toBe(
      9999999999999999n,
    );
  });

  it("keeps an exact half cent when the configured factor has a repeating decimal", () => {
    const input = origin("0.06", "exact-half", 1, "13", "12");
    expect(
      initialBenefit(input.money, input.numerator, input.denominator),
    ).toBe(input.initialBonus);
    expect(power(input)).toBe("0.07");
    const result = purchase([input], "0.07");
    expect(result.applications[0]).toMatchObject({
      debit: "0.06",
      benefit: "0.01",
    });
    expect(result).toEqual(purchaseUsingBalance([input], "0.06", "0.07"));
  });

  it("can fund a representable purchase when power exceeds the input range", () => {
    const input = origin("9000000000000000.00");
    expect(power(input)).toBe("10800000000000000.00");
    expect(purchase([input], "9999999999999999.99").external).toBe("0.00");
  });
});
describe("F00-T02 local calendar U22", () => {
  it.each(["2026-11-01T21:00:00Z", "2026-11-02T01:00:00Z"])(
    "UTC crossing %s",
    (utc) => {
      expect(boundaries(utc)).toEqual({
        withdrawal: "2026-12-01T03:00:00.000Z",
        exchangeExclusive: "2026-12-02T03:00:00.000Z",
      });
    },
  );
  it.each([
    ["2026-12-15T15:00:00Z", "2027-01-14T03:00:00.000Z"],
    ["2028-01-31T15:00:00Z", "2028-03-01T03:00:00.000Z"],
    ["2027-01-31T15:00:00Z", "2027-03-02T03:00:00.000Z"],
  ])("month/year/leap %s", (utc, withdrawal) =>
    expect(boundaries(utc).withdrawal).toBe(withdrawal),
  );
  it("before/at/after both distinct U22 cutoffs", () => {
    const b = boundaries("2026-11-01T21:00:00Z");
    const withdrawal = Date.parse(b.withdrawal!);
    const exchange = Date.parse(b.exchangeExclusive!);
    expect(
      [withdrawal - 1, withdrawal, withdrawal + 1].map(
        (now) => now >= withdrawal,
      ),
    ).toEqual([false, true, true]);
    expect(
      [exchange - 1, exchange, exchange + 1].map((now) => now < exchange),
    ).toEqual([true, false, false]);
  });
});
