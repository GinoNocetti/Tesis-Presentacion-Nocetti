import type { ErrorResponse } from "@reinventarse/contracts";

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

function isErrorResponse(value: unknown): value is ErrorResponse {
  if (
    typeof value !== "object" ||
    value === null ||
    !("error" in value) ||
    !("requestId" in value)
  )
    return false;
  const error = value.error;
  return (
    typeof value.requestId === "string" &&
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    "message" in error &&
    typeof error.code === "string" &&
    typeof error.message === "string"
  );
}

export async function requestJson<Result>(
  path: string,
  init?: RequestInit,
): Promise<Result> {
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new ApiClientError(
      0,
      "INVALID_PATH",
      "La ruta de la solicitud debe ser local.",
    );
  }

  let response: Response;
  try {
    response = await fetch(path, {
      credentials: "same-origin",
      ...init,
      headers: { accept: "application/json", ...init?.headers },
    });
  } catch {
    throw new ApiClientError(
      0,
      "NETWORK_ERROR",
      "No fue posible comunicarse con el servicio.",
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }

  if (!response.ok) {
    if (response.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(
        new Event(
          path.startsWith("/api/v1/portal/")
            ? "reinventarse:portal-session-invalid"
            : "reinventarse:session-invalid",
        ),
      );
    }
    if (isErrorResponse(body)) {
      throw new ApiClientError(
        response.status,
        body.error.code,
        body.error.message,
      );
    }
    throw new ApiClientError(
      response.status,
      "INVALID_SERVER_RESPONSE",
      "El servicio devolvió una respuesta inválida.",
    );
  }

  return body as Result;
}

export async function uploadImage<Result>(
  path: string,
  file: File,
  csrfToken: string,
  method: "POST" | "PUT" = "POST",
): Promise<Result> {
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new ApiClientError(
      0,
      "INVALID_PATH",
      "La ruta de la solicitud debe ser local.",
    );
  }
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: {
        accept: "application/json",
        "content-type": file.type || "application/octet-stream",
        "x-csrf-token": csrfToken,
      },
      body: file,
    });
  } catch {
    throw new ApiClientError(
      0,
      "NETWORK_ERROR",
      "No fue posible comunicarse con el servicio.",
    );
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    if (response.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(new Event("reinventarse:session-invalid"));
    }
    if (isErrorResponse(body)) {
      throw new ApiClientError(
        response.status,
        body.error.code,
        body.error.message,
      );
    }
    throw new ApiClientError(
      response.status,
      "INVALID_SERVER_RESPONSE",
      "El servicio devolvió una respuesta inválida.",
    );
  }
  return body as Result;
}
