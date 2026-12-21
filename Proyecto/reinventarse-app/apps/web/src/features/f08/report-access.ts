import type { StaffCapability, StaffRole } from "@reinventarse/contracts";

export function canOpenReports(actor: {
  role: StaffRole;
  capabilities: readonly StaffCapability[];
}) {
  return (
    actor.role === "socia" ||
    actor.capabilities.some(
      (capability) =>
        capability === "cash.read" ||
        capability === "inventory.manage" ||
        capability === "sales.manage",
    )
  );
}
