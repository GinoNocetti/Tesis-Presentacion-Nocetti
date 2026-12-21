// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  forgetPortalEmail,
  readPortalEmail,
  rememberPortalEmail,
} from "./portal-email-draft.js";

afterEach(forgetPortalEmail);

describe("temporary portal email", () => {
  it("only retains the address and its expiry for 15 minutes", () => {
    const email = "proveedora@synthetic.invalid";
    const expiresAt = rememberPortalEmail(email, 1000);
    expect(readPortalEmail(1001)).toEqual({ email, expiresAt });
    expect(readPortalEmail(1000 + 15 * 60_000)).toBeNull();
    expect(readPortalEmail(1001)).toBeNull();
  });
  it("forgets the address once authentication completes", () => {
    rememberPortalEmail("proveedora@synthetic.invalid");
    forgetPortalEmail();
    expect(readPortalEmail()).toBeNull();
  });
});
