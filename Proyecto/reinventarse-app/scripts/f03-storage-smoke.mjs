import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../apps/api/dist/config.js";
import { createF03MediaStore } from "../apps/api/dist/modules/f03/infrastructure/create-media-store.js";

const requestTimeoutMs = 10_000;
const signedUrlTtlMs = 5 * 60 * 1_000;
const missingStatuses = new Set([400, 401, 403, 404]);

async function discardResponse(response) {
  try {
    await response.body?.cancel();
  } catch {
    // The response body is intentionally discarded and never logged.
  }
}

function requestOptions() {
  return {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(requestTimeoutMs),
  };
}

async function assertSignedRead(url, expectedBytes) {
  let response;
  try {
    response = await fetch(url, requestOptions());
  } catch {
    throw new Error("signed_read_request_failed");
  }

  if (!response.ok) {
    await discardResponse(response);
    throw new Error("signed_read_rejected");
  }

  const contentType = response.headers
    .get("content-type")
    ?.split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  const receivedBytes = Buffer.from(await response.arrayBuffer());
  if (contentType !== "image/jpeg" || !receivedBytes.equals(expectedBytes)) {
    throw new Error("signed_read_content_mismatch");
  }
}

async function assertAnonymousDenied(publicUrl) {
  let response;
  try {
    response = await fetch(publicUrl, requestOptions());
  } catch {
    throw new Error("anonymous_probe_failed");
  }

  const denied = missingStatuses.has(response.status);
  await discardResponse(response);
  if (!denied) throw new Error("anonymous_access_not_denied");
}

async function assertDeleted(config, objectKey) {
  const objectPath = objectKey.split("/").map(encodeURIComponent).join("/");
  const bucket = encodeURIComponent(config.supabaseStorageBucket);
  const objectUrl = new URL(
    `/storage/v1/object/${bucket}/${objectPath}`,
    config.supabaseUrl,
  );
  let response;
  try {
    response = await fetch(objectUrl, {
      ...requestOptions(),
      method: "HEAD",
      headers: { apikey: config.supabaseStorageSecretKey },
    });
  } catch {
    throw new Error("delete_probe_failed");
  }

  const missing = [400, 404].includes(response.status);
  await discardResponse(response);
  if (!missing) throw new Error("deleted_object_still_accessible");
}

async function runSmoke() {
  let config;
  let stage = "configuration";
  let objectUploaded = false;
  let cleanupState = "not-needed";
  let objectKey = "";
  let result;

  try {
    config = loadConfig();
    if (config.f03MediaStorageMode !== "supabase") {
      throw new Error("supabase_storage_mode_required");
    }

    const mediaStore = createF03MediaStore(config);
    if (!mediaStore) throw new Error("media_store_unavailable");

    stage = "synthetic_fixture";
    const fixturePath = fileURLToPath(
      new URL("../../f03/fixtures/f03-photo-01.jpg", import.meta.url),
    );
    const fixtureBytes = await readFile(fixturePath);
    if (
      fixtureBytes.length === 0 ||
      fixtureBytes[0] !== 0xff ||
      fixtureBytes[1] !== 0xd8 ||
      fixtureBytes[2] !== 0xff
    ) {
      throw new Error("synthetic_jpeg_invalid");
    }

    objectKey = `f03-storage-smoke/${randomUUID()}.jpg`;
    stage = "upload";
    await mediaStore.upload(objectKey, fixtureBytes);
    objectUploaded = true;

    const path = objectKey.split("/").map(encodeURIComponent).join("/");
    const publicUrl = new URL(
      `/storage/v1/object/public/${encodeURIComponent(config.supabaseStorageBucket)}/${path}`,
      config.supabaseUrl,
    );

    stage = "anonymous_access";
    await assertAnonymousDenied(publicUrl);

    stage = "signed_read";
    let signedUrl = await mediaStore.createReadUrl(
      objectKey,
      new Date(Date.now() + signedUrlTtlMs),
    );
    await assertSignedRead(signedUrl, fixtureBytes);

    stage = "fresh_adapter_read";
    const freshMediaStore = createF03MediaStore(config);
    if (!freshMediaStore) throw new Error("fresh_media_store_unavailable");
    signedUrl = await freshMediaStore.createReadUrl(
      objectKey,
      new Date(Date.now() + signedUrlTtlMs),
    );
    await assertSignedRead(signedUrl, fixtureBytes);

    stage = "delete";
    await mediaStore.delete(objectKey);

    stage = "delete_verification";
    await assertDeleted(config, objectKey);
    objectUploaded = false;
    cleanupState = "confirmed";
    result = {
      passed: true,
      upload: "passed",
      anonymousDenied: "passed",
      signedRead: "passed",
      freshAdapterRead: "passed",
      delete: "passed",
      cleanup: cleanupState,
    };
  } catch {
    result = { passed: false, failedStep: stage };
  } finally {
    if (objectUploaded && config) {
      try {
        const cleanupStore = createF03MediaStore(config);
        if (!cleanupStore) {
          cleanupState = "failed";
        } else {
          await cleanupStore.delete(objectKey);
          cleanupState = "retry_succeeded";
        }
      } catch {
        cleanupState = "failed";
      }
    }
  }

  if (result) {
    result.cleanup = cleanupState;
    if (cleanupState === "failed") result.cleanupObjectKey = objectKey;
  }
  return result ?? { passed: false, failedStep: stage, cleanup: cleanupState };
}

const result = await runSmoke();
process.stdout.write(`${JSON.stringify(result)}\n`);
if (!result.passed || result.cleanup === "failed") process.exitCode = 1;
