import { expect, test } from "@playwright/test";

test("show/hide preserves the exact password and never submits the login form", async ({ page }) => {
  await page.goto("/login");
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("  Example-Test-Only!  ");
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password", exact: true }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("  Example-Test-Only!  ");
  await expect(page.getByRole("button", { name: "Hide password", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Hide password", exact: true }).press("Enter");
  await expect(password).toHaveAttribute("type", "password");
  await expect(password).toHaveValue("  Example-Test-Only!  ");
  await expect(page).toHaveURL(/\/login$/);
  await expect(password).toHaveAttribute("autocomplete", "current-password");
});

test("login errors and reset steps give actionable guidance on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/login?error=Invalid%20login%20credentials");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("browser filled an old password");
  await page.getByText("Forgot password?", { exact: true }).click();
  await expect(page.getByText("Opening the email link alone does not change your password.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send reset link", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("rate-limit errors explain waiting instead of repeated requests", async ({ page }) => {
  await page.goto("/login?error=over_email_send_rate_limit");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Wait at least 60 seconds");
});

test("reset shows independent passwords, validates matching values, and confirms a completed reset", async ({ page }) => {
  test.skip(process.env.E2E_MOCK_AUTH !== "true", "Requires a build pointing only to auth-test.invalid.");
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "test@jivawater.com", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  let passwordUpdates = 0;
  await page.route("https://auth-test.invalid/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/logout")) return route.fulfill({ status: 204 });
    if (url.pathname.includes("/rpc/")) return route.fulfill({ json: null });
    if (route.request().method() === "PUT") passwordUpdates++;
    return route.fulfill({ json: user });
  });
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 })}.test-signature`;
  await page.goto(`/auth/update-password#access_token=${token}&refresh_token=test-refresh&type=recovery`);
  await expect(page.getByText("Your password has not changed yet.", { exact: false })).toBeVisible();
  const password = page.getByLabel("New password", { exact: true });
  const confirm = page.getByLabel("Confirm password", { exact: true });
  await password.fill("Example-Test-Only!");
  await confirm.fill("Different-Test-Only!");
  await page.getByRole("button", { name: "Show new password", exact: true }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(confirm).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show confirm password", exact: true }).click();
  await expect(confirm).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Reset Password", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Passwords do not match");
  expect(passwordUpdates).toBe(0);
  await expect(password).toHaveValue("Example-Test-Only!");
  await expect(confirm).toHaveValue("Different-Test-Only!");
  await confirm.fill("Example-Test-Only!");
  await page.getByRole("button", { name: "Reset Password", exact: true }).click();
  await expect(page).toHaveURL(/\/login\?message=/);
  await expect(page.getByRole("main").getByRole("status")).toContainText("update any old password saved");
  expect(passwordUpdates).toBe(1);
});
