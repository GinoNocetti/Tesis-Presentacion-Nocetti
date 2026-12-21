import { describe, expect, it } from "vitest";
import { hasCapability, validateEmployeeCapabilities } from "./capabilities.js";

describe("staff capabilities", () => {
  it("grants only the effective Socia profile its complete known scope", () => {
    expect(hasCapability("socia", [], "security.staff.manage")).toBe(true);
    expect(hasCapability("socia", [], "cash.partnerPayout.manage")).toBe(true);
    expect(hasCapability("empleada", [], "cash.read")).toBe(false);
  });

  it("keeps employee permissions inside the approved assignable set", () => {
    expect(
      validateEmployeeCapabilities(["cash.read", "supplierPayout.manage"]),
    ).toEqual(["cash.read", "supplierPayout.manage"]);
    expect(validateEmployeeCapabilities(["security.staff.manage"])).toBeNull();
    expect(validateEmployeeCapabilities(["cash.read", "cash.read"])).toBeNull();
    expect(validateEmployeeCapabilities(["future.unregistered"])).toBeNull();
  });
});
