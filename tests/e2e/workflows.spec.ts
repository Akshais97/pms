import { expect, test } from "@playwright/test";
import { pngFile, signIn } from "./helpers";

// Practical end-to-end flows across a client session and an agency session (separate browser contexts).

test("one-off request → agency accepts and creates the project → PM plans and completes a task → client sees it", async ({ browser }) => {
  const client = await signIn(browser, "a-contributor", { viewport: { width: 390, height: 844 } });
  // The PM's browser is in New York; the workspace runs on India time. Dates entered follow the workspace.
  const pm = await signIn(browser, "pm", { timezoneId: "America/New_York", fresh: true });
  const title = `Diwali landing page ${Date.now().toString(36)}`;

  // Client: start a request with no project and submit it.
  await client.page.goto(`/w/${client.accountId}/briefs`);
  await client.page.getByRole("button", { name: "New one-off request" }).click();
  await expect(client.page.locator("main").getByRole("combobox", { name: /^Project/ })).toHaveValue("");
  await client.page.getByLabel("Title").fill(title);
  await client.page.getByRole("button", { name: "Start request" }).click();
  await client.page.waitForURL(/\/briefs\/[0-9a-f-]{36}/);
  await client.page.getByLabel("Title").fill(title);
  await client.page.getByLabel("Request type").selectOption("website");
  await client.page.getByLabel("Description").fill("A landing page for the Diwali sale.");
  await client.page.getByLabel("Deliverables").fill("1 landing page, 3 banners 1080x1080");
  await client.page.getByLabel("Priority").selectOption("high");
  await client.page.getByRole("button", { name: "Submit complete brief" }).click();
  await expect(client.page.getByText(/submitted|received/i).first()).toBeVisible();

  // Agency: accept and create the project in one step.
  await pm.page.goto(`/agency/intake?client=${pm.accountId}`);
  const request = pm.page.getByRole("button", { name: new RegExp(title) });
  await expect(request).toContainText("No project yet");
  await request.click();
  const panel = pm.page.getByRole("dialog", { name: title });
  await panel.getByLabel("Name").fill(title);
  await panel.getByRole("button", { name: "Accept brief" }).click();
  await expect(panel.getByRole("heading", { name: "Assign the work" })).toBeVisible();

  // PM: plan a task with an owner and a due date, then complete it.
  await pm.page.goto(`/w/${pm.accountId}/projects`);
  await pm.page.getByRole("link", { name: new RegExp(title) }).click();
  await pm.page.getByRole("tab", { name: "Plan" }).click();
  await pm.page.getByText("Add a task").click();
  const add = pm.page.locator("details[open] form");
  await add.getByLabel("Task").fill("Design landing page");
  await add.getByLabel("Owner").selectOption({ label: "Sam (Agency designer)" });
  await add.getByLabel("Due").fill("2027-02-10T18:00");
  await add.getByRole("button", { name: "Add task" }).click();
  await expect(pm.page.getByText("Added: Design landing page")).toBeVisible();
  const projectId = /\/projects\/([0-9a-f-]{36})/.exec(pm.page.url())![1];
  const plan = await (await pm.page.request.get(`/api/portal/clients/${pm.accountId}/projects/${projectId}/plan`)).json();
  const saved = plan.tasks.find((t: { title: string }) => t.title === "Design landing page");
  expect(new Date(saved.original_due).toISOString()).toBe("2027-02-10T12:30:00.000Z"); // 18:00 IST, not 18:00 New York
  await expect(pm.page.getByText("Times are in Asia/Kolkata.", { exact: false })).toBeVisible();
  await pm.page.getByRole("button", { name: "Edit" }).first().click();
  await pm.page.getByLabel("Status").selectOption("complete");
  await pm.page.getByRole("button", { name: "Save task" }).click();
  await expect(pm.page.getByText("Completed: Design landing page")).toBeVisible();

  // Client (after refresh): the project and the completed task are there.
  await client.page.goto(`/w/${client.accountId}/projects`);
  const card = client.page.getByRole("link", { name: new RegExp(title) });
  await expect(card).toContainText("1/1 tasks");
  await card.click();
  await expect(client.page.getByRole("row", { name: /Design landing page/ })).toContainText("Complete");
  await expect(client.page.getByRole("tab", { name: "Plan" })).toHaveCount(0);
  expect(await client.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
});

test("monthly campaign creation is idempotent; a duplicate month points to the existing project", async ({ browser }) => {
  const pm = await signIn(browser, "pm");
  await pm.page.goto(`/w/${pm.accountId}/projects`);
  await pm.page.getByText("New project").click();
  await pm.page.getByLabel("Campaign month").fill("2028-05");
  await pm.page.getByRole("button", { name: "Create campaign and tasks" }).click();
  await pm.page.waitForURL(/\/projects\/[0-9a-f-]{36}\?tab=plan/);
  await expect(pm.page.getByText("8. Campaign rollout")).toBeVisible();
  await pm.page.goto(`/w/${pm.accountId}/projects`);
  await pm.page.getByText("New project").click();
  await pm.page.getByLabel("Campaign month").fill("2028-05");
  await pm.page.getByRole("button", { name: "Create campaign and tasks" }).click();
  await expect(pm.page.locator(".alert.error")).toContainText("already covers 2028-05");
  await pm.page.getByRole("link", { name: "Open the existing project" }).click();
  await expect(pm.page.getByRole("heading", { name: "May 2028 campaign" })).toBeVisible();
});

test("scope: PM sets the commitment; the client sees the ledger without agency controls", async ({ browser }) => {
  const pm = await signIn(browser, "pm");
  const client = await signIn(browser, "a-approver");
  await pm.page.goto(`/w/${pm.accountId}/scope?period=2028-04`);
  await pm.page.getByLabel("Month").fill("2028-04");
  await pm.page.getByRole("textbox", { name: "Category" }).fill("posts");
  await pm.page.getByLabel("Contracted units", { exact: true }).fill("28");
  await pm.page.getByRole("button", { name: "Add line" }).click();
  await expect(pm.page.getByText("Saved 2028-04 posts: 28 units.")).toBeVisible();
  // The same line again is refused, not doubled.
  await pm.page.getByRole("textbox", { name: "Category" }).fill("Posts");
  await pm.page.getByLabel("Contracted units", { exact: true }).fill("30");
  await pm.page.getByRole("button", { name: "Add line" }).click();
  await expect(pm.page.locator(".alert.error")).toContainText("already exists");
  await expect(pm.page.getByText("0 delivered of 28 contracted · 28 remaining")).toBeVisible();
  await client.page.goto(`/w/${client.accountId}/scope?period=2028-04`);
  await expect(client.page.getByText("28").first()).toBeVisible();
  await expect(client.page.getByRole("heading", { name: /Maintain scope/ })).toHaveCount(0);
});

test("Brand Hub: an agency asset is invisible to the client until shared", async ({ browser }) => {
  const pm = await signIn(browser, "pm");
  const client = await signIn(browser, "a-approver");
  const name = `Logo ${Date.now().toString(36)}`;
  await pm.page.goto(`/w/${pm.accountId}/files`);
  const hub = pm.page.getByRole("region", { name: "Brand Hub" });
  await hub.getByLabel("Folder").fill("Logos");
  await hub.getByLabel("Title (optional)").fill(name);
  await hub.getByLabel("File").setInputFiles(pngFile("logo.png", [200, 30, 30]));
  await hub.getByRole("button", { name: "Add asset" }).click();
  await expect(hub.getByText("Added to the Brand Hub.")).toBeVisible();
  const item = hub.getByRole("listitem").filter({ hasText: name });
  await expect(item.getByText("Agency only")).toBeVisible();
  await client.page.goto(`/w/${client.accountId}/files`);
  await expect(client.page.getByText(name)).toHaveCount(0);
  await item.getByRole("button", { name: "Share with client" }).click();
  await expect(item.getByText("Shared with client")).toBeVisible();
  await client.page.reload();
  const shared = client.page.getByRole("listitem").filter({ hasText: name });
  await expect(shared).toBeVisible();
  const href = await shared.getByRole("link", { name: "Download" }).getAttribute("href");
  expect((await client.page.request.get(href!)).ok()).toBeTruthy();
  const outsider = await signIn(browser, "b-client");
  expect((await outsider.page.request.get(href!)).status()).toBe(404);
});

test("date fields use the workspace timezone even when the browser is elsewhere", async ({ browser }) => {
  const client = await signIn(browser, "a-approver", { timezoneId: "America/New_York", fresh: true });
  const title = `Check the banner ${Date.now().toString(36)}`;
  await client.page.goto(`/w/${client.accountId}/inbox?tab=reminders`);
  // The default is shown in workspace time: close to "now" in Kolkata, not New York (10h30 behind).
  const when = client.page.getByLabel("When (Asia/Kolkata)");
  const shown = await when.inputValue();
  const kolkataNow = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", dateStyle: "short", timeStyle: "short" }).format(new Date()).replace(" ", "T");
  expect(Math.abs(Date.parse(shown + "Z") - Date.parse(kolkataNow + "Z"))).toBeLessThan(3 * 3600_000);
  await client.page.getByLabel("Remind me to").fill(title);
  await when.fill("2027-12-31T09:15");
  await client.page.getByRole("button", { name: "Add reminder" }).click();
  await expect(client.page.getByText(title)).toBeVisible();
  const { reminders } = await (await client.page.request.get(`/api/portal/clients/${client.accountId}/reminders`)).json();
  const saved = reminders.find((r: { title: string }) => r.title === title);
  expect(new Date(saved.remind_at).toISOString()).toBe("2027-12-31T03:45:00.000Z"); // 09:15 IST
});
