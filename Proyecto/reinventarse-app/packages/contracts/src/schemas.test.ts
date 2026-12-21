import { FormatRegistry } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { describe, expect, it } from "vitest";
import {
  BulkSupplierDeletePreflightSchema,
  BulkSupplierIdsRequestSchema,
  CreateInventoryBatchRequestSchema,
  CreateInventoryItemRequestSchema,
  CreateSupplierRequestSchema,
  ErrorResponseSchema,
  UpdateInventoryItemRequestSchema,
} from "./schemas.js";

FormatRegistry.Set("uuid", (value) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
    value,
  ),
);

describe("HTTP contracts", () => {
  it("bounds batch supplier requests and returns only safe eligibility reasons", () => {
    const one = "a7f21a9e-410d-4ec0-a199-7c6463f4543e";
    const two = "b7f21a9e-410d-4ec0-a199-7c6463f4543e";
    expect(
      Value.Check(BulkSupplierIdsRequestSchema, { supplierIds: [one] }),
    ).toBe(true);
    expect(
      Value.Check(BulkSupplierIdsRequestSchema, { supplierIds: [one, one] }),
    ).toBe(false);
    expect(Value.Check(BulkSupplierIdsRequestSchema, { supplierIds: [] })).toBe(
      false,
    );
    expect(
      Value.Check(BulkSupplierIdsRequestSchema, {
        supplierIds: Array.from(
          { length: 51 },
          (_, index) =>
            `${String(index + 1).padStart(8, "0")}-0000-4000-8000-000000000000`,
        ),
      }),
    ).toBe(false);
    expect(
      Value.Check(BulkSupplierDeletePreflightSchema, {
        results: [
          { supplierId: one, eligible: true, reason: null },
          { supplierId: two, eligible: false, reason: "related_records" },
        ],
      }),
    ).toBe(true);
    expect(
      Value.Check(BulkSupplierDeletePreflightSchema, {
        results: [{ supplierId: one, eligible: false, reason: "email" }],
      }),
    ).toBe(false);
  });

  it("rejects additional error fields instead of silently stripping them", () => {
    expect(
      Value.Check(ErrorResponseSchema, {
        error: { code: "INTERNAL_ERROR", message: "Ocurrió un error." },
        requestId: "a7f21a9e-410d-4ec0-a199-7c6463f4543e",
        stack: "synthetic stack",
      }),
    ).toBe(false);
  });

  it("accepts the normalized error envelope", () => {
    expect(
      Value.Check(ErrorResponseSchema, {
        error: { code: "INTERNAL_ERROR", message: "Ocurrió un error." },
        requestId: "a7f21a9e-410d-4ec0-a199-7c6463f4543e",
      }),
    ).toBe(true);
  });

  it("accepts optional contact data without restricting email domains to .com", () => {
    expect(
      Value.Check(CreateSupplierRequestSchema, {
        name: "Proveedora sintética",
        email: "prueba+uat@example.invalid",
        phone: "+54 (353) 555-0123",
      }),
    ).toBe(true);
    expect(
      Value.Check(CreateSupplierRequestSchema, {
        name: "Proveedora sintética",
        phone: "54835324999680123",
      }),
    ).toBe(true);
    expect(
      Value.Check(CreateSupplierRequestSchema, {
        name: "Proveedora sin contacto",
      }),
    ).toBe(true);
  });

  it("rejects phone text, short numbers and values beyond the storage limit", () => {
    for (const phone of ["teléfono de prueba", "12345", "1".repeat(41)]) {
      expect(
        Value.Check(CreateSupplierRequestSchema, {
          name: "Proveedora sintética",
          phone,
        }),
      ).toBe(false);
    }
  });

  it("rejects malformed supplier email addresses without imposing a public TLD", () => {
    for (const email of [
      "not-an-email",
      "a b@example.invalid",
      "x..y@example.com",
    ]) {
      expect(
        Value.Check(CreateSupplierRequestSchema, {
          name: "Proveedora sintética",
          email,
        }),
      ).toBe(false);
    }
  });

  it("requires one supplier for a receipt batch and forbids item-level suppliers", () => {
    const supplierId = "a7f21a9e-410d-4ec0-a199-7c6463f4543e";
    expect(
      Value.Check(CreateInventoryBatchRequestSchema, {
        supplierId,
        items: [{ tariffLabel: "Base" }],
      }),
    ).toBe(true);
    expect(
      Value.Check(CreateInventoryBatchRequestSchema, {
        items: [{ supplierId, tariffLabel: "Base" }],
      }),
    ).toBe(false);
    expect(
      Value.Check(CreateInventoryBatchRequestSchema, {
        supplierId,
        items: [
          {
            supplierId: "b7f21a9e-410d-4ec0-a199-7c6463f4543e",
            tariffLabel: "Base",
          },
        ],
      }),
    ).toBe(false);
  });

  it("accepts an optional Unicode product name and explicit removal without allowing overlong values", () => {
    const supplierId = "a7f21a9e-410d-4ec0-a199-7c6463f4543e";
    expect(
      Value.Check(CreateInventoryItemRequestSchema, {
        supplierId,
        tariffLabel: "Base",
        productName: "  Campera azul — talle M 🧥  ",
      }),
    ).toBe(true);
    expect(
      Value.Check(CreateInventoryItemRequestSchema, {
        supplierId,
        tariffLabel: "Base",
      }),
    ).toBe(true);
    expect(
      Value.Check(CreateInventoryBatchRequestSchema, {
        supplierId,
        items: [{ tariffLabel: "Base", productName: "Vestido floral" }],
      }),
    ).toBe(true);
    expect(
      Value.Check(UpdateInventoryItemRequestSchema, {
        expectedVersion: 2,
        productName: null,
      }),
    ).toBe(true);
    expect(
      Value.Check(CreateInventoryItemRequestSchema, {
        supplierId,
        tariffLabel: "Base",
        productName: "x".repeat(161),
      }),
    ).toBe(false);
  });
});
