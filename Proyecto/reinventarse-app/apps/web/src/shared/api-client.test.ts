import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, requestJson } from "./api-client.js";

afterEach(() => vi.unstubAllGlobals());

describe("typed HTTP client", () => {
  it("returns a successful JSON response", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(new Response('{"status":"ok"}', { status: 200 })),
    );

    await expect(
      requestJson<{ status: string }>("/health/live"),
    ).resolves.toEqual({ status: "ok" });
  });

  it("maps normalized errors without leaking response fields", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: {
              code: "INTERNAL_ERROR",
              message: "Ocurrió un error interno.",
            },
            requestId: "a7f21a9e-410d-4ec0-a199-7c6463f4543e",
            stack: "synthetic stack",
          }),
          { status: 500 },
        ),
      ),
    );

    try {
      await requestJson("/health/ready");
      throw new Error("Expected the normalized server error");
    } catch (error) {
      expect(error).toMatchObject({
        status: 500,
        code: "INTERNAL_ERROR",
        message: "Ocurrió un error interno.",
      });
      expect((error as Error).message).not.toContain("synthetic stack");
    }
  });

  it("rejects absolute and protocol-relative URLs", async () => {
    await expect(requestJson("https://example.invalid")).rejects.toBeInstanceOf(
      ApiClientError,
    );
    await expect(requestJson("//example.invalid")).rejects.toMatchObject({
      code: "INVALID_PATH",
    });
  });

  it("normalizes connection failures without preserving the rejected URL", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("synthetic network diagnostic")),
    );
    try {
      await requestJson("/health/live");
      throw new Error("Expected a normalized network error");
    } catch (error) {
      expect(error).toMatchObject({ code: "NETWORK_ERROR" });
      expect((error as Error).message).not.toContain(
        "synthetic network diagnostic",
      );
    }
  });
});
