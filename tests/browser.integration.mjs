import { chromium } from "../outputs/qa/node_modules/playwright-core/index.mjs";
import { writeFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const origin = "http://127.0.0.1:8787";
await mkdir("outputs/qa", { recursive: true });
const browser = await chromium.launch({
  executablePath:
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
});
const errors = [];
const fixtureUser = `qa_browser_${Date.now()}`;
let householdId = "";
try {
  const anonymous = await browser.newContext({
    viewport: { width: 1440, height: 1040 },
    deviceScaleFactor: 1,
  });
  const landing = await anonymous.newPage();
  landing.on("pageerror", (e) => errors.push(e.message));
  await landing.goto(origin);
  await landing
    .locator(".welcome-hero h1")
    .waitFor()
    .catch(async (e) => {
      await landing.screenshot({
        path: "outputs/qa/error.png",
        fullPage: true,
      });
      console.log("PAGE:", await landing.locator("body").innerText());
      console.log("ERRORS:", errors);
      throw e;
    });
  await landing.screenshot({
    path: "outputs/qa/landing-desktop.png",
    fullPage: true,
  });
  const firstDay = landing.locator(".demo-days button").first();
  assert.equal(await firstDay.getAttribute("aria-pressed"), "true");
  await firstDay.click();
  assert.equal(await firstDay.getAttribute("aria-pressed"), "false");
  await landing.setViewportSize({ width: 390, height: 844 });
  await landing.screenshot({
    path: "outputs/qa/landing-mobile.png",
    fullPage: true,
  });
  assert.ok(
    await landing.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    "Landing page must not overflow horizontally",
  );
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 1100 },
    extraHTTPHeaders: {
      "oai-authenticated-user-id": fixtureUser,
      "oai-authenticated-user-email": `${fixtureUser}@example.test`,
    },
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin);
  await page
    .getByLabel("Your name", { exact: true })
    .fill("Jamie (browser QA)");
  await page.getByLabel("Phone number").fill("+60123456789");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page
    .getByRole("button", { name: "Create household", exact: true })
    .click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Household name").fill("Maple House (browser QA)");
  await dialog.getByLabel("Number of people").fill("1");
  await dialog.getByLabel("Household password").fill("browser-qa-password");
  await dialog
    .getByRole("button", { name: "Create household", exact: true })
    .click();
  await page
    .getByRole("button", { name: "New calculation", exact: true })
    .waitFor();
  const data = await (await ctx.request.get(origin + "/api")).json();
  householdId = data.household.id;
  await page
    .getByRole("button", { name: "New calculation", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Bill month").fill("2026-11");
  await dialog.getByLabel("Total electricity bill (MYR)").fill("310.00");
  await dialog
    .getByRole("button", { name: "Create calculation", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Entire period", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Save my attendance", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Update attendance", exact: true })
    .waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "outputs/qa/calculation-desktop.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Daily breakdown", exact: true })
    .click();
  assert.equal(await page.locator("tbody tr").count(), 31);
  await page
    .getByRole("button", { name: "Overview & split", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Finalize this split", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm and lock split", exact: true })
    .click();
  await page
    .locator(".payment-card")
    .getByText("Payment due", { exact: true })
    .waitFor();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  );
  await page.getByLabel("Payment receipt", { exact: true }).setInputFiles({
    name: "test-receipt.png",
    mimeType: "image/png",
    buffer: png,
  });
  await page
    .getByRole("button", { name: "Submit receipt for review", exact: true })
    .click();
  await page
    .locator(".payment-card")
    .getByText("Awaiting review", { exact: true })
    .waitFor();
  const notify = page.getByRole("link", { name: "Notify leader on WhatsApp" });
  assert.ok(
    (await notify.getAttribute("href")).startsWith(
      "https://wa.me/60123456789?text=",
    ),
  );
  await page
    .getByRole("button", { name: "Review receipt", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm payment", exact: true })
    .click();
  await page.getByText("Payment confirmed", { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: "outputs/qa/calculation-mobile.png",
    fullPage: true,
  });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    "Calculation must not overflow horizontally",
  );
  await page.getByRole("button", { name: "Household", exact: true }).click();
  await page
    .getByRole("heading", { name: "Your housemates", exact: true })
    .waitFor();
  await page.screenshot({
    path: "outputs/qa/household-mobile.png",
    fullPage: true,
  });
  assert.equal(errors.length, 0, errors.join("\n"));
  console.log(
    "PASS: Desktop/mobile layouts, example calendar, registration, household creation, calculation, attendance, daily breakdown, finalization, receipt upload, WhatsApp link, and payment approval. No browser exceptions or horizontal overflow.",
  );
} finally {
  await browser.close();
  const sql = [];
  if (householdId)
    sql.push(
      `DELETE FROM participants WHERE calculation_id IN (SELECT id FROM calculations WHERE household_id='${householdId}');`,
      `DELETE FROM calculations WHERE household_id='${householdId}';`,
      `DELETE FROM members WHERE household_id='${householdId}';`,
      `DELETE FROM households WHERE id='${householdId}';`,
    );
  sql.push(`DELETE FROM profiles WHERE id='${fixtureUser}';`);
  await writeFile("outputs/qa/cleanup-browser.sql", sql.join("\n"));
}
