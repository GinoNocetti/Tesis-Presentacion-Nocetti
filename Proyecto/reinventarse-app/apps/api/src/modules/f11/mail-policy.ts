export const orderMailEvent = "orders.confirmation.v1";
export const orderRequestMailEvent = "orders.request-confirmation.v1";
export const orderMailEvents = [orderMailEvent, orderRequestMailEvent];
export const orderMailUncertain = "order_mail_uncertain";

export function orderMailState(status: string, error: string | null) {
  if (status === "delivered") return "accepted";
  if (error === orderMailUncertain) return "uncertain";
  return status === "failed" ? "failed" : "pending";
}
