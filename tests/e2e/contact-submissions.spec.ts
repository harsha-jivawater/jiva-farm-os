import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

test("contact inbox redirects anonymous visitors", async ({ page }) => {
  await page.goto("/contact-submissions");
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
});

test("public submissions are throttled and only Admin can view the paginated inbox", async ({ page }) => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "Uses disposable local Supabase only.");
  test.setTimeout(90_000);
  const local = JSON.parse(execFileSync("supabase", ["status", "--output", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  expect(new URL(local.API_URL).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/);
  const admin = createClient(local.API_URL, local.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const visitor = createClient(local.API_URL, local.ANON_KEY, { auth: { persistSession: false } });
  const run = randomUUID();
  const password = `Local-only-${randomUUID()}!`;
  const users: string[] = [];
  const sql = (query: string) => execFileSync("docker", ["exec", "-i", "supabase_db_jiva-farm-os", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], { input: query, stdio: ["pipe", "pipe", "pipe"] });
  const resetLimit = () => sql("delete from contact_submission_security.rate_limit;");
  try {
    resetLimit();
    const results = await Promise.all(Array.from({ length: 12 }, (_, n) => visitor.from("supervisor_submissions").insert({ inquiry_type: "farmer", fields: { TestRun: run, Name: `Visitor ${n}`, Message: "<script>window.contactScriptRan=true</script>" } })));
    expect(results.filter((result) => !result.error)).toHaveLength(10);
    expect(results.filter((result) => result.status === 429 && result.error?.code === "PT429")).toHaveLength(2);
    expect((await visitor.from("supervisor_submissions").select("id")).error).not.toBeNull();
    // Seed enough isolated records to exercise pagination without waiting for windows.
    for (let n = 0; n < 16; n++) {
      resetLimit();
      expect((await visitor.from("supervisor_submissions").insert({ inquiry_type: "researcher", fields: { TestRun: run, Name: `Researcher ${n}`, Message: "<script>window.contactScriptRan=true</script>" } })).error).toBeNull();
    }
    for (const role of ["Admin", "Viewer"]) {
      const email = `contact-${role.toLowerCase()}-${run}@jivawater.com`;
      const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      expect(created.error).toBeNull();
      const id = created.data.user!.id;
      users.push(id);
      expect((await admin.from("users").insert({ id, email, full_name: `Contact test ${role}`, role, is_active: true, must_change_password: false })).error).toBeNull();
      await page.goto("/login?next=%2Fcontact-submissions");
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
      await page.goto("/contact-submissions");
      if (role === "Admin") {
        await expect(page.getByRole("heading", { name: "Contact Submissions", exact: true })).toBeVisible();
        await expect(page.locator("article")).toHaveCount(25);
        await expect(page.locator("article").first()).toContainText("<script>window.contactScriptRan=true</script>");
        expect(await page.evaluate(() => "contactScriptRan" in window)).toBe(false);
        await page.getByRole("link", { name: "Next", exact: true }).click();
        await expect(page.locator("article")).toHaveCount(1);
        await expect(page.getByRole("link", { name: "Next", exact: true })).toHaveCount(0);
        await page.getByRole("link", { name: "Previous", exact: true }).click();
        await expect(page.locator("article")).toHaveCount(25);
      } else {
        await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
        await expect(page.locator("article")).toHaveCount(0);
        await expect(page.getByRole("link", { name: "Contact Submissions", exact: true })).toHaveCount(0);
      }
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      await expect(page).toHaveURL(/\/login(?:\?|$)/);
    }
  } finally {
    // run is a generated UUID, never user input. All writes target the local database.
    sql(`delete from public.supervisor_submissions where fields->>'TestRun' = '${run}';`);
    resetLimit();
    for (const id of users) {
      await admin.from("users").delete().eq("id", id);
      await admin.auth.admin.deleteUser(id);
    }
  }
});
