import { expect, it } from "vitest";
import fc from "fast-check";
import { matrix, reverseLine } from "./financing.js";
import { purchase, purchaseUsingBalance, power, type Origin } from "./money.js";
import { halfUp } from "./oracle.test-support.js";
const text = (n: bigint) => `${n / 100n}.${String(n % 100n).padStart(2, "0")}`;
const value = (s: string) => BigInt(s.replace(".", ""));
it("T02 generated multi-origin × multi-line matrices preserve every margin and reverse exactly", () => {
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 1, max: 2000 }), {
        minLength: 1,
        maxLength: 8,
      }),
      fc.array(fc.integer({ min: 1, max: 2000 }), {
        minLength: 1,
        maxLength: 8,
      }),
      (balances, prices) => {
        const origins: Origin[] = balances.map((m, i) => ({
          id: `o${i}`,
          order: i,
          money: text(BigInt(m)),
          initialMoney: text(BigInt(m)),
          numerator: i % 2 ? "6" : "1",
          denominator: i % 2 ? "5" : "1",
          initialBonus: text(i % 2 ? halfUp(BigInt(m), 5n) : 0n),
          purchased: "0.00",
          benefit: "0.00",
          removedBonus: "0.00",
          eligible: i % 2 === 0,
        }));
        const lines = prices.map((p, i) => ({
          id: `l${i}`,
          order: i,
          price: text(BigInt(p)),
        }));
        const price = text(prices.reduce((a, b) => a + BigInt(b), 0n));
        const result = purchase(origins, price);
        const used = result.applications.reduce(
          (sum, a) => sum + value(a.debit),
          0n,
        );
        if (used > 0n)
          expect(purchaseUsingBalance(origins, text(used), price)).toEqual(
            result,
          );
        let ledger = matrix(result.applications, result.external, lines);
        for (const line of lines) {
          expect(
            ledger.cells
              .filter((c) => c.line === line.id)
              .reduce((a, c) => a + value(c.debit) + value(c.benefit), 0n) +
              value(ledger.external.find((c) => c.line === line.id)!.amount),
          ).toBe(value(line.price));
        }
        for (const application of result.applications) {
          expect(
            ledger.cells
              .filter((c) => c.origin === application.origin)
              .reduce((a, c) => a + value(c.debit), 0n),
          ).toBe(value(application.debit));
          expect(
            ledger.cells
              .filter((c) => c.origin === application.origin)
              .reduce((a, c) => a + value(c.benefit), 0n),
          ).toBe(value(application.benefit));
        }
        let remaining = result.origins;
        for (const line of [...lines].reverse()) {
          const before = JSON.stringify(
            ledger.cells.filter((c) => c.line !== line.id),
          );
          const undone = reverseLine(remaining, ledger, line.id);
          remaining = undone.origins;
          ledger = undone.financing;
          expect(
            JSON.stringify(ledger.cells.filter((c) => c.line !== line.id)),
          ).toBe(before);
          expect(() => reverseLine(remaining, ledger, line.id)).toThrow(
            "INVALID_REVERSAL",
          );
        }
        expect(remaining).toEqual(origins);
        // Repeat consumption after exact restitution: cannot create power.
        expect(purchase(remaining, price)).toEqual(result);
        expect(remaining.map(power)).toEqual(origins.map(power));
      },
    ),
    { seed: 20261110, numRuns: 2000 },
  );
}, 30000);
