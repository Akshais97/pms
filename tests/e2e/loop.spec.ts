import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { expectNoRawErrors, pngFile, signIn } from "./helpers";

/**
 * T02 + T04 end to end, in three separate browser sessions (contributor, approver, agency PM):
 * brief → receipt → PM accepts → V1 published → pinned feedback → changes → V2 → stale-tab conflict → approval,
 * then persisted history is re-read in a fresh session.
 */
test("brief to approved V2 across separate sessions", async ({ browser }) => {
  test.setTimeout(300_000);
  const contributor = await signIn(browser, "a-contributor");
  const approver = await signIn(browser, "a-approver");
  const pm = await signIn(browser, "pm", { account: "Test Client A" });
  const A = contributor.accountId;
  expect(approver.accountId).toBe(A);
  expect(pm.accountId).toBe(A);

  // ── Client contributor submits the monthly brief and gets a receipt.
  const c = contributor.page;
  await c.goto(`/w/${A}/briefs`);
  await c.getByRole("link", { name: "February 2027 monthly brief" }).click();
  await expect(c.getByText(/required inputs? still needed/)).toBeVisible();
  await c.getByLabel(/^Collections/).fill("Winter linen capsule; festive knitwear");
  await c.getByLabel("No offer").check();
  await c.getByLabel("No paid spend").check();
  await c.getByLabel("No relevant dates").check();
  await c.getByLabel(/^Campaign objective/).fill("Drive store visits for the linen capsule");
  await expect(c.getByText("All required inputs are filled in.")).toBeVisible();
  await c.getByRole("button", { name: "Submit complete brief" }).click();
  await expect(c.getByText(/Receipt: received/)).toBeVisible();
  await expect(c.getByText(/all core inputs supplied/)).toBeVisible();

  // ── Agency PM (own session) accepts the brief, then creates and publishes V1.
  const p = pm.page;
  await p.goto(`/w/${A}/agency`);
  const intake = p.getByRole("region", { name: "Brief intake" });
  await intake.getByRole("button", { name: "Review" }).click();
  await expect(intake.getByText(/Collections/).first()).toBeVisible();
  await intake.getByRole("button", { name: "Record review" }).click();
  await expect(intake.getByText("Accepted")).toBeVisible();

  const desk = p.getByRole("region", { name: "Deliverables & versions" });
  await desk.getByLabel("Project").selectOption({ label: "February 2027 campaign" });
  await desk.getByLabel("New deliverable").fill("Carousel: winter linen");
  await desk.getByRole("button", { name: "Create" }).click();
  await expect(desk.getByText("Prepare V1")).toBeVisible();

  const publishVersion = async (seq: number, colour: [number, number, number], note: string) => {
    await desk.getByLabel("Files in slide order").setInputFiles([pngFile(`v${seq}-slide1.png`, colour), pngFile(`v${seq}-slide2.png`, [colour[2], colour[0], colour[1]])]);
    if (note) await desk.getByLabel("Change note").fill(note);
    await desk.getByRole("button", { name: "Prepare version" }).click();
    await expect(desk.getByText(`Quality Check for V${seq}`)).toBeVisible();
    for (const check of ["Scope and size", "Spelling and names", "Offer", "Brand colours", "Logo", "Product shape"]) {
      const control = desk.getByRole("button", { name: new RegExp(`^${check} `) });
      if ((await control.getAttribute("aria-expanded")) !== "true") await control.click();
      const choices = desk.getByRole("group", { name: `Result for ${check}` });
      await choices.locator("label").filter({ hasText: /^Pass$/ }).click();
      await expect(choices.getByRole("radio", { name: "Pass", exact: true })).toBeChecked();
    }
    await desk.getByRole("button", { name: "Sign off QA" }).click();
    await expect(desk.getByText(`Publish V${seq} to the client`)).toBeVisible();
    await desk.getByLabel("Approver").selectOption({ label: "Arjun (A approver)" });
    await desk.getByLabel("Review due").fill("2027-01-08T17:00");
    await desk.getByRole("button", { name: "Publish" }).click();
    await expect(desk.getByText("Published. The approver has been notified.")).toBeVisible();
  };
  await publishVersion(1, [35, 95, 75], "");

  // ── Approver (own session) sees V1 in Approvals, pins slide 2 by keyboard path, requests changes.
  const a = approver.page;
  await a.goto(`/w/${A}/approvals`);
  await a.getByRole("link", { name: /Carousel: winter linen/ }).click();
  await expect(a.getByRole("button", { name: "Approve V1" })).toBeVisible();
  await a.getByRole("group", { name: "Slides" }).getByRole("button", { name: /2/ }).click();
  await a.getByRole("button", { name: "Add comment at position" }).click();
  const pinForm = a.getByRole("form", { name: "New pinned comment" });
  await pinForm.getByLabel("Across (%)").fill("30");
  await pinForm.getByLabel("Down (%)").fill("60");
  await pinForm.getByLabel("Comment").fill("Logo is too close to the edge on slide 2");
  await pinForm.getByLabel("Priya (Agency PM)").check();
  await pinForm.getByRole("button", { name: "Add pin" }).click();
  await expect(a.getByText("Logo is too close to the edge on slide 2").first()).toBeVisible();
  await a.getByRole("button", { name: "Request changes" }).click();
  await a.getByLabel(/What needs to change/).fill("Move the logo inward and brighten slide 2.");
  await a.getByRole("button", { name: "Send change request" }).click();
  await expect(a.getByText("Changes requested on V1")).toBeVisible();
  await expect(a.getByText(/Decision receipt · Arjun/)).toBeVisible();
  await expectNoRawErrors(a);

  // The contributor's session can see the version but cannot decide.
  await c.goto(`/w/${A}/approvals?tab=history`);
  await c.getByRole("link", { name: /Carousel: winter linen/ }).click();
  await expect(c.getByText("Changes requested on V1")).toBeVisible();

  // ── PM receives the mention and the change request; publishes V2.
  await p.goto(`/w/${A}/inbox?tab=mentions`);
  await expect(p.getByText(/Logo is too close|mentioned you/i).first()).toBeVisible();
  await p.goto(`/w/${A}/agency`);
  await desk.getByRole("button", { name: "Manage" }).first().click();
  await expect(desk.getByText("Prepare V2")).toBeVisible();
  await publishVersion(2, [200, 80, 120], "Logo moved inward; slide 2 brightened");

  // ── Approver: two tabs of the same session on V2. Tab 1 approves; the stale tab 2 is refused with a recovery action.
  await a.goto(`/w/${A}/approvals`);
  await a.getByRole("link", { name: /Carousel: winter linen/ }).click();
  await expect(a.getByRole("button", { name: "Approve V2" })).toBeVisible();
  const stale = await a.context().newPage();
  await stale.goto(a.url());
  await expect(stale.getByRole("button", { name: "Approve V2" })).toBeVisible();

  await a.getByRole("button", { name: "Approve V2" }).click();
  await a.getByRole("button", { name: "Confirm approval of V2" }).click();
  await expect(a.getByText("V2 approved")).toBeVisible();

  await stale.getByRole("button", { name: "Request changes" }).click();
  await stale.getByLabel(/What needs to change/).fill("Late second opinion");
  await stale.getByRole("button", { name: "Send change request" }).click();
  // Scoped to the decision form: Next.js keeps its own role="alert" route announcer on the page.
  const refused = stale.getByRole("region", { name: /Your decision on/ }).getByRole("alert");
  await expect(refused).toBeVisible();
  await expect(refused).not.toContainText(/\{|stack|SQL/);
  await expect(stale.getByLabel(/What needs to change/)).toHaveValue("Late second opinion"); // input preserved
  // Still there once the refused tab has loaded the other person's decision.
  await stale.getByRole("button", { name: "Show the decision" }).waitFor();
  await expect(refused).toContainText("V2 has already been decided.");
  await expect(stale.getByLabel(/What needs to change/)).toHaveValue("Late second opinion");
  await stale.getByRole("button", { name: "Show the decision" }).click();
  await expect(stale.getByText("V2 approved")).toBeVisible();

  // ── Persisted history, read from a brand-new session.
  const fresh = await signIn(browser, "a-contributor", { fresh: true });
  await fresh.page.goto(`/w/${A}/approvals?tab=history`);
  await fresh.page.getByRole("link", { name: /Carousel: winter linen/ }).click();
  await expect(fresh.page.getByText("V2 approved")).toBeVisible();
  const versionViewer = fresh.page.getByRole("region", { name: "Version Viewer" });
  await versionViewer.getByRole("button", { name: /^V1 First version/ }).click();
  await expect(versionViewer.getByText("Changes requested on V1")).toBeVisible();
  await versionViewer.getByRole("button", { name: /^V2 Logo moved/ }).click();
  await expect(versionViewer.getByText("V2 approved")).toBeVisible();
  const bounds = await versionViewer.locator(".rv-target").boundingBox();
  expect(bounds?.height).toBeLessThanOrEqual(315);
  await expectNoRawErrors(fresh.page);

  // Review screen evidence at desktop and phone widths (no horizontal overflow).
  const shots = path.resolve(__dirname, "..", "..", ".data", "e2e-shots");
  fs.mkdirSync(shots, { recursive: true });
  await fresh.page.evaluate(() => window.scrollTo(0, 0));
  await fresh.page.screenshot({ path: path.join(shots, "desktop-review.png"), fullPage: true });
  const phone = await signIn(browser, "a-approver", { viewport: { width: 390, height: 844 } });
  await phone.page.goto(fresh.page.url());
  await expect(phone.page.getByText("V2 approved")).toBeVisible();
  await phone.page.waitForLoadState("networkidle");
  expect(await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  const olderVersion = phone.page.getByRole("button", { name: /^V1 First version/ });
  expect((await olderVersion.boundingBox())?.height).toBeLessThan(90);
  await phone.page.screenshot({ path: path.join(shots, "mobile-review.png"), fullPage: true });

  for (const s of [contributor, approver, pm, fresh, phone]) await s.page.context().close();
});
