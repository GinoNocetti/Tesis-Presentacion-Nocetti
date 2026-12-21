import { discountInCents } from "@reinventarse/contracts";

export { discountInCents } from "@reinventarse/contracts";
export { hashRequest } from "../../../http/request-hash.js";

export function normalizeText(value: string): string {
  return value.trim().normalize("NFC");
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export function businessDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Cordoba",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function anniversaryAfterTwoYears(receivedOn: string): string {
  const [yearText, monthText, dayText] = receivedOn.split("-");
  const year = Number(yearText) + 2;
  const month = Number(monthText);
  const day = Number(dayText);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const anniversaryDay = Math.min(day, lastDay);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(anniversaryDay).padStart(2, "0")}`;
}

export function isOlderThanTwoYears(
  receivedOn: string | null,
  now: Date,
): boolean {
  if (!receivedOn) return false;
  return businessDate(now) > anniversaryAfterTwoYears(receivedOn);
}

export function calculateDiscountCents(
  priceCents: number,
  percentBasisPoints: number,
): number {
  return Number(discountInCents(BigInt(priceCents), percentBasisPoints));
}


