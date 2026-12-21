import type { PrivateMediaStore, StoredObject } from "./media-store.js";

const STORAGE_REQUEST_TIMEOUT_MS = 10_000;
const MAX_SIGNED_URL_RESPONSE_BYTES = 8_192;

export interface SupabasePrivateMediaStoreOptions {
  readonly projectUrl: string;
  readonly secretKey: string;
  readonly bucket: string;
}

function encodeObjectKey(objectKey: string): string {
  const segments = objectKey.split("/");
  if (
    segments.length === 0 ||
    segments.some(
      (segment) => segment.length === 0 || segment === "." || segment === "..",
    )
  ) {
    throw new Error("Invalid private media object key");
  }
  return segments.map(encodeURIComponent).join("/");
}

/** Server-only adapter for the approved private Supabase Storage bucket. */
export class SupabasePrivateMediaStore implements PrivateMediaStore {
  readonly #projectOrigin: string;
  readonly #storageUrl: string;
  readonly #bucket: string;
  readonly #secretKey: string;
  readonly #fetch: typeof fetch;

  constructor(
    options: SupabasePrivateMediaStoreOptions,
    fetchImplementation: typeof fetch = globalThis.fetch,
  ) {
    const projectUrl = new URL(options.projectUrl);
    this.#projectOrigin = projectUrl.origin;
    this.#storageUrl = `${projectUrl.origin}/storage/v1`;
    this.#bucket = options.bucket;
    this.#secretKey = options.secretKey;
    this.#fetch = fetchImplementation;
  }

  async upload(objectKey: string, bytes: Buffer): Promise<StoredObject> {
    const encodedKey = encodeObjectKey(objectKey);
    const bucket = encodeURIComponent(this.#bucket);
    const response = await this.#request(`/object/${bucket}/${encodedKey}`, {
      method: "POST",
      headers: {
        ...this.#headers(),
        "cache-control": "private, no-store, max-age=0",
        "content-type": "image/jpeg",
        "x-upsert": "false",
      },
      body: Uint8Array.from(bytes),
    });
    await discardResponse(response);
    return { generation: null };
  }

  async delete(objectKey: string): Promise<void> {
    encodeObjectKey(objectKey);
    const response = await this.#request(
      `/object/${encodeURIComponent(this.#bucket)}`,
      {
        method: "DELETE",
        headers: {
          ...this.#headers(),
          "content-type": "application/json",
        },
        body: JSON.stringify({ prefixes: [objectKey] }),
      },
    );
    await discardResponse(response);
  }

  async createReadUrl(objectKey: string, expiresAt: Date): Promise<string> {
    const secondsUntilExpiry = Math.floor(
      (expiresAt.getTime() - Date.now()) / 1_000,
    );
    if (!Number.isFinite(secondsUntilExpiry) || secondsUntilExpiry < 1) {
      throw new Error("Supabase Storage signed URL expiry is invalid");
    }

    const encodedKey = encodeObjectKey(objectKey);
    const encodedBucket = encodeURIComponent(this.#bucket);
    const expectedPath = `/object/sign/${encodedBucket}/${encodedKey}`;
    const response = await this.#request(expectedPath, {
      method: "POST",
      headers: {
        ...this.#headers(),
        "content-type": "application/json",
      },
      body: JSON.stringify({ expiresIn: secondsUntilExpiry }),
    });

    let responseBody: unknown;
    try {
      const contentLength = response.headers.get("content-length");
      if (
        contentLength !== null &&
        /^\d+$/.test(contentLength) &&
        Number(contentLength) > MAX_SIGNED_URL_RESPONSE_BYTES
      ) {
        await discardResponse(response);
        throw new Error("response_too_large");
      }
      const body = await readResponseBytes(
        response,
        MAX_SIGNED_URL_RESPONSE_BYTES,
      );
      responseBody = JSON.parse(new TextDecoder().decode(body));
    } catch {
      throw new Error("Supabase Storage signed URL response is invalid");
    }
    if (
      typeof responseBody !== "object" ||
      responseBody === null ||
      !("signedURL" in responseBody) ||
      typeof responseBody.signedURL !== "string" ||
      !responseBody.signedURL.startsWith(`${expectedPath}?`)
    ) {
      throw new Error("Supabase Storage signed URL response is invalid");
    }

    const signedUrl = new URL(`${this.#storageUrl}${responseBody.signedURL}`);
    if (
      signedUrl.origin !== this.#projectOrigin ||
      !signedUrl.pathname.startsWith("/storage/v1/object/sign/") ||
      !signedUrl.searchParams.has("token")
    ) {
      throw new Error("Supabase Storage signed URL response is invalid");
    }
    return signedUrl.toString();
  }

  #headers(): Record<string, string> {
    // New Supabase secret keys are API keys, not JWTs: send only as `apikey`.
    return { apikey: this.#secretKey };
  }

  async #request(path: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await this.#fetch(`${this.#storageUrl}${path}`, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(STORAGE_REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new Error("Supabase Storage request failed");
    }
    if (!response.ok) {
      await discardResponse(response);
      throw new Error("Supabase Storage request failed");
    }
    return response;
  }
}

async function discardResponse(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The response body is intentionally discarded and never logged.
  }
}

async function readResponseBytes(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // The oversized body is discarded and never logged.
        }
        throw new Error("response_too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}
