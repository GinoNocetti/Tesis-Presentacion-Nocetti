import { createHmac, timingSafeEqual } from "node:crypto";

export const orderRequestValidityMs = 86_400_000;
export const orderResendDelayMs = 60_000;
export const orderMaxResends = 3;

export function orderLinkToken(secret: string, id: string, generation: number) {
  const reference = `${id}.${generation}`;
  const proof = createHmac("sha256", secret)
    .update(`reinventarse:order-request:v1:${reference}`)
    .digest("base64url");
  return `${reference}.${proof}`;
}

export function readOrderLink(secret: string, token: string) {
  const parsed =
    /^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.([1-4])\.[A-Za-z0-9_-]{43}$/u.exec(
      token,
    );
  if (!parsed) return null;
  const id = parsed[1]!;
  const generation = Number(parsed[2]);
  const expected = orderLinkToken(secret, id, generation);
  return timingSafeEqual(Buffer.from(token), Buffer.from(expected))
    ? { id, generation }
    : null;
}
