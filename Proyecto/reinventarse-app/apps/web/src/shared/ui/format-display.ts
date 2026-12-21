export const wholeNumber = new Intl.NumberFormat("es-AR", {
  useGrouping: true,
});

export function formatArgentineMoney(amount: string) {
  const [whole, fraction] = amount.replace(/^-/, "").split(".");
  const sign = amount.startsWith("-") ? "−" : "";
  const cents = fraction === "00" ? "" : "," + fraction;
  return sign + "$" + wholeNumber.format(BigInt(whole!)) + cents;
}
