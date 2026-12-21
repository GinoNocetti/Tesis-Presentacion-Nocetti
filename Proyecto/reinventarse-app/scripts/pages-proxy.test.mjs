import { test } from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/api/[[path]].js";

test("Pages forwards the original origin, cookies, CSRF, query and method", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(url.href, "https://synthetic.onrender.com/api/v1/example?q=1");
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers.get("origin"), "https://synthetic.pages.dev");
    assert.equal(init.headers.get("cookie"), "session=synthetic");
    assert.equal(init.headers.get("x-csrf-token"), "synthetic");
    assert.equal(init.headers.has("x-forwarded-for"), false);
    return new Response("ok", {
      headers: {
        "set-cookie": "session=synthetic; Secure; HttpOnly; SameSite=Lax",
      },
    });
  };
  try {
    const response = await onRequest({
      env: { API_ORIGIN: "https://synthetic.onrender.com" },
      request: new Request("https://synthetic.pages.dev/api/v1/example?q=1", {
        method: "POST",
        body: "synthetic",
        headers: {
          origin: "https://synthetic.pages.dev",
          cookie: "session=synthetic",
          "x-csrf-token": "synthetic",
          "x-forwarded-for": "spoofed",
        },
      }),
    });
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(response.headers.get("set-cookie"), /HttpOnly/);
    assert.equal(await response.text(), "ok");
  } finally {
    globalThis.fetch = original;
  }
});

test("Pages refuses a target outside Render and handles network failure", async () => {
  const request = new Request("https://synthetic.pages.dev/api/v1/example");
  assert.equal((await onRequest({ request, env: {} })).status, 503);
  assert.equal(
    (
      await onRequest({
        request,
        env: { API_ORIGIN: "https://example.invalid" },
      })
    ).status,
    503,
  );
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("network failure");
  };
  try {
    assert.equal(
      (
        await onRequest({
          request,
          env: { API_ORIGIN: "https://synthetic.onrender.com" },
        })
      ).status,
      503,
    );
  } finally {
    globalThis.fetch = original;
  }
});
