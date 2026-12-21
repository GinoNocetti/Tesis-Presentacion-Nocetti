import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { F09_TEST_PROJECT_ID } from "@reinventarse/contracts";
import type { Credential } from "firebase-admin/app";

const run = promisify(execFile);
const lifetimeSeconds = 900;

export function f09LocalFirebaseCredential(projectId: string): Credential {
  if (!F09_TEST_PROJECT_ID.test(projectId)) {
    throw new Error("F09_FIREBASE_PROJECT_INVALID");
  }
  const account = `f09-firebase-runtime@${projectId}.iam.gserviceaccount.com`;
  const args = [
    "auth",
    "print-access-token",
    `--impersonate-service-account=${account}`,
    `--lifetime=${lifetimeSeconds}`,
    `--project=${projectId}`,
    "--quiet",
  ];
  return {
    async getAccessToken() {
      // The trial uses the existing local gcloud session to mint a short-lived token.
      // Project IDs are constrained above before entering the Windows command line.
      const options = { windowsHide: true, timeout: 12_000, maxBuffer: 8_192 };
      const token = await (process.platform === "win32"
        ? run("cmd.exe", ["/d", "/c", "gcloud.cmd", ...args], options)
        : run("gcloud", args, options)
      ).then(({ stdout }) => stdout.trim(), () => "");
      if (!/^[\w.-]+$/.test(token)) {
        throw new Error("F09_TEMPORARY_CREDENTIAL_UNAVAILABLE");
      }
      return { access_token: token, expires_in: lifetimeSeconds - 30 };
    },
  };
}
