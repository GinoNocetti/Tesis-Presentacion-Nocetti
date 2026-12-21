import { describe, expect, it } from "vitest";
import { wrapPortalEmailLink } from "./firebase-identity.js";

const origin = "http://localhost:43229";
const project = "reinventarse-f09-ensayo";
const continuation = `${origin}/portal#invite=synthetic-invite&verification=synthetic-verification`;
const firebaseLink = `https://${project}.firebaseapp.com/__/auth/action?mode=signIn&oobCode=synthetic`;

describe("external portal Firebase email link", () => {
  it("keeps the original link, invitation and latest verification in the fragment only", () => {
    const local = new URL(
      wrapPortalEmailLink(firebaseLink, continuation, origin, project),
    );
    expect(local.origin + local.pathname + local.search).toBe(
      `${origin}/portal`,
    );
    const fragment = new URLSearchParams(local.hash.slice(1));
    expect(fragment.get("firebase")).toBe(firebaseLink);
    expect(fragment.get("invite")).toBe("synthetic-invite");
    expect(fragment.get("verification")).toBe("synthetic-verification");
  });

  it("rejects links generated in Demo and unexpected continuation origins", () => {
    expect(() =>
      wrapPortalEmailLink(
        firebaseLink.replace(project, "reinventarse---demo"),
        continuation,
        origin,
        project,
      ),
    ).toThrow();
    expect(() =>
      wrapPortalEmailLink(
        firebaseLink,
        "https://example.invalid/portal",
        origin,
        project,
      ),
    ).toThrow();
  });
});
