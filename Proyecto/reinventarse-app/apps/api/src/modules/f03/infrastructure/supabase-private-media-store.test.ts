import { describe, expect, it, vi } from "vitest";
import { SupabasePrivateMediaStore } from "./supabase-private-media-store.js";

const testSecret = "sb_secret_synthetic_unit_test_only";
const storageBase = "https://f03-synthetic.supabase.co/storage/v1";

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mediaStore(fetchImplementation: typeof fetch) {
  return new SupabasePrivateMediaStore(
    {
      projectUrl: "https://f03-synthetic.supabase.co",
      secretKey: testSecret,
      bucket: "reinventarse-f03-private",
    },
    fetchImplementation,
  );
}

describe("SupabasePrivateMediaStore", () => {
  it("uploads privately without overwrite and keeps the secret out of bearer auth", async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    const fetchImplementation: typeof fetch = async (input, init = {}) => {
      requests.push({ url: String(input), init });
      return jsonResponse({ Key: "reinventarse-f03-private/items/photo.jpg" });
    };

    const stored = await mediaStore(fetchImplementation).upload(
      "items/photo.jpg",
      Buffer.from("synthetic image bytes"),
    );

    expect(stored).toEqual({ generation: null });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(
      `${storageBase}/object/reinventarse-f03-private/items/photo.jpg`,
    );
    expect(requests[0]?.init.method).toBe("POST");
    const headers = new Headers(requests[0]?.init.headers);
    expect(headers.get("apikey")).toBe(testSecret);
    expect(headers.has("authorization")).toBe(false);
    expect(headers.get("x-upsert")).toBe("false");
    expect(headers.get("content-type")).toBe("image/jpeg");
    expect(headers.get("cache-control")).toBe("private, no-store, max-age=0");
  });

  it("removes one object by exact key", async () => {
    let request: { url: string; init: RequestInit } | undefined;
    const fetchImplementation: typeof fetch = async (input, init = {}) => {
      request = { url: String(input), init };
      return new Response(null, { status: 204 });
    };

    await mediaStore(fetchImplementation).delete("items/photo.jpg");

    expect(request?.url).toBe(`${storageBase}/object/reinventarse-f03-private`);
    expect(request?.init.method).toBe("DELETE");
    expect(JSON.parse(String(request?.init.body))).toEqual({
      prefixes: ["items/photo.jpg"],
    });
    expect(new Headers(request?.init.headers).get("apikey")).toBe(testSecret);
  });

  it("creates a short-lived signed URL only for the requested private object", async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    const fetchImplementation: typeof fetch = async (input, init = {}) => {
      requests.push({ url: String(input), init });
      return jsonResponse({
        signedURL:
          "/object/sign/reinventarse-f03-private/items/photo.jpg?token=synthetic-signed-token",
      });
    };
    const fixedNow = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(fixedNow);

    try {
      const url = await mediaStore(fetchImplementation).createReadUrl(
        "items/photo.jpg",
        new Date(fixedNow + 300_000),
      );

      expect(requests[0]?.url).toBe(
        `${storageBase}/object/sign/reinventarse-f03-private/items/photo.jpg`,
      );
      expect(JSON.parse(String(requests[0]?.init.body))).toEqual({
        expiresIn: 300,
      });
      expect(new Headers(requests[0]?.init.headers).get("apikey")).toBe(
        testSecret,
      );
      expect(new Headers(requests[0]?.init.headers).has("authorization")).toBe(
        false,
      );
      expect(url).toBe(
        `${storageBase}/object/sign/reinventarse-f03-private/items/photo.jpg?token=synthetic-signed-token`,
      );
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("rejects path traversal before making a storage request", async () => {
    const fetchImplementation: typeof fetch = vi.fn();
    await expect(
      mediaStore(fetchImplementation).delete("items/../other.jpg"),
    ).rejects.toThrow("Invalid private media object key");
    expect(fetchImplementation).not.toHaveBeenCalled();
  });

  it("does not expose provider response bodies or secrets when a request fails", async () => {
    const fetchImplementation: typeof fetch = async () =>
      new Response(JSON.stringify({ message: testSecret }), {
        status: 500,
        headers: { "content-type": "application/json" },
      });

    try {
      await mediaStore(fetchImplementation).delete("items/photo.jpg");
      throw new Error("Expected Storage failure");
    } catch (error) {
      expect((error as Error).message).toBe("Supabase Storage request failed");
      expect((error as Error).message).not.toContain(testSecret);
    }
  });

  it("rejects redirects while sending the server-only key", async () => {
    let request: { url: string; init: RequestInit } | undefined;
    const fetchImplementation: typeof fetch = async (input, init = {}) => {
      request = { url: String(input), init };
      throw new TypeError(`redirect blocked for ${testSecret}`);
    };

    await expect(
      mediaStore(fetchImplementation).delete("items/photo.jpg"),
    ).rejects.toThrow("Supabase Storage request failed");

    expect(request?.init.redirect).toBe("error");
  });

  it("rejects a provider response that tries to sign another object", async () => {
    const fetchImplementation: typeof fetch = async () =>
      jsonResponse({
        signedURL:
          "/object/sign/reinventarse-f03-private/items/other.jpg?token=synthetic",
      });

    await expect(
      mediaStore(fetchImplementation).createReadUrl(
        "items/photo.jpg",
        new Date(Date.now() + 60_000),
      ),
    ).rejects.toThrow("Supabase Storage signed URL response is invalid");
  });

  it("cancels an oversized signed URL response before reading the rest", async () => {
    let pullCount = 0;
    let canceled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pullCount += 1;
          if (pullCount === 1) {
            controller.enqueue(new Uint8Array(8_193));
          } else {
            controller.enqueue(new Uint8Array([1]));
            controller.close();
          }
        },
        cancel() {
          canceled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const fetchImplementation: typeof fetch = async () => new Response(body);

    await expect(
      mediaStore(fetchImplementation).createReadUrl(
        "items/photo.jpg",
        new Date(Date.now() + 60_000),
      ),
    ).rejects.toThrow("Supabase Storage signed URL response is invalid");

    expect(pullCount).toBe(1);
    expect(canceled).toBe(true);
  });

  it("discards an oversized declared signed URL response before reading it", async () => {
    let pulled = false;
    let canceled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled = true;
          controller.close();
        },
        cancel() {
          canceled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const fetchImplementation: typeof fetch = async () =>
      new Response(body, {
        headers: { "content-length": "8193" },
      });

    await expect(
      mediaStore(fetchImplementation).createReadUrl(
        "items/photo.jpg",
        new Date(Date.now() + 60_000),
      ),
    ).rejects.toThrow("Supabase Storage signed URL response is invalid");

    expect(pulled).toBe(false);
    expect(canceled).toBe(true);
  });
});
