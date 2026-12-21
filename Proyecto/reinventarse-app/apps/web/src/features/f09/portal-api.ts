import type {
  PortalApplications,
  PortalBalance,
  PortalCredit,
  PortalEmailStatus,
  PortalInvitationLinkStatus,
  PortalInvitationInput,
  PortalMovements,
  PortalOperation,
  PortalPurchaseReceipt,
  PortalRevisions,
  PortalSession,
  PortalStatement,
  PortalStatementQuery,
  PortalStatus,
  PublicFirebaseConfig,
  Simulation,
  SimulationRequest,
} from "@reinventarse/contracts";
import { ApiClientError, requestJson } from "../../shared/api-client.js";

const base = "/api/v1/portal";
export const privatePortalKey = ["supplier-portal-private"];
const path = (suffix: string, after?: string) =>
  `${base}${suffix}${after ? `?after=${encodeURIComponent(after)}` : ""}`;
const manage = (supplierId: string) =>
  `/api/v1/suppliers/${encodeURIComponent(supplierId)}/portal-access`;
function command(method: "POST" | "DELETE", body?: object, csrf?: string) {
  return {
    method,
    signal: AbortSignal.timeout(15_000),
    headers: {
      "x-portal-request": "1",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(csrf ? { "x-csrf-token": csrf } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}
const read = () => ({
  signal: AbortSignal.timeout(15_000),
  cache: "no-store" as const,
});
export const portalApi = {
  session: () => requestJson<PortalSession>(path("/session"), read()),
  async firebaseConfig() {
    try {
      return await requestJson<PublicFirebaseConfig>(path("/public-config"), read());
    } catch (error) {
      if (!(error instanceof ApiClientError) || error.status !== 404) throw error;
      return requestJson<PublicFirebaseConfig>("/api/v1/public-config", read());
    }
  },
  exchange: (idToken: string, invitation?: string, verification?: string) =>
    requestJson<PortalSession>(
      path("/session"),
      command("POST", { idToken, invitation, verification }),
    ),
  invitationStatus: (invitation: string, verification?: string) =>
    requestJson<PortalInvitationLinkStatus>(
      path("/invitation-status"),
      command("POST", { invitation, verification }),
    ),
  email: (email: string) =>
    requestJson<PortalEmailStatus>(path("/email"), command("POST", { email })),
  invitationEmail: (invitation: string) =>
    requestJson<PortalEmailStatus>(
      path("/email"),
      command("POST", { invitation }),
    ),
  signOut: (csrf: string) =>
    requestJson(path("/session"), command("DELETE", undefined, csrf)),
  balance: (after?: string) =>
    requestJson<PortalBalance>(path("/balance", after), read()),
  movements: (after?: string) =>
    requestJson<PortalMovements>(path("/movements", after), read()),
  async exportMovements(signal: AbortSignal) {
    const mime =
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const response = await fetch(path("/movements/export"), {
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: mime },
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    });
    if (response.status === 401)
      window.dispatchEvent(new Event("reinventarse:portal-session-invalid"));
    if (!response.ok || !response.headers.get("content-type")?.startsWith(mime))
      throw new Error("Descarga indisponible.");
    return response.blob();
  },
  operation: (id: string, after?: string) =>
    requestJson<PortalOperation>(
      path("/operations/" + encodeURIComponent(id), after),
      read(),
    ),
  purchaseReceipt: (applicationId: string) =>
    requestJson<PortalPurchaseReceipt>(
      `${base}/operations/${encodeURIComponent(applicationId)}/receipt`,
      read(),
    ),
  statement: ({
    view,
    pageSize,
    page,
  }: Required<Omit<PortalStatementQuery, "after">>) => {
    const params = new URLSearchParams({ view, pageSize, page });
    return requestJson<PortalStatement>(`${base}/statement?${params}`, read());
  },
  credit: (id: string) =>
    requestJson<PortalCredit>(
      path(`/statement/${encodeURIComponent(id)}/credit`),
      read(),
    ),
  applications: (id: string, after?: string) =>
    requestJson<PortalApplications>(
      path(`/statement/${encodeURIComponent(id)}`, after),
      read(),
    ),
  revisions: (id: string, after?: string) =>
    requestJson<PortalRevisions>(
      path("/statement/" + encodeURIComponent(id) + "/revisions", after),
      read(),
    ),
  simulate: (input: SimulationRequest, csrf: string) =>
    requestJson<Simulation>(path("/simulations"), command("POST", input, csrf)),
  status: (supplierId: string) =>
    requestJson<PortalStatus>(manage(supplierId), read()),
  invite: (supplierId: string, input: PortalInvitationInput, csrf: string) =>
    requestJson<PortalStatus>(
      `${manage(supplierId)}/invitations`,
      command("POST", input, csrf),
    ),
  managePending: (
    supplierId: string,
    action: "resend" | "cancel",
    revision: string,
    csrf: string,
  ) =>
    requestJson<PortalStatus>(
      `${manage(supplierId)}/invitations/${action}`,
      command("POST", { revision }, csrf),
    ),
  disable: (supplierId: string, csrf: string) =>
    requestJson<PortalStatus>(
      manage(supplierId),
      command("DELETE", undefined, csrf),
    ),
  localIdentity: (email: string, code?: string) =>
    requestJson<{ idToken: string }>(
      "/__f09/identity",
      command("POST", { email, code }),
    ),
  localGoogleAccounts: () =>
    requestJson<{ accounts: string[] }>("/__f09/google-accounts", read()),
};
