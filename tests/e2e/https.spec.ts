import { expect, test } from "@playwright/test";
import { email, testPassword } from "./helpers";

// Runs only behind a TLS edge (scripts/https-proxy.ts locally, Railway's edge in production):
//   PORTAL_E2E_HTTPS_URL=https://localhost:3443 npx playwright test tests/e2e/https.spec.ts
const base = process.env.PORTAL_E2E_HTTPS_URL;
test.skip(!base, "set PORTAL_E2E_HTTPS_URL to a TLS address");

test("sign-in over HTTPS sets Secure, HttpOnly session cookies and survives navigation and log-out", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: base, ignoreHTTPSErrors: true });
  await ctx.addCookies([{ name: "pp_consent", value: "necessary", url: base! }]);
  const page = await ctx.newPage();
  await page.goto("/?login=1");
  const dialog = page.getByRole("dialog", { name: "Log in" });
  await dialog.getByLabel("Email").fill(email("a-approver"));
  await dialog.getByLabel("Password").fill(testPassword());
  await dialog.getByLabel("Keep me signed in").check();
  const login = page.waitForResponse((r) => r.url().endsWith("/api/auth/login"));
  await dialog.getByRole("button", { name: "Log in", exact: true }).click();
  const res = await login;
  expect(res.status()).toBe(200);
  const setCookie = (await res.headersArray()).filter((h) => h.name.toLowerCase() === "set-cookie").map((h) => h.value);
  for (const name of ["pp_at", "pp_rt"]) {
    const c = setCookie.find((v) => v.startsWith(`${name}=`) && !v.startsWith(`${name}=;`));
    expect(c, name).toBeTruthy();
    expect(c).toMatch(/;\s*Secure/i);
    expect(c).toMatch(/;\s*HttpOnly/i);
    expect(c).toMatch(/;\s*SameSite=lax/i);
  }
  await page.waitForURL(/\/(select|w\/[0-9a-f-]{36})/);
  if (page.url().endsWith("/select")) {
    await page.getByRole("link", { name: /Test Client A/ }).first().click();
    await page.waitForURL(/\/w\/[0-9a-f-]{36}/);
  }
  const account = /\/w\/([0-9a-f-]{36})/.exec(page.url())![1];
  expect(new URL(page.url()).protocol).toBe("https:");
  await page.goto(`/w/${account}/approvals`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const cookies = await ctx.cookies();
  expect(cookies.find((c) => c.name === "pp_at")).toMatchObject({ secure: true, httpOnly: true, sameSite: "Lax" });
  // Log out ends the session server-side; the old cookie no longer opens the workspace.
  const old = cookies.filter((c) => c.name === "pp_at");
  expect((await page.request.post("/api/auth/logout")).ok()).toBe(true);
  const after = await browser.newContext({ baseURL: base, ignoreHTTPSErrors: true });
  await after.addCookies(old);
  expect((await after.request.get(`/api/portal/clients/${account}/overview`, { maxRedirects: 0 })).status()).toBe(401);
  await after.close();
  await ctx.close();
});
