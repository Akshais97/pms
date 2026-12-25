import { expect, test, type Page } from "@playwright/test";
import { expectNoRawErrors, signIn } from "./helpers";

const AREAS = ["today", "clients", "intake", "production", "schedule", "commercial", "team", "reporting", "admin"];
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const vp of [{ name: "desktop", width: 1440, height: 900 }, { name: "mobile", width: 390, height: 844 }]) {
  test(`every agency area renders without overflow or raw errors (${vp.name})`, async ({ browser }) => {
    const { page } = await signIn(browser, "pm", { viewport: vp });
    for (const a of AREAS) {
      await page.goto(`/agency/${a}`);
      await expect(page.locator("main h1").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      await expectNoRawErrors(page);
      expect(await fits(page), `${a} is too wide`).toBeLessThanOrEqual(1);
    }
    await page.context().close();
  });
}

test("the agency menu groups its pages like the client menu, for a mouse, the keyboard and a phone", async ({ browser }) => {
  const { page } = await signIn(browser, "pm");
  await page.goto("/agency/production");
  const nav = page.getByRole("navigation", { name: "Main" }), panel = page.locator("#navigation-panel");
  await expect(nav.locator(".bar > .trigger")).toHaveText([/Overview/, /Approvals/, /Projects/, /Calendar/, /Resources/, /Insights/, /Agency/]);
  await expect(nav.getByRole("button", { name: "Projects" })).toHaveAttribute("data-current", "true");

  await nav.getByRole("button", { name: "Projects" }).hover();
  await expect(panel.getByRole("link")).toHaveText(["My Projects & Tasks", "Timeline & Blockers", "Gantt Chart", "Risk Radar", "Scope of Work Check", "Production"]);
  await expect(panel.getByRole("link", { name: "Production" })).toHaveAttribute("aria-current", "page");
  await nav.getByRole("button", { name: "Approvals" }).hover();
  await expect(panel.getByRole("link")).toHaveText(["Approval Studio", "Quality Check", "Briefs & Requests", "Brief intake", "View pending actions"]);

  await nav.getByRole("button", { name: "Insights" }).press("Enter");
  await panel.getByRole("link", { name: "Delays by Side" }).press("Enter");
  await page.waitForURL(/\/agency\/reporting\?view=delays/);
  await expect(nav.getByRole("button", { name: "Insights" })).toHaveAttribute("data-current", "true");

  await page.setViewportSize({ width: 390, height: 844 });
  await nav.getByRole("button", { name: "Menu" }).click();
  await panel.getByRole("button", { name: "Agency" }).click();
  await expect(panel.locator(".option")).toHaveText(["All Clients", "Team", "Commercial", "Admin"]);
  expect(await fits(page)).toBeLessThanOrEqual(1);
  await page.context().close();
});

test("a designer gets the same menus without the managers' pages", async ({ browser }) => {
  const { page } = await signIn(browser, "staff");
  await page.goto("/agency/team");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.locator(".bar > .trigger")).toHaveText([/Overview/, /Approvals/, /Projects/, /Calendar/, /Resources/, /Insights/, /Agency/]);
  await nav.getByRole("button", { name: "Agency", exact: true }).hover();
  await expect(page.locator("#navigation-panel").getByRole("link")).toHaveText(["All Clients", "Team"]);
  await expect(page.locator("#navigation-panel").getByRole("link", { name: "Team" })).toHaveAttribute("aria-current", "page");
  await page.context().close();
});

test("the agency starts on its overview, and a panel closes back to where it was opened", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "pm");
  await page.goto("/select");
  await page.waitForURL(/\/agency\/today/);
  await page.goto(`/agency/intake?client=${accountId}`);
  const card = page.getByRole("button", { name: /February 2027 monthly brief/ });
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "February 2027 monthly brief" })).toBeVisible();
  await expect(page).toHaveURL(/brief=/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card).toBeFocused();
  await page.context().close();
});

test("a client date moves only when the client accepts it", async ({ browser }) => {
  const pm = await signIn(browser, "pm");
  const client = await signIn(browser, "a-approver");
  const board = async () => (await (await pm.page.request.get(`/api/portal/agency/schedule?client=${pm.accountId}`)).json()).tasks.find((t: { title: string }) => t.title === "SEO blog topics");
  const before = await board();
  await pm.page.goto(`/agency/schedule?client=${pm.accountId}&task=${before.id}`);
  const panel = pm.page.getByRole("dialog", { name: "SEO blog topics" });
  await panel.getByLabel("New date").fill("2027-01-20T18:00");
  await panel.getByLabel("Reason").fill("The topics need the approved strategy first");
  await panel.getByRole("button", { name: "Send to client" }).click();
  await expect(panel.getByRole("heading", { name: "Waiting for the client" })).toBeVisible();
  expect((await board()).client).toBe(before.client);
  await client.page.goto(`/w/${client.accountId}/timeline`);
  await client.page.getByRole("listitem").filter({ hasText: "SEO blog topics" }).getByRole("button", { name: "Agree new date" }).click();
  await expect.poll(async () => new Date((await board()).client).toISOString()).toBe("2027-01-20T12:30:00.000Z");
  for (const s of [pm, client]) await s.page.context().close();
});

test("an extra goes from request to price to approval to work", async ({ browser }) => {
  const pm = await signIn(browser, "pm");
  const client = await signIn(browser, "a-approver");
  const send = (page: Page, path: string, data: object) => page.request.post(`/api/portal/clients/${pm.accountId}/${path}`, { data: { requestId: crypto.randomUUID(), ...data } });
  const scope = await (await client.page.request.get(`/api/portal/clients/${pm.accountId}/scope?period=2027-02`)).json();
  const reels = scope.lines.find((l: { category: string }) => l.category === "reels");
  const asked = await send(client.page, "changes", { scopeLineId: reels.id, units: 2, reason: "Two more reels for the store opening" });
  expect(asked.ok(), await asked.text()).toBeTruthy();
  const { id } = await asked.json();
  await pm.page.goto(`/agency/commercial?client=${pm.accountId}&period=2027-02&change=${id}`);
  const panel = pm.page.getByRole("dialog", { name: "2 extra reels" });
  await panel.getByRole("spinbutton", { name: "Price" }).fill("12000");
  await panel.getByRole("button", { name: "Send price" }).click();
  await expect(panel.getByRole("button", { name: "Send price" })).toHaveCount(0);
  // The agency has no way to approve for the client.
  await expect(panel.getByRole("button", { name: /approve/i })).toHaveCount(0);
  await client.page.goto(`/w/${client.accountId}/scope?period=2027-02`);
  await client.page.getByRole("button", { name: "Approve this quote" }).click();
  await expect(client.page.getByText("approved", { exact: true }).first()).toBeVisible();
  await pm.page.reload();
  await panel.getByLabel("Project").selectOption({ label: "February 2027 campaign" });
  await panel.getByRole("button", { name: "Create the work" }).click();
  await pm.page.goto(`/agency/production?client=${pm.accountId}`);
  await expect(pm.page.getByRole("region", { name: "To make" }).getByRole("button", { name: /^Open .*reel/i })).toHaveCount(2);
  for (const s of [pm, client]) await s.page.context().close();
});

test("work is assigned with the keyboard alone", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "pm");
  const title = `Keyboard card ${Date.now().toString(36)}`;
  await page.goto(`/agency/production?client=${accountId}`);
  await page.getByRole("button", { name: "New creative" }).click();
  const add = page.getByRole("dialog", { name: "New creative" });
  await add.getByLabel("Project").selectOption({ label: "February 2027 campaign" });
  await add.getByLabel("Name").fill(title);
  await add.getByRole("button", { name: "Add creative" }).click();
  await expect(page.getByRole("dialog", { name: title })).toBeVisible();
  await page.goto(`/agency/team?view=assign&client=${accountId}`);
  const grip = page.getByRole("region", { name: "Nobody yet" }).getByRole("button", { name: `Move ${title}` });
  await grip.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect(page.getByRole("region", { name: "Nobody yet" }).getByRole("button", { name: `Move ${title}` })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: `Move ${title}` })).toHaveCount(1);
  await expect(page.getByRole("region", { name: "Nobody yet" }).getByRole("button", { name: `Move ${title}` })).toHaveCount(0);
  await page.context().close();
});

test("a stale panel is refused and keeps what was typed", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "pm");
  await page.goto(`/agency/reporting?client=${accountId}`);
  await page.getByRole("button", { name: "New report" }).click();
  await page.getByLabel("Title").fill("Draft for two tabs");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
  await page.waitForURL(/draft=[0-9a-f-]{36}/);
  const second = await page.context().newPage();
  await second.goto(page.url());
  await second.getByLabel("Title").fill("Saved in the second tab");
  await second.getByRole("button", { name: "Save draft" }).click();
  await expect(second.getByText("Draft saved", { exact: true })).toBeVisible();
  await page.getByLabel("Title").fill("Typed in the first tab");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.locator("main").getByRole("alert").first()).toBeVisible();
  await expect(page.getByLabel("Title")).toHaveValue("Typed in the first tab");
  await expectNoRawErrors(page);
  await page.context().close();
});

test("a client opens from the list beside the radar, and a day filters the pending actions", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "pm");
  await page.goto("/agency/clients");
  const row = page.locator(`#cl-${accountId}`);
  await row.getByRole("button", { name: /^Test Client A/ }).press("Enter");
  await expect(row.getByRole("button", { name: /^Test Client A/ })).toHaveAttribute("aria-expanded", "true");
  await row.getByRole("button", { name: "Open Test Client A" }).click();
  await page.waitForURL(new RegExp(`client=${accountId}`));

  await page.goto("/agency/today?view=queue&who=all");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.locator('[data-menu="Inbox"]')).toHaveAttribute("data-current", "true");
  await expect(nav.getByRole("link", { name: "Overview", exact: true })).not.toHaveAttribute("aria-current", "page");
  const days = page.getByRole("group", { name: "Deadlines in the next two weeks" });
  await days.locator("button:enabled").first().click();
  await expect(page).toHaveURL(/day=/);
  await expect(page.getByText(/^Showing /)).toBeVisible();
  await page.getByRole("button", { name: "Show every date" }).click();
  await expect(page).not.toHaveURL(/day=/);
  await expectNoRawErrors(page);
  await page.context().close();
});

test("moving a bar on the plan only fills in the date", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "pm");
  const find = async () => (await (await page.request.get(`/api/portal/agency/schedule?client=${accountId}`)).json()).tasks.find((t: { title: string }) => t.title === "Internal QA checklist (private)");
  const before = await find();
  await page.goto(`/agency/schedule?client=${accountId}&view=plan&project=${before.projectId}`);
  const bar = page.getByRole("button", { name: /^Internal QA checklist \(private\), agency/ });
  await bar.focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Set this date" }).click();
  const panel = page.getByRole("dialog", { name: "Internal QA checklist (private)" });
  await expect(panel.getByText("Nothing has changed yet")).toBeVisible();
  await expect(panel.getByLabel("Internal date")).not.toHaveValue("");
  expect((await find()).internal).toBe(before.internal);
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(async () => (await find()).internal).not.toBe(before.internal);
  await page.context().close();
});

test("a job in the week view can be given to someone without dragging", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "pm");
  const title = `Week block ${Date.now().toString(36)}`;
  const project = (await (await page.request.get(`/api/portal/agency/schedule?client=${accountId}`)).json()).projects.find((p: { name: string }) => p.name === "February 2027 campaign");
  const made = await page.request.post(`/api/portal/clients/${accountId}/deliverables`, { data: { requestId: crypto.randomUUID(), projectId: project.id, title, category: "posts", ownerUserId: null, internalDue: new Date().toISOString(), estimatedMinutes: 120 } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await page.goto("/agency/team");
  await page.locator(".at-free").getByRole("button", { name: new RegExp(title) }).press("Enter");
  const panel = page.getByRole("dialog", { name: title });
  await panel.getByLabel("Person").selectOption({ index: 1 });
  await panel.getByRole("button", { name: /^Give to / }).click();
  await expect(page.locator(".at-people").getByRole("button", { name: new RegExp(title) })).toBeVisible();
  await expect(page.locator(".at-free").getByRole("button", { name: new RegExp(title) })).toHaveCount(0);
  await page.context().close();
});

test("the account menu names the client being worked on and switches it without leaving the page", async ({ browser }) => {
  const { page } = await signIn(browser, "pm");
  const account = page.getByRole("button", { name: /^Account:/ }), block = page.getByRole("region", { name: "Client", exact: true });
  await page.goto("/agency/production");
  await account.click();
  await expect(block).toContainText("Selected client"); await expect(block.locator("strong")).toHaveText("All clients");
  await block.getByRole("link", { name: "Test Client A" }).click();
  await expect(page).toHaveURL(/\/agency\/production\?client=/); await expect(block).toBeHidden();
  await expect(account).toHaveAccessibleName(/Client: Test Client A$/);
  await account.click();
  await expect(block.locator("strong")).toHaveText("Test Client A"); await expect(block.getByRole("link", { name: "Client portal" })).toBeVisible();
  // The schedule shows one client even when none was picked. The menu names that one, not "all clients".
  await page.goto("/agency/schedule");
  const shown = await page.getByRole("main").getByRole("combobox", { name: "Client" }).evaluate((e: HTMLSelectElement) => e.selectedOptions[0].text);
  await account.click(); await expect(block.locator("strong")).toHaveText(shown);
  // Inside a client's own pages the same page opens for the other client.
  await block.getByRole("link", { name: "Client portal" }).click(); await expect(page).toHaveURL(/\/w\/[^/]+\/overview/);
  await page.goto(page.url().replace("/overview", "/calendar")); await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
  await account.click(); await expect(block.locator("strong")).toHaveText(shown);
  const other = shown === "Test Client A" ? "Test Client B" : "Test Client A", was = page.url();
  await block.getByRole("link", { name: other }).click();
  await expect(page).not.toHaveURL(was); await expect(page).toHaveURL(/\/calendar$/); await expect(account).toHaveAccessibleName(new RegExp(`Client: ${other}$`));
  await page.context().close();
});
