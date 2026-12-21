import {
  EMPLOYEE_ASSIGNABLE_CAPABILITIES,
  STAFF_CAPABILITIES,
  type StaffCapability,
  type StaffRole,
} from "@reinventarse/contracts";

export { EMPLOYEE_ASSIGNABLE_CAPABILITIES };

const knownCapabilities = new Set<string>(STAFF_CAPABILITIES);
const employeeAssignable = new Set<string>(EMPLOYEE_ASSIGNABLE_CAPABILITIES);

export function isStaffCapability(value: string): value is StaffCapability {
  return knownCapabilities.has(value);
}

export function isEmployeeAssignableCapability(
  value: string,
): value is (typeof EMPLOYEE_ASSIGNABLE_CAPABILITIES)[number] {
  return employeeAssignable.has(value);
}

export function hasCapability(
  role: StaffRole,
  granted: readonly string[],
  capability: StaffCapability,
): boolean {
  if (!isStaffCapability(capability)) return false;
  return role === "socia" || granted.includes(capability);
}

export function validateEmployeeCapabilities(
  values: readonly string[],
): readonly (typeof EMPLOYEE_ASSIGNABLE_CAPABILITIES)[number][] | null {
  const unique = new Set(values);
  if (unique.size !== values.length) return null;
  if ([...unique].some((value) => !isEmployeeAssignableCapability(value))) {
    return null;
  }
  return [...unique] as (typeof EMPLOYEE_ASSIGNABLE_CAPABILITIES)[number][];
}
