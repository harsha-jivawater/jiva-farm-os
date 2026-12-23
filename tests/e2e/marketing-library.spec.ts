import { expect, test, type Page } from "@playwright/test";

const runAuthenticatedMarketingLibrary =
  process.env.E2E_MARKETING_LIBRARY === "true";
const password = process.env.E2E_MARKETING_LIBRARY_PASSWORD ?? "LocalTest123!";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
}

test("Marketing Library upload, publish, sharing, and revoke workflow", async ({
  browser,
  page
}) => {
  test.skip(
    !runAuthenticatedMarketingLibrary,
    "Set E2E_MARKETING_LIBRARY=true with seeded role accounts to run this flow."
  );
  const assetTitle = `QA Tomato Product Leaflet ${Date.now()}`;

  await login(
    page,
    process.env.E2E_MARKETING_HEAD_EMAIL ?? "marketing-head@jivawater.com"
  );
  await page.goto("/marketing-library/new");

  await page.getByLabel("Audience").selectOption("Farmers");
  await page.getByLabel("Sector").selectOption("Agriculture");
  await expect(page.getByText("Key crops")).toBeVisible();
  await page.getByRole("checkbox", { name: "Tomato" }).check();
  await page.getByLabel("Language").selectOption("English");
  await page.getByLabel("Title").fill(assetTitle);
  await page.getByLabel("Asset type").selectOption("Leaflet");
  await page.getByLabel("Delivery format").selectOption("Digital");
  await page.getByLabel("Description").fill("Approved product leaflet for tomato growers.");
  await page.locator('input[type="file"]').setInputFiles({
    buffer: Buffer.from("%PDF-1.4\n% Jiva QA marketing asset\n"),
    mimeType: "application/pdf",
    name: "qa-tomato-leaflet.pdf"
  });
  await page.getByRole("button", { name: "Publish material" }).click();
  await expect(page).toHaveURL(/\/marketing-library\/[0-9a-f-]+$/i, {
    timeout: 30_000
  });
  await expect(
    page.locator("span").filter({ hasText: /^Published$/ }).first()
  ).toBeVisible();
  const fileUrl = await page.getByRole("link", { name: "Open file", exact: true }).getAttribute("href");
  expect(fileUrl).toBeTruthy();
  const pdf = await page.evaluate(async (url) => {
    const response = await fetch(url);
    return { ok: response.ok, content: await response.text() };
  }, fileUrl!);
  expect(pdf.ok).toBe(true);
  expect(pdf.content).toContain("%PDF-1.4");
  const assetUrl = page.url();

  await signOut(page);
  await login(page, process.env.E2E_VIEWER_EMAIL ?? "viewer@jivawater.com");
  await page.goto("/marketing-library");
  await expect(page.getByRole("link", { name: assetTitle })).toBeVisible();
  await expect(page.getByRole("link", { name: "Upload material" })).toHaveCount(0);

  await signOut(page);
  await login(
    page,
    process.env.E2E_MARKETING_HEAD_EMAIL ?? "marketing-head@jivawater.com"
  );
  await page.goto(assetUrl);
  await page.getByRole("button", { name: "Create customer link" }).click();
  await expect(page.getByText("Customer link created", { exact: true })).toBeVisible({ timeout: 30_000 });
  const customerUrl = await page.getByText(/^https?:\/\/[^/]+\/share\/marketing\//).textContent();
  expect(customerUrl).toMatch(/\/share\/marketing\/[A-Za-z0-9_-]{43}$/);

  const publicContext = await browser.newContext();
  const publicPage = await publicContext.newPage();
  await publicPage.goto(customerUrl!);
  await expect(
    publicPage.getByRole("heading", { name: assetTitle })
  ).toBeVisible();
  await expect(publicPage.getByRole("link", { name: "Open material" })).toBeVisible();

  await page.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByText("Revoked", { exact: true })).toBeVisible();
  await publicPage.reload();
  await expect(publicPage.getByText("This page could not be found.")).toBeVisible();
  await publicContext.close();
});

test("Designer submits a physical Research Document with a PDF", async ({ page }) => {
  const email = process.env.E2E_DESIGNER_EMAIL;
  test.skip(!email, "Requires a seeded Designer in local Supabase.");
  await login(page, email!);
  await page.goto("/marketing-library/new");
  await page.getByLabel("Audience").selectOption("Farmers");
  await page.getByLabel("Sector").selectOption("Agriculture");
  await page.getByRole("checkbox", { name: "Tomato" }).check();
  await page.getByLabel("Language").selectOption("English");
  await page.getByLabel("Title").fill(`Designer PDF test ${Date.now()}`);
  await page.getByLabel("Asset type").selectOption("Research Document");
  await page.getByLabel("Delivery format").selectOption("Physical");
  await page.locator('input[type="file"]').setInputFiles({
    buffer: Buffer.from("%PDF-1.4\n% Designer upload test\n"),
    mimeType: "application/pdf",
    name: "designer-research.pdf"
  });
  await expect(page.getByRole("status").filter({ hasText: "Selected: designer-research.pdf" })).toBeVisible();
  await page.getByRole("button", { name: "Submit for review" }).click();
  await expect(page).toHaveURL(/\/marketing-library\/[0-9a-f-]+$/i, { timeout: 25_000 });
  await expect(page.getByText("Pending Review", { exact: true }).first()).toBeVisible();
  const url = await page.getByRole("link", { name: "Open file", exact: true }).getAttribute("href");
  const download = await page.request.get(url!);
  expect(download.ok()).toBe(true);
  expect(await download.text()).toContain("Designer upload test");
});
