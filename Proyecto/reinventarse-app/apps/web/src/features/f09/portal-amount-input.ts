import { decimalInput } from "../f05/shared.js";

export function parsePortalAmount(input: string) {
  const amount = input.trim().replace(/^\$\s*/, "");
  const grouped = /^(\d{1,3}(?:\.\d{3})+)(,\d{1,2})?$/.exec(amount);
  return decimalInput(
    grouped ? grouped[1]!.replaceAll(".", "") + (grouped[2] ?? "") : amount,
  );
}
