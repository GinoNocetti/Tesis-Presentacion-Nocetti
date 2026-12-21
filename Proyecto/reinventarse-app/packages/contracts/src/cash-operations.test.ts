import { Value } from "@sinclair/typebox/value";
import { describe, expect, it } from "vitest";
import {
  DirectCashSchema,
  PrepareWithdrawalSchema,
  ResolveWithdrawalSchema,
} from "./cash-operations.js";

describe("F06 request boundaries", () => {
  it("accepts a withdrawal amount and medium, with actor and delivery state supplied by the server", () => {
    expect(
      Value.Check(PrepareWithdrawalSchema, { amount: "12.05", method: "cash" }),
    ).toBe(true);
    expect(
      Value.Check(PrepareWithdrawalSchema, {
        amount: "-12.05",
        method: "cash",
      }),
    ).toBe(false);
    expect(
      Value.Check(PrepareWithdrawalSchema, {
        amount: "12.055",
        method: "cash",
      }),
    ).toBe(false);
    expect(
      Value.Check(PrepareWithdrawalSchema, { amount: "12.05", method: "card" }),
    ).toBe(false);
    expect(
      Value.Check(PrepareWithdrawalSchema, {
        amount: "12.05",
        method: "cash",
        status: "confirmed",
      }),
    ).toBe(false);
  });
  it("accepts explicit physical outcomes and requires a distinct structure for direct cash operations", () => {
    expect(
      Value.Check(ResolveWithdrawalSchema, {
        decision: "uncertain",
        note: "Entrega por verificar",
      }),
    ).toBe(true);
    expect(Value.Check(ResolveWithdrawalSchema, { decision: "unlock" })).toBe(
      false,
    );
    expect(
      Value.Check(DirectCashSchema, {
        kind: "expense",
        amount: "10.00",
        method: "cash",
      }),
    ).toBe(false);
    expect(
      Value.Check(DirectCashSchema, {
        kind: "internal-transfer",
        amount: "10.00",
        method: "cash",
        destination: "transfer",
      }),
    ).toBe(true);
    expect(
      Value.Check(DirectCashSchema, {
        kind: "internal-transfer",
        amount: "10.00",
        method: "cash",
        destination: "transfer",
        concept: "Gasto",
      }),
    ).toBe(false);
  });
});
