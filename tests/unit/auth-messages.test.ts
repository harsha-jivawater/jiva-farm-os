import { describe, expect, it } from "vitest";
import { authErrorMessage, passwordUpdatedMessage, resetRequestedMessage } from "@/lib/auth/messages";

describe("authentication guidance", () => {
  it("does not claim which credential is wrong or whether the account exists", () => {
    expect(authErrorMessage("Invalid login credentials")).toContain("email and password");
    expect(authErrorMessage("Invalid login credentials")).toContain("old password");
    expect(authErrorMessage("invalid_credentials")).toBe(authErrorMessage("Invalid login credentials"));
  });
  it("explains cooldown without encouraging repeated reset requests", () => {
    expect(authErrorMessage("For security purposes, you can only request this after 56 seconds.")).toContain("Wait at least 60 seconds");
    expect(authErrorMessage("over_email_send_rate_limit")).toContain("newest email");
  });
  it("explains expired or used recovery links", () => {
    expect(authErrorMessage("Token has expired or is invalid")).toContain("Request a new link");
  });
  it("preserves unrelated errors", () => {
    expect(authErrorMessage("Account is inactive")).toBe("Account is inactive");
    expect(authErrorMessage()).toBeNull();
  });
  it("distinguishes requesting a link from changing a password", () => {
    expect(resetRequestedMessage).toContain("If this email has an account");
    expect(resetRequestedMessage).toContain("alone does not change your password");
    expect(passwordUpdatedMessage).toContain("new password");
    expect(passwordUpdatedMessage).toContain("password manager");
  });
});
