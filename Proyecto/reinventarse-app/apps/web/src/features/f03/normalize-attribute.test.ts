import { describe, expect, it } from "vitest";
import { normalizeInventoryAttribute } from "./normalize-attribute.js";

describe("normalizeInventoryAttribute", () => {
  it("cleans spacing and presents ordinary labels consistently", () => {
    expect(normalizeInventoryAttribute("  azul   marino ")).toBe("Azul Marino");
    expect(normalizeInventoryAttribute("rosa/negro")).toBe("Rosa/Negro");
  });

  it("preserves acronyms, sizes and deliberately mixed brand casing", () => {
    expect(normalizeInventoryAttribute("xxl")).toBe("XXL");
    expect(normalizeInventoryAttribute("H&M")).toBe("H&M");
    expect(normalizeInventoryAttribute("eBay")).toBe("eBay");
    expect(normalizeInventoryAttribute("McQueen")).toBe("McQueen");
  });
});
