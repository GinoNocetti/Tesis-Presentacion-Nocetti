export function discountInCents(price: bigint, basisPoints: number): bigint {
  return (price * BigInt(basisPoints) + 5000n) / 10000n;
}
