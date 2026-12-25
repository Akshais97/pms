// The work tools (PMS_FEATURES_PLAN.md): comments, invitations, the working day and the assistant that carries things out.
// The assistant tests need the stand-in: PORTAL_E2E_AI=http://127.0.0.1:4280 (see ai-stand-in.mjs). Without it they are skipped.
import { expect, test, type Page } from "@playwright/test";
import { expectNoRawErrors, interactive, pngFile, signIn } from "./helpers";

test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] }, permissions: ["microphone", "clipboard-read", "clipboard-write"] });
const SHOTS = process.env.PORTAL_E2E_SHOTS, AI = process.env.PORTAL_E2E_AI;
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}.jpg`, type: "jpeg", quality: 78 }); } };
const rid = () => crypto.randomUUID();
const base = process.env.PORTAL_E2E_BASE_URL ?? "http://localhost:3001";
/** The next day the test accounts work, at least `after` days from now, as YYYY-MM-DD in India. */
const workday = (after: number) => {
  for (let i = after; ; i++) { const d = new Date(Date.now() + i * 864e5).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }), wd = new Date(`${d}T12:00:00Z`).getUTCDay(); if (wd % 6 && !["2026-12-25", "2027-01-01"].includes(d)) return d; }
};
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post(path, { data: { requestId: rid(), ...data }, headers: { origin: base } }); expect(r.ok(), `${path} ${r.status()} ${await r.text()}`).toBe(true); return r.json(); };
async function world(page: Page, accountId: string) {
  const { items } = await (await page.request.get(`/api/portal/clients/${accountId}/members`)).json() as { items: { id: string; name: string }[] };
  const p = await (await page.request.get(`/api/portal/clients/${accountId}/projects`)).json() as { items: { id: string; name: string }[] };
  return { person: (n: string) => items.find((x) => x.name.startsWith(n))!.id, project: p.items.find((x) => x.name.startsWith("February"))!.id };
}

test("a comment carries a file, a link and a voice note, and becomes a task, a forward and a copy", async ({ browser }) => {
  const a = await signIn(browser, "pm"), c = await signIn(browser, "a-approver");
  for (const s of [a, c]) { await s.page.goto(`/w/${s.accountId}/inbox?tab=chats`); await s.page.getByRole("button", { name: /Overall/ }).or(s.page.getByRole("link", { name: /Overall/ })).first().click(); }
  const box = a.page.getByRole("textbox", { name: "Message", exact: true }), tag = `Kit ${Date.now()}`;
  await box.fill(`${tag}: please check the headline`);
  await a.page.locator('input[aria-label="Files to attach"]').setInputFiles([{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") }, pngFile("logo spacing.png", [190, 0, 100], 320, 200)]);
  const files = a.page.getByRole("list", { name: "Files to send" });
  await expect(files).toContainText("This type can't be attached"); await expect(a.page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await a.page.getByRole("button", { name: "Remove notes.txt" }).click(); await expect(files).toContainText("logo spacing.png");
  await a.page.getByRole("button", { name: "Add a link" }).click();
  await a.page.getByLabel("Address").fill("example.com/page"); await a.page.getByLabel("Words to show (optional)").fill("the page"); await a.page.keyboard.press("Enter");
  await expect(box).toHaveValue(/\[the page\]\(https:\/\/example\.com\/page\)/);
  await a.page.getByRole("button", { name: "Record a voice note" }).click(); await a.page.waitForTimeout(1600); await a.page.getByRole("button", { name: "Finish" }).click();
  await expect(a.page.getByRole("list", { name: "Files to send" }).getByRole("listitem")).toHaveCount(2);
  await shot(a.page, "chat-compose");
  await a.page.getByRole("button", { name: "Send", exact: true }).click();
  const mine = a.page.locator("li, article, div.msg, .message").filter({ hasText: tag }).last();
  await expect(mine).toBeVisible();

  // The client reads it, follows the link and turns it into a task for a colleague.
  await c.page.reload();
  const seen = c.page.getByText(`${tag}: please`).last();
  await expect(seen).toBeVisible();
  await expect(c.page.getByRole("link", { name: "the page" }).last()).toHaveAttribute("rel", /noopener/);
  await expect(c.page.getByLabel("Voice note.webm").last()).toBeVisible();
  await seen.click({ button: "right" });
  const menu = c.page.getByRole("menu", { name: "Message actions" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Reply", "Make this a task", "Forward", "Copy text", "Copy link"]);
  await shot(c.page, "chat-menu");
  await c.page.keyboard.press("ArrowDown"); await c.page.keyboard.press("Enter");
  const sheet = c.page.getByRole("dialog", { name: "Make this a task" });
  await sheet.getByLabel("Task", { exact: true }).fill(`${tag} check`);
  await sheet.getByRole("radio", { name: "My team" }).click(); await sheet.getByRole("radio", { name: /Asha/ }).click();
  await shot(c.page, "chat-task");
  await sheet.getByRole("button", { name: "Give task" }).click();
  await expect(sheet).toBeHidden();
  await expect(c.page.getByText(/Given to Asha/)).toBeVisible();

  await seen.click({ button: "right" }); await menu.getByRole("menuitem", { name: "Forward" }).click();
  const fwd = c.page.getByRole("dialog", { name: "Forward" });
  await fwd.getByRole("button", { name: /Asha/ }).click(); await shot(c.page, "chat-forward"); await fwd.getByRole("button", { name: "Send" }).click();
  await expect(c.page.getByText(/Sent to Asha/)).toBeVisible();
  await seen.click({ button: "right" }); await menu.getByRole("menuitem", { name: "Copy text" }).click();
  expect(await c.page.evaluate(() => navigator.clipboard.readText())).toContain(tag);

  // Words that weren't sent yet are still there after a reload.
  await c.page.getByRole("textbox", { name: "Message", exact: true }).fill("half a thought"); await c.page.reload();
  await expect(c.page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("half a thought");
  await c.page.getByRole("textbox", { name: "Message", exact: true }).fill("");

  // Files sent in a comment are in Files.
  await c.page.goto(`/w/${c.accountId}/files`);
  await expect(c.page.getByText("logo spacing.png").first()).toBeVisible();
  await expectNoRawErrors(c.page);
  await a.page.context().close(); await c.page.context().close();
});

test("a meeting is added on a date, answered, moved to the suggested time and put back", async ({ browser }) => {
  const a = await signIn(browser, "pm"), c = await signIn(browser, "a-approver"), day = workday(4), title = `Review call ${Date.now()}`;
  await a.page.goto(`/w/${a.accountId}/calendar?day=${day}`);
  const drawer = a.page.getByRole("complementary", { name: `Dates on ${day}` });
  await drawer.getByRole("button", { name: "Add to this day" }).click();
  await drawer.getByLabel("Name").fill(title); await drawer.getByLabel("Time").fill("15:00");
  await drawer.getByRole("button", { name: /Arjun/ }).click(); await shot(a.page, "cal-add");
  await drawer.getByRole("button", { name: "Add and ask 1" }).click();
  await expect(drawer.getByText(title)).toBeVisible();

  await c.page.goto(`/w/${c.accountId}/calendar?day=${day}`);
  const theirs = c.page.getByRole("complementary", { name: `Dates on ${day}` }), card = theirs.locator(".ci").filter({ has: c.page.getByRole("group", { name: "Can you make it?" }) }).last();
  await expect(theirs.getByText(title)).toBeVisible();
  await card.locator('[data-kind="time"]').click(); await card.locator('input[type="datetime-local"]').fill(`${day}T16:30`); await shot(c.page, "cal-suggest");
  await card.getByRole("button", { name: "Suggest this time" }).click();
  await expect(card.locator('[data-kind="time"]')).toHaveAttribute("aria-pressed", "true");

  await a.page.reload();
  await drawer.getByRole("button", { name: "Move to this time" }).last().click();
  await expect(drawer.getByRole("button", { name: /^Back to/ }).last()).toBeVisible(); await shot(a.page, "cal-moved");
  await drawer.getByRole("button", { name: /^Back to/ }).last().click();
  await expect(drawer.getByText(/3:00 pm|15:00/).first()).toBeVisible();

  await c.page.reload();
  await card.locator('[data-kind="yes"]').click(); await expect(card.locator('[data-kind="yes"]')).toHaveAttribute("aria-pressed", "true");
  await card.locator('[data-kind="no"]').click(); await expect(card.locator('[data-kind="no"]')).toHaveAttribute("aria-pressed", "true");
  await a.page.reload(); await expect(drawer.getByText("can't make it")).toBeVisible();
  await a.page.context().close(); await c.page.context().close();
});

test("the working day is planned from due dates, moved by dragging and swapped from the keyboard", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "pm"), w = await world(page, accountId), day = workday(1), tag = `D${Date.now() % 1e6}`;
  for (const [t, m] of [["artwork", 120], ["report", 60]] as const) await post(page, `/api/portal/clients/${accountId}/projects/${w.project}/tasks`, { title: `${tag} ${t}`, side: "agency", ownerUserId: w.person("Sam"), shared: false, workstream: "social", required: false, estimatedMinutes: m, internalDue: `${day}T18:00:00+05:30` });
  await page.goto(`/agency/team?view=day&date=${day}`);
  const piece = (t: string) => page.locator(`button.dp-slot[data-slot]`, { hasText: `${tag} ${t}` }).first();
  await page.getByRole("button", { name: "Use the suggested plan" }).click();
  await expect(piece("artwork")).toBeVisible(); await expect(piece("report")).toBeVisible();
  const label = async (t: string) => (await piece(t).getAttribute("aria-label"))!, first = await label("report");
  // Dropping one piece on another trades their places.
  const from = (await piece("report").boundingBox())!, to = (await piece("artwork").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await page.mouse.down(); await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await expect(page.getByText(`Swap ${tag} report with ${tag} artwork`)).toBeVisible(); await shot(page, "day-swap");
  await page.mouse.up();
  await expect.poll(() => label("report")).not.toBe(first);
  await expect(page.getByText(/Everyone involved has been told/)).toBeVisible();
  await piece("report").press("Enter");
  const panel = page.getByRole("dialog", { name: `${tag} report` });
  await panel.getByLabel("Starts").selectOption({ label: "5 pm" }); await panel.getByRole("button", { name: "Move", exact: true }).click();
  await expect.poll(() => label("report")).toContain("5 pm to 6 pm");
  await page.setViewportSize({ width: 390, height: 844 }); await expect(page.locator(".dp-list").getByText(`${tag} report`).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await expectNoRawErrors(page); await page.context().close();
});

test("say it, check it, execute it, undo it", async ({ browser }) => {
  test.skip(!AI, "needs the AI stand-in");
  const script = (data: object) => fetch(`${AI}/script`, { method: "POST", body: JSON.stringify(data) });
  const { page, accountId } = await signIn(browser, "pm"), w = await world(page, accountId), tag = `V${Date.now() % 1e6}`, day = workday(6), said = new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  await post(page, `/api/portal/clients/${accountId}/projects/${w.project}/tasks`, { title: `${tag} Meta launch`, side: "agency", ownerUserId: w.person("Sam"), shared: false, workstream: "ppc", required: false, internalDue: `${workday(2)}T17:00:00+05:30` });
  const none = { find: null, status: null, person: null, least_busy_in: null, when: null, title: null, text: null, people: null, minutes: null }, words = `Push the ${tag} Meta launch to ${said} and have Sam change the headline`;
  await script({ reset: true, hears: words, match: tag, output: [{ name: "propose_changes", arguments: { changes: [
    { ...none, action: "date", find: { words: `${tag} meta lunch`, client: null, project: null, owner: null, type: null, state: null, every: false }, when: said },
    { ...none, action: "new_task", title: `${tag} headline`, person: "Sam", text: "Focus on 0% EMI" }] } }] });
  await page.goto("/agency/today"); await interactive(page);
  await page.keyboard.press("Control+k");
  const ai = page.getByRole("dialog", { name: "Ask my AI" });
  await ai.getByRole("button", { name: "Speak instead" }).click(); await page.waitForTimeout(1500); await ai.getByRole("button", { name: "Stop and send" }).click();
  await expect(ai.locator(".question")).toHaveText(words);
  const card = ai.getByRole("region", { name: "Review and execute" }), go = card.getByRole("button", { name: /^Execute/ });
  await expect(card.getByRole("listitem")).toHaveCount(2);
  await expect(card).toContainText("5:00 pm"); await expect(go).toBeDisabled();
  // What the words left open has to be answered. Nothing is guessed.
  await card.getByRole("button", { name: "1 line needs an answer first" }).click();
  // Up to three projects are buttons, more are a list.
  const list = card.getByRole("combobox", { name: /^Project/ }), project = card.getByRole("button", { name: "February 2027 campaign" });
  await expect(list.or(project)).toBeInViewport();
  if (await list.count()) await list.selectOption({ label: "February 2027 campaign" }); else await project.click();
  await expect(go).toBeEnabled(); await shot(page, "ai-card");
  await card.getByRole("checkbox", { name: /headline/ }).uncheck(); await expect(go).toHaveText("Execute"); await card.getByRole("checkbox", { name: /headline/ }).check(); await expect(go).toHaveText("Execute all 2");
  await go.click();
  await expect(card.getByRole("heading", { name: "Done" })).toBeVisible(); await expect(card).toContainText("2 changes made");
  await card.getByRole("button", { name: "Undo" }).click();
  await expect(card.getByRole("heading", { name: "Undone" })).toBeVisible();
  await expectNoRawErrors(page);
  await page.keyboard.press("Escape"); await expect(ai).toBeHidden();
  await page.context().close();
});
