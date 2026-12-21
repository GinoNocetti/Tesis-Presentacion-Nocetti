import { Writable } from "node:stream";
import pino from "pino";
import { describe, expect, it } from "vitest";
import { createLoggerOptions } from "./logger.js";

describe("structured logging redaction", () => {
  it("redacts credentials, cookies, tokens and managed authentication fields", () => {
    let output = "";
    const destination = new Writable({
      write(chunk: Buffer | string, _encoding, callback) {
        output += chunk.toString();
        callback();
      },
    });
    const logger = pino(createLoggerOptions("info"), destination);
    logger.info(
      {
        req: {
          headers: {
            authorization: "synthetic-bearer",
            cookie: "synthetic-cookie",
            apikey: "synthetic-supabase-secret-key",
          },
          body: { password: "synthetic-password", token: "synthetic-token" },
        },
        auth: {
          hashConfig: "synthetic-hash-config",
          idToken: "synthetic-id-token",
          supabaseStorageSecretKey: "synthetic-configured-secret-key",
        },
      },
      "redaction-check",
    );
    logger.flush();

    for (const value of [
      "synthetic-bearer",
      "synthetic-cookie",
      "synthetic-password",
      "synthetic-token",
      "synthetic-hash-config",
      "synthetic-id-token",
      "synthetic-supabase-secret-key",
      "synthetic-configured-secret-key",
    ]) {
      expect(output).not.toContain(value);
    }
    expect(output.match(/\[REDACTED\]/g)).toHaveLength(8);
  });
});
