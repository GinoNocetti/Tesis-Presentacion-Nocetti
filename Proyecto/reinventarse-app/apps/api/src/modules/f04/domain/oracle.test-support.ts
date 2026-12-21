// Independent oracle: integer cents/rational arithmetic, no decimal.js or production imports.
export const halfUp = (n: bigint, d: bigint) => (2n * n + d) / (2n * d);
export function oracleDebit(
  q: bigint,
  m: bigint,
  remainingBonus: bigint,
  n: bigint,
  d: bigint,
) {
  const candidates: bigint[] = [];
  for (let debit = 1n; debit <= m && debit <= q; debit++) {
    if (q - debit <= remainingBonus && q - debit <= halfUp(debit * (n - d), d))
      candidates.push(debit);
  }
  if (!candidates.length) throw new Error("NO_SOLUTION");
  const target = halfUp(q * d, n);
  const distance = (a: bigint) => (a > target ? a - target : target - a);
  candidates.sort((a, b) =>
    distance(a) < distance(b)
      ? -1
      : distance(a) > distance(b)
        ? 1
        : a > b
          ? -1
          : 1,
  );
  return candidates[0]!;
}
