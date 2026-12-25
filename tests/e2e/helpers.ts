import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { expect, type Browser, type Cookie, type Page } from "@playwright/test";

const ROOT = path.resolve(__dirname, "..", "..");
export function testPassword() {
  if (process.env.PORTAL_TEST_PASSWORD) return process.env.PORTAL_TEST_PASSWORD;
  const m = /^PORTAL_TEST_PASSWORD=(.+)$/m.exec(fs.readFileSync(path.join(ROOT, ".env.local"), "utf8"));
  if (!m) throw new Error("Run npm run db:seed first (PORTAL_TEST_PASSWORD missing).");
  return m[1].trim();
}
export const email = (who: string) => `portal-test+${who}@${process.env.PORTAL_TEST_EMAIL_DOMAIN ?? "example.com"}`;

/** The menu is server-rendered, so it is visible before React attaches its handlers. Input in that gap is lost. */
export const interactive = (page: Page) =>
  page.waitForFunction(() => {
    const trigger = document.querySelector(".kit-nav button.trigger");
    return !!trigger && Object.keys(trigger).some((k) => k.startsWith("__reactProps"));
  });

// The portal allows 8 log-ins a minute per email. Later tests reuse a user's log-in unless they ask for a fresh one.
const logins = new Map<string, Cookie[]>();

/** Separate browser context = separate session (cookies, storage). Returns the page and the client-account id it landed on. */
export async function signIn(browser: Browser, who: string, opts: { account?: string; viewport?: { width: number; height: number }; fresh?: boolean; timezoneId?: string } = {}) {
  const ctx = await browser.newContext({ ...(opts.viewport ? { viewport: opts.viewport } : {}), ...(opts.timezoneId ? { timezoneId: opts.timezoneId } : {}) });
  // Cookie choice already made (the banner itself is covered in views.spec).
  const base = process.env.PORTAL_E2E_BASE_URL ?? "http://localhost:3001";
  await ctx.addCookies([{ name: "pp_consent", value: "necessary", url: base }]);
  const page = await ctx.newPage();
  const login = opts.fresh ? undefined : logins.get(who);
  if (login) {
    await ctx.addCookies(login);
    await page.goto("/select");
  } else {
    await page.goto("/?login=1");
    const dialog = page.getByRole("dialog", { name: "Log in" });
    await dialog.getByLabel("Email").fill(email(who));
    await dialog.getByLabel("Password").fill(testPassword());
    await dialog.getByRole("button", { name: "Log in", exact: true }).click();
  }
  const chooser = page.getByRole("heading", { name: "Choose an account" });
  await expect(async () => {
    expect(/\/w\/[0-9a-f-]{36}|\/agency\//.test(page.url()) || (await chooser.isVisible())).toBe(true);
  }).toPass({ timeout: 30_000 });
  // The agency starts on its own list across clients. Tests that need one client's portal open it from there.
  if (page.url().includes("/agency/")) {
    const { clients } = await (await page.request.get("/api/portal/agency/clients")).json() as { clients: { id: string; name: string }[] };
    await page.goto(`/w/${clients.find((c) => c.name.startsWith(opts.account ?? "Test Client A"))!.id}/overview`);
  }
  if (!/\/w\/[0-9a-f-]{36}/.test(page.url())) {
    await page.getByRole("link", { name: new RegExp(opts.account ?? "Test Client A") }).first().click();
    await page.waitForURL(/\/w\/[0-9a-f-]{36}/);
  }
  await interactive(page);
  if (!login) logins.set(who, (await ctx.cookies()).filter((c) => ["pp_at", "pp_rt", "pp_session_rt"].includes(c.name)));
  const accountId = /\/w\/([0-9a-f-]{36})/.exec(page.url())![1];
  return { page, accountId };
}

export function pngFile(name: string, rgb: [number, number, number], w = 64, h = 48) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())])));
  const buffer = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  return { name, mimeType: "image/png", buffer };
}

export async function expectNoRawErrors(page: Page) {
  const text = await page.locator("main").innerText();
  expect(text).not.toMatch(/stack trace|TypeError|SQLSTATE|"code":|at Object\.|ECONN/);
}
