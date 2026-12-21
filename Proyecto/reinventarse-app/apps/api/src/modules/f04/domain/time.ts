import { DateTime } from "luxon";
export const zone = "America/Argentina/Cordoba";
export function boundaries(utc: string) {
  const date = DateTime.fromISO(utc, { setZone: true });
  if (!date.isValid || date.offset !== 0) throw new Error("INVALID_UTC");
  const day30 = date.setZone(zone).startOf("day").plus({ days: 30 });
  return {
    withdrawal: day30.toUTC().toISO(),
    exchangeExclusive: day30.plus({ days: 1 }).toUTC().toISO(),
  };
}
