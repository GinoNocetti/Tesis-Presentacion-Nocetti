import type {
  CreateOrderRequest,
  OrderCart,
  OrderDetail,
  OrderManagementQuery,
  OrderRequestStatus,
  OrderConfirmationPreview,
  PublicOrderDetail,
  RecoveredOrder,
  RecentOrderReceipt,
  OrdersPage,
  OrderSummary,
  CatalogFavorites,
  InventoryDetail,
} from "@reinventarse/contracts";
import { requestJson } from "../../shared/api-client.js";
import { ApiClientError } from "../../shared/api-client.js";
import { catalogGet } from "../f10/catalog-client.js";

const shopPath = "/api/v1/orders";
const staffPath = "/api/v1/order-management";
export const cartPath = "/tienda/carrito";
export const orderConfirmationPath = "/tienda/pedidos/confirmar";
export const managementPath = "/gestion/pedidos";
export const orderDetailPath = (id: string) => `${managementPath}/${id}`;
export const saleFromOrderPath = (id: string, codes: readonly string[]) =>
  `/gestion/ventas?${new URLSearchParams({ pedido: id, prendas: codes.join(",") })}`;

export function ordersConfig(signal: AbortSignal) {
  return requestJson<{ accepting: boolean }>(`${shopPath}/config`, { signal });
}

export function reviewCart(codes: readonly string[], signal: AbortSignal) {
  return requestJson<OrderCart>(`${shopPath}/cart`, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ codes }),
  });
}

export function submitOrder(key: string, order: CreateOrderRequest) {
  return requestJson<OrderRequestStatus>(shopPath, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify(order),
  });
}

export async function fetchOrderRequest(
  key: string,
  signal: AbortSignal,
): Promise<OrderRequestStatus> {
  try {
    return await requestJson<OrderRequestStatus>(`${shopPath}/request/status`, {
      method: "POST",
      signal,
      headers: { "idempotency-key": key },
    });
  } catch (error) {
    if (!(error instanceof ApiClientError) || error.status !== 404) throw error;
    return { state: "confirmed", order: await recoverOrder(key, signal) };
  }
}

export function resendOrderRequest(key: string) {
  return requestJson<OrderRequestStatus>(`${shopPath}/request/resend`, {
    method: "POST",
    headers: { "idempotency-key": key },
  });
}

function orderPost<Result>(path: string, body: object, signal?: AbortSignal) {
  return requestJson<Result>(`${shopPath}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
}

export function previewOrderConfirmation(token: string, signal: AbortSignal) {
  return orderPost<OrderConfirmationPreview>(
    "/confirmation/preview",
    { token },
    signal,
  );
}

export function confirmOrderRequest(token: string, revision: string) {
  return orderPost<RecoveredOrder>("/confirmation", { token, revision });
}

export function cancelOrderRequest(token: string) {
  return orderPost<void>("/confirmation/cancel", { token });
}

export function lookupOrder(code: string, signal: AbortSignal) {
  return orderPost<PublicOrderDetail>("/lookup", { code }, signal);
}

export function recoverOrder(key: string, signal?: AbortSignal) {
  return requestJson<RecoveredOrder>(`${shopPath}/attempt`, {
    method: "POST",
    ...(signal ? { signal } : {}),
    headers: { "idempotency-key": key },
  });
}

export function fetchRecentOrders(
  attempts: readonly string[],
  signal: AbortSignal,
) {
  return requestJson<{ items: RecentOrderReceipt[] }>(`${shopPath}/recent`, {
    method: "POST",
    signal,
    credentials: "omit",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ attempts }),
  });
}

export function listOrders(search: OrderManagementQuery, signal: AbortSignal) {
  const params = new URLSearchParams(Object.entries(search));
  return requestJson<OrdersPage>(`${staffPath}?${params}`, { signal });
}

export function fetchOrderSummary(signal: AbortSignal) {
  return requestJson<OrderSummary>(`${staffPath}/summary`, { signal });
}

export function publicOrderGarments(
  codes: readonly string[],
  signal: AbortSignal,
) {
  return catalogGet<CatalogFavorites>(
    `/favorites?${new URLSearchParams({ codes: codes.join(",") })}`,
    signal,
  );
}

export function orderInventoryGarment(id: string, signal: AbortSignal) {
  return requestJson<InventoryDetail>(
    `/api/v1/inventory/${encodeURIComponent(id)}`,
    { signal },
  );
}

export function fetchOrder(id: string, signal: AbortSignal) {
  return requestJson<OrderDetail>(`${staffPath}/${encodeURIComponent(id)}`, {
    signal,
  });
}

export function discardOrder(id: string, csrf: string, reason: string) {
  return requestJson<void>(`${staffPath}/${encodeURIComponent(id)}/discard`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-csrf-token": csrf },
    body: JSON.stringify({ reason }),
  });
}
