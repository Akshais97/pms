import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { expectNoRawErrors, interactive, signIn } from "./helpers";

const PAGES = ["overview", "approvals", "briefs", "projects", "timeline", "calendar", "campaigns", "scope", "files", "meetings", "reports", "inbox", "inbox?tab=reminders", "team", "help"];
const SHOTS = path.resolve(__dirname, "..", "..", ".data", "e2e-shots");

for (const vp of [{ name: "desktop", width: 1440, height: 900 }, { name: "mobile", width: 390, height: 844 }]) {
  test(`every client route renders without overflow or raw errors (${vp.name})`, async ({ browser }) => {
    fs.mkdirSync(SHOTS, { recursive: true });
    const { page, accountId } = await signIn(browser, "a-approver", { viewport: vp });
    for (const p of PAGES) {
      await page.goto(`/w/${accountId}/${p}`);
      await expect(page.locator("main h1").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      await expectNoRawErrors(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${p} overflows horizontally by ${overflow}px`).toBeLessThanOrEqual(1);
      await page.screenshot({ path: path.join(SHOTS, `${vp.name}-${p.replace(/\W+/g, "-")}.png`), fullPage: true });
    }
    await page.context().close();
  });
}

test("a client cannot open another client's workspace, page or agency desk", async ({ browser }) => {
  const a = await signIn(browser, "a-contributor");
  const b = await signIn(browser, "b-client");
  for (const p of ["overview", "approvals", "calendar"]) {
    const res = await b.page.goto(`/w/${a.accountId}/${p}`);
    expect(res?.status()).toBe(404);
    await expect(b.page.getByText(/Test Client A/)).toHaveCount(0);
  }
  const desk = await a.page.goto(`/w/${a.accountId}/agency`);
  expect(desk?.status()).toBe(404);
  for (const p of ["today", "production", "admin"]) { await a.page.goto(`/agency/${p}`); await a.page.waitForURL(/\/w\/[0-9a-f-]{36}\/overview/); } // sent to their own account
  for (const p of ["today", "clients", "intake", "production", "team", "admin", `schedule?client=${a.accountId}`]) expect((await a.page.request.get(`/api/portal/agency/${p}`)).status(), p).toBe(404);
  const api = await b.page.request.get(`/api/portal/clients/${a.accountId}/projects`);
  expect(api.status()).toBe(404);
  await a.page.context().close();
  await b.page.context().close();
});

test("inbox hydrates cleanly when the menu loads its data first", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "a-approver");
  const storageState = await page.context().storageState();
  await page.context().close();
  const errors: string[] = [];
  // A race on a first visit: each load starts with an empty cache.
  for (let i = 0; i < 8; i++) {
    const ctx = await browser.newContext({ storageState });
    const first = await ctx.newPage();
    first.on("pageerror", (e) => errors.push(e.message));
    await first.goto(`/w/${accountId}/inbox?tab=chats`);
    await expect(first.getByPlaceholder("Search conversations")).toBeVisible();
    await ctx.close();
  }
  expect(errors).toEqual([]);
});

test("top navigation works from the keyboard and returns focus", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "a-contributor");
  await page.goto(`/w/${accountId}/overview`);
  await interactive(page);
  const approvals = page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Approvals" });
  await approvals.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("link", { name: /Approval Studio/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(approvals).toBeFocused();
  await approvals.press("Enter");
  await page.getByRole("link", { name: /Briefs & Requests/ }).click();
  await expect(page).toHaveURL(/\/briefs$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/overview$/);
  await page.context().close();
});

test("assistant opens from the corner launcher and shortcut, answers or degrades, and returns focus", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "a-approver");
  await page.goto(`/w/${accountId}/overview`);
  await interactive(page);
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Ask my AI" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const launcher = page.getByRole("button", { name: "Ask AI" });
  await launcher.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox").fill("What is waiting on me?");
  await dialog.getByRole("textbox").press("Enter");
  // Live model or the deterministic fallback: either way a readable reply and no raw error text.
  await expect(dialog.locator(".reply").last()).toBeVisible({ timeout: 45_000 });
  await expect(dialog).not.toContainText(/stack|SQLSTATE|"code":|undefined/);
  await page.keyboard.press("Escape");
  await expect(launcher).toBeFocused();
  await page.context().close();
});

test("landing: section links, log-in button, Google sign-in gating, cookie choice and deep links", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/");
  const banner = page.getByRole("dialog", { name: "Cookies on this portal" });
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: "Necessary only" }).click();
  await expect(banner).toBeHidden();
  expect((await ctx.cookies()).find((c) => c.name === "pp_consent")?.value).toBe("necessary");
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Workflow" }).click();
  await expect(page).toHaveURL(/#workflow$/);
  await expect(nav.getByRole("button")).toHaveCount(1);
  await nav.getByRole("button", { name: "Log in" }).click();
  const login = page.getByRole("dialog", { name: "Log in" });
  await expect(login).toBeVisible();
  // Google shows only when the auth provider reports it enabled; a direct or forged visit never signs in.
  const { google } = await (await page.request.get("/api/auth/providers")).json();
  await expect(login.getByRole("link", { name: "Sign in with Google" })).toHaveCount(google ? 1 : 0);
  await page.keyboard.press("Escape");
  if (!google) {
    await page.goto("/api/auth/google");
    await expect(page).toHaveURL(/\?login=google_unavailable/);
    await expect(page.getByRole("dialog", { name: "Log in" }).getByRole("alert")).toContainText("Google sign-in isn't available right now");
    await page.keyboard.press("Escape");
  }
  await page.goto("/api/auth/callback?code=forged&s=forged");
  await expect(page).toHaveURL(/\?login=google_failed/);
  expect((await ctx.cookies()).some((c) => c.name === "pp_at")).toBe(false);
  await page.keyboard.press("Escape");
  // Signed-out deep link asks to log in; the banner stays dismissed on reload.
  await page.goto("/go/approvals");
  await expect(page).toHaveURL(/\?login=1/);
  await expect(page.getByRole("dialog", { name: "Log in" })).toBeVisible();
  await expect(banner).toBeHidden();
  await ctx.close();
});
