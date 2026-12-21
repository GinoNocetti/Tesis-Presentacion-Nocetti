import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Type } from "@sinclair/typebox";
import type { FastifySchema } from "fastify";
import { CreateSupplierRequestSchema } from "@reinventarse/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./build-app.js";
import { safeErrorDiagnostic } from "../http/error-diagnostics.js";
import type { DatabaseSchema } from "../database/types.js";
import type { Kysely } from "kysely";
import { fixtureIdentity } from "../modules/f09/fixture.test-support.js";

const config = { logLevel: "silent" } as const;
const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
const temporaryWebRoots: string[] = [];

it("allows the Firebase Google popup loader in the production script policy", async () => {
  const app = await makeApp();
  const response = await app.inject({ method: "GET", url: "/health/live" });
  const policy = String(response.headers["content-security-policy"]);
  expect(policy).toContain(
    "script-src 'self' https://www.gstatic.com https://apis.google.com",
  );
  expect(policy).not.toContain("'unsafe-eval'");
});

async function makeApp(
  checkDatabase = async () => {},
): Promise<Awaited<ReturnType<typeof buildApp>>> {
  const app = await buildApp({ config, checkDatabase, loggerEnabled: false });
  apps.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(
    temporaryWebRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("HTTP composition", () => {
  it("rejects synthetic portal authentication in production", async () => {
    const appOrigin = "https://portal.example.invalid";
    const { identity } = fixtureIdentity(appOrigin);
    await expect(
      buildApp({
        config: { ...config, nodeEnv: "production" },
        checkDatabase: async () => {},
        portal: {
          database: {} as Kysely<DatabaseSchema>,
          identity,
          appOrigin,
          csrfSecret: "synthetic-test-secret",
          authMode: "local-test",
        },
      }),
    ).rejects.toThrow("requiere autenticación con Firebase");
  });

  it("logs only bounded database error metadata", () => {
    const failure = Object.assign(
      new Error("synthetic secret, SQL and parameters must not be logged"),
      {
        code: "23503",
        detail: "synthetic row values must not be logged",
      },
    );
    const diagnostic = safeErrorDiagnostic(failure);

    expect(diagnostic).toEqual({
      errorType: "Error",
      sqlState: "23503",
    });
    expect(JSON.stringify(diagnostic)).not.toContain("synthetic");
    expect(JSON.stringify(diagnostic)).not.toContain("detail");
    expect(
      safeErrorDiagnostic({ code: "secret-detail", message: "private" }),
    ).toEqual({ errorType: "object" });
  });

  it("finds nested database diagnostics without logging wrapped error details", () => {
    const databaseError = Object.assign(new Error("secret SQL text"), {
      code: "23503",
      detail: "private row values",
    });
    const wrapped = Object.assign(
      new Error("private framework message", { cause: databaseError }),
      {
        code: "FST_ERR_RESPONSE_SERIALIZATION",
      },
    );

    const diagnostic = safeErrorDiagnostic(wrapped);
    expect(diagnostic).toEqual({
      errorType: "Error",
      errorCode: "FST_ERR_RESPONSE_SERIALIZATION",
      sqlState: "23503",
    });
    expect(JSON.stringify(diagnostic)).not.toContain("private");
    expect(JSON.stringify(diagnostic)).not.toContain("secret");
  });

  it("returns a fresh server request id on the public liveness endpoint", async () => {
    const app = await makeApp();
    const response = await app.inject({
      method: "GET",
      url: "/health/live",
      headers: { "x-request-id": "spoofed" },
    });
    const body = response.json<{ status: string; requestId: string }>();

    expect(response.statusCode).toBe(200);
    expect(response.headers["x-request-id"]).toBe(body.requestId);
    expect(body.requestId).not.toBe("spoofed");
    expect(body.status).toBe("ok");
  });

  it("serves the web entry point and allowlisted compiled assets", async () => {
    const webRoot = await mkdtemp(
      path.join(os.tmpdir(), "reinventarse-f01-web-"),
    );
    temporaryWebRoots.push(webRoot);
    await mkdir(path.join(webRoot, "assets"));
    await writeFile(
      path.join(webRoot, "index.html"),
      "<!doctype html><title>Reinventarse test</title>",
    );
    await writeFile(
      path.join(webRoot, "assets", "app.css"),
      "body{color:black}",
    );
    const app = await buildApp({
      config,
      checkDatabase: async () => {},
      webDistDir: webRoot,
      loggerEnabled: false,
    });
    apps.push(app);

    const page = await app.inject({ method: "GET", url: "/" });
    const asset = await app.inject({ method: "GET", url: "/assets/app.css" });
    const favicon = await app.inject({ method: "GET", url: "/favicon.ico" });
    const missingRoute = await app.inject({ method: "GET", url: "/missing" });

    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.headers["cross-origin-opener-policy"]).toBe(
      "same-origin-allow-popups",
    );
    expect(page.body).toContain("Reinventarse test");
    expect(asset.statusCode).toBe(200);
    expect(asset.body).toBe("body{color:black}");
    expect(favicon.statusCode).toBe(204);
    expect(missingRoute.statusCode).toBe(404);
    expect(missingRoute.json()).toMatchObject({
      error: { code: "NOT_FOUND" },
    });
  });

  it("returns no dependency detail when readiness cannot reach PostgreSQL", async () => {
    const app = await makeApp(async () => {
      throw new Error("synthetic database password must stay private");
    });
    const response = await app.inject({ method: "GET", url: "/health/ready" });

    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain("synthetic database password");
    expect(response.body).not.toContain("stack");
    expect(response.json()).toMatchObject({ status: "unavailable" });
  });

  it("denies a route without an explicit public marker", async () => {
    const app = await makeApp();
    app.get("/_test/private", async () => ({ private: true }));
    const response = await app.inject({ method: "GET", url: "/_test/private" });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      error: { code: "AUTHENTICATION_REQUIRED" },
    });
    expect(response.body).not.toContain("private");
  });

  it("rejects extra request fields and returns the normalized error contract", async () => {
    const app = await makeApp();
    app.post<{ Body: { label: string } }>(
      "/_test/strict",
      {
        config: { isPublic: true },
        schema: {
          body: Type.Object(
            { label: Type.String({ minLength: 1 }) },
            { additionalProperties: false },
          ),
        },
      },
      async () => ({ accepted: true }),
    );
    const response = await app.inject({
      method: "POST",
      url: "/_test/strict",
      payload: {
        label: "sintético",
        unexpected: "discarded fields must be rejected",
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: {
        code: "INVALID_REQUEST",
        message: "La solicitud no cumple el contrato esperado.",
      },
    });
    expect(response.body).not.toContain("discarded fields");
  });

  it("returns safe field-specific validation messages for supplier contacts", async () => {
    const app = await makeApp();
    app.post(
      "/api/v1/suppliers",
      {
        config: { isPublic: true },
        schema: { body: CreateSupplierRequestSchema },
      },
      async () => ({ accepted: true }),
    );

    const emailResponse = await app.inject({
      method: "POST",
      url: "/api/v1/suppliers",
      payload: {
        name: "F03 UAT — Proveedora",
        email: "correo-inválido",
        phone: "123456",
      },
    });
    const phoneResponse = await app.inject({
      method: "POST",
      url: "/api/v1/suppliers",
      payload: {
        name: "F03 UAT — Proveedora",
        email: "proveedora@example.invalid",
        phone: "teléfono123",
      },
    });

    expect(emailResponse.statusCode).toBe(400);
    expect(emailResponse.json()).toMatchObject({
      error: {
        code: "INVALID_REQUEST",
        message: "El correo de la proveedora debe tener un formato válido.",
      },
    });
    expect(phoneResponse.statusCode).toBe(400);
    expect(phoneResponse.json()).toMatchObject({
      error: {
        code: "INVALID_REQUEST",
        message:
          "El teléfono debe incluir entre 6 y 15 dígitos y usar solo los separadores admitidos.",
      },
    });
    expect(emailResponse.body).not.toContain("instancePath");
    expect(emailResponse.body).not.toContain("pattern");
    expect(phoneResponse.body).not.toContain("instancePath");
    expect(phoneResponse.body).not.toContain("pattern");
  });

  it("does not expose internal error messages or stack traces", async () => {
    const app = await makeApp();
    app.get("/_test/error", { config: { isPublic: true } }, async () => {
      throw new Error("synthetic internal secret");
    });
    const response = await app.inject({ method: "GET", url: "/_test/error" });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({
      error: { code: "INTERNAL_ERROR" },
    });
    expect(response.body).not.toContain("synthetic internal secret");
    expect(response.body).not.toContain("stack");
  });

  it("exposes only the declared public health contracts in OpenAPI", async () => {
    const app = await makeApp();
    app.get(
      "/_test/private",
      { schema: { hide: true } as FastifySchema },
      async () => ({ private: true }),
    );
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/openapi.json",
    });
    const specification = response.json<{ paths: Record<string, unknown> }>();

    expect(response.statusCode).toBe(200);
    expect(Object.keys(specification.paths).sort()).toEqual([
      "/api/v1/openapi.json",
      "/health/live",
      "/health/ready",
    ]);
  });

  it("keeps F03 supplier and inventory routes behind the existing admin session guard", async () => {
    const app = await buildApp({
      config,
      loggerEnabled: false,
      checkDatabase: async () => {},
      f03: {
        database: {} as Kysely<DatabaseSchema>,
        appOrigin: "http://localhost:5173",
        mediaStore: null,
      },
    });
    apps.push(app);
    const supplier = await app.inject({
      method: "GET",
      url: "/api/v1/suppliers",
    });
    const inventory = await app.inject({
      method: "GET",
      url: "/api/v1/inventory",
    });
    const businessDate = await app.inject({
      method: "GET",
      url: "/api/v1/business-date",
    });
    const mutation = await app.inject({
      method: "POST",
      url: "/api/v1/inventory",
      payload: {
        supplierId: "00000000-0000-4000-8000-000000000001",
        tariffLabel: "synthetic test tariff",
      },
    });
    const unsupportedPriceOverride = await app.inject({
      method: "PATCH",
      url: "/api/v1/inventory/00000000-0000-4000-8000-000000000001",
      payload: { priceCents: 850_000, expectedVersion: 1 },
    });
    const deleteClassifications = await app.inject({
      method: "DELETE",
      url: "/api/v1/classifications/category",
      payload: { ids: ["00000000-0000-4000-8000-000000000001"] },
    });
    expect(supplier.statusCode).toBe(401);
    expect(inventory.statusCode).toBe(401);
    expect(businessDate.statusCode).toBe(401);
    expect(mutation.statusCode).toBe(401);
    expect(unsupportedPriceOverride.statusCode).toBe(400);
    expect(deleteClassifications.statusCode).toBe(401);
    expect(mutation.body).not.toContain("suppliers");
  });
});
