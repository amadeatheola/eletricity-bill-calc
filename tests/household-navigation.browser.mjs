// UI regression checks against the running local dev server. API fixtures are
// intercepted inside an isolated browser; no household or account is persisted.
import { chromium } from "../outputs/qa/node_modules/playwright-core/index.mjs";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const origin = "http://127.0.0.1:5173";
const user = { userId: "qa-navigation-user", displayName: "Jamie" };
const profile = { id: user.userId, name: "Jamie", phone: "+60123456789" };
const empty = {
  user: null,
  profile: null,
  households: [],
  household: null,
  members: [],
  calculations: [],
};
const existingHouse = {
  id: "qa-existing-home",
  name: "Existing home",
  leader_id: "another-leader",
  expected_members: 2,
  cycle_day: 22,
  currency: "MYR",
  payment_instructions: "",
  created_at: "2026-11-01",
};
const errors = [];
await mkdir("outputs/qa", { recursive: true });
const browser = await chromium.launch({
  executablePath:
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
});
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  let state = structuredClone(empty);
  const created = [];
  const joined = [];
  await page.route("**/api**", async (route) => {
    if (new URL(route.request().url()).pathname !== "/api")
      return route.continue();
    if (route.request().method() === "GET")
      return route.fulfill({ json: state });
    const body = route.request().postDataJSON();
    if (body.action === "profile") {
      state.profile = { id: user.userId, name: body.name, phone: body.phone };
      return route.fulfill({ json: { ok: true } });
    }
    if (body.action === "join") {
      if (body.password !== "qa-join-password") {
        return route.fulfill({
          status: 400,
          json: { error: "The household ID or password is incorrect." },
        });
      }
      joined.push(body);
      const home = {
        ...existingHouse,
        id: body.householdId,
        name: "Joined household",
      };
      state.household = home;
      state.households.push(home);
      state.members = [
        {
          id: "qa-member",
          household_id: home.id,
          user_id: user.userId,
          name: profile.name,
          phone: profile.phone,
        },
      ];
      return route.fulfill({ json: { ok: true, householdId: home.id } });
    }
    assert.equal(body.action, "createHousehold");
    assert.ok(
      state.user && state.profile,
      "The creation form requires an account and profile",
    );
    const home = {
      ...existingHouse,
      id: `qa-created-${created.length}`,
      name: body.name,
      leader_id: user.userId,
      expected_members: body.expectedMembers,
    };
    created.push(body);
    state.household = home;
    state.households.push(home);
    state.members = [
      {
        id: "qa-member",
        household_id: home.id,
        user_id: user.userId,
        name: profile.name,
        phone: profile.phone,
      },
    ];
    return route.fulfill({ json: { ok: true, householdId: home.id } });
  });
  await page.goto(origin);
  await page.locator(".welcome-hero h1").waitFor();
  await page.getByRole("button", { name: "Household", exact: true }).click();
  await page
    .getByRole("heading", { name: "Your household starts here.", exact: true })
    .waitFor();
  assert.equal(new URL(page.url()).searchParams.get("view"), "household");
  await page.reload();
  const createLink = page.getByRole("link", {
    name: "Create household",
    exact: true,
  });
  await createLink.waitFor();
  const signIn = new URL(await createLink.getAttribute("href"), origin);
  assert.equal(signIn.pathname, "/signin-with-chatgpt");
  const returnTo = signIn.searchParams.get("return_to");
  const returnURL = new URL(returnTo, origin);
  assert.equal(returnURL.searchParams.get("view"), "household");
  assert.equal(returnURL.searchParams.get("action"), "create");
  assert.equal(await createLink.getAttribute("target"), "_top");
  await page.screenshot({
    path: "outputs/qa/household-guest-desktop.png",
    fullPage: true,
  });
  // Simulate completing sign-in without a profile. The action must survive
  // the profile form and open household creation automatically afterward.
  state.user = user;
  await page.goto(origin + "/?view=household");
  await page
    .getByRole("button", { name: "Create household", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: "Join household", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("heading", { name: "Complete your profile", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  assert.equal(new URL(page.url()).searchParams.has("action"), false);
  await page
    .getByRole("button", { name: "Create household", exact: true })
    .waitFor();
  await page.goto(returnURL.href);
  await page.getByLabel("Your name", { exact: true }).fill("Jamie");
  await page.getByLabel("Phone number").fill(profile.phone);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog
    .getByRole("heading", { name: "Create your household", exact: true })
    .waitFor();
  assert.equal(new URL(page.url()).searchParams.has("action"), false);
  await dialog.getByLabel("Household name").fill("My first household");
  await dialog.getByLabel("Number of people").fill("1");
  await dialog.getByLabel("Household password").fill("qa-navigation-password");
  await dialog
    .getByRole("button", { name: "Create household", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "My first household", exact: true })
    .waitFor();
  assert.equal(created.length, 1);
  // A member of someone else's household must be able to create a new one.
  state = {
    ...structuredClone(empty),
    user,
    profile,
    households: [existingHouse],
    household: existingHouse,
    members: [
      {
        id: "qa-member",
        household_id: existingHouse.id,
        user_id: user.userId,
        name: profile.name,
        phone: profile.phone,
      },
    ],
  };
  await page.goto(
    origin + "/?household=" + existingHouse.id + "&view=household",
  );
  await page
    .getByRole("button", { name: "Create household", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Household name").fill("My second household");
  await dialog.getByLabel("Number of people").fill("2");
  await dialog.getByLabel("Household password").fill("qa-navigation-password");
  await dialog
    .getByRole("button", { name: "Create household", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "My second household", exact: true })
    .waitFor();
  assert.equal(created.length, 2);
  await page
    .getByRole("button", { name: "Join household", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  assert.equal(
    await dialog.getByLabel("Household ID").inputValue(),
    "",
    "Joining another home must not prefill the current household ID",
  );
  await dialog.getByLabel("Household ID").fill("qa-new-household");
  await dialog.getByLabel("Household password").fill("wrong-password");
  await dialog
    .getByRole("button", { name: "Join household", exact: true })
    .click();
  await dialog
    .getByText("The household ID or password is incorrect.", { exact: true })
    .waitFor();
  await dialog.getByLabel("Household password").fill("qa-join-password");
  await dialog
    .getByRole("button", { name: "Join household", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Joined household", exact: true })
    .waitFor();
  assert.equal(joined.length, 1);
  await page
    .getByRole("button", { name: "Create household", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: "Join household", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "Calculations", exact: true }).click();
  await page.reload();
  await page
    .getByRole("heading", { name: "Your electricity, together.", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "Household", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("button", { name: "Create household", exact: true })
    .waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  await page.screenshot({
    path: "outputs/qa/household-actions-mobile.png",
    fullPage: true,
  });
  // Joining must also preserve the invited household through sign-in.
  state = structuredClone(empty);
  await page.goto(origin + "/?household=qa-invited-home");
  const joinLink = page.getByRole("link", {
    name: "Join household",
    exact: true,
  });
  await joinLink.waitFor();
  const joinSignIn = new URL(await joinLink.getAttribute("href"), origin);
  const joinReturn = new URL(joinSignIn.searchParams.get("return_to"), origin);
  assert.equal(joinReturn.searchParams.get("household"), "qa-invited-home");
  state = { ...structuredClone(empty), user, profile };
  await page.goto(joinReturn.href);
  await page
    .getByRole("dialog")
    .getByRole("heading", { name: "Join your household", exact: true })
    .waitFor();
  assert.equal(
    await page.getByRole("dialog").getByLabel("Household ID").inputValue(),
    "qa-invited-home",
  );
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await page.reload();
  await page
    .getByRole("button", { name: "Create household", exact: true })
    .waitFor();
  assert.equal(
    await page.getByRole("dialog").count(),
    0,
    "A completed/cancelled action must not reopen on reload",
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS: Create/join choices for guests, new accounts, and existing members; profile continuation/cancellation; creation; rejected and successful join; invitation IDs; tab persistence; and mobile layout. No saved test data.",
  );
} finally {
  await browser.close();
}
