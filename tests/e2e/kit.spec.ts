import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { signIn } from "./helpers";

test("report upload renders extracted metrics and keeps the PDF scoped", async ({ browser }) => {
  const manager = await signIn(browser, "pm");
  const client = await signIn(browser, "a-approver", { viewport: { width: 390, height: 844 } });
  const outsider = await signIn(browser, "b-client");
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Instagram\nViews: 21,700\nInteractions: 0\nFollowers: unavailable", { x: 30, y: 700, lineHeight: 18 });
  await manager.page.goto(`/w/${manager.accountId}/social-report`);
  await manager.page.getByLabel("Upload a social media report").setInputFiles({ name: "Pilot social report.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await manager.page.getByRole("button", { name: "Analyse and share" }).click();
  await expect(manager.page.getByRole("figure", { name: "Views by channel" }).getByText("21,700", { exact: true })).toBeVisible();
  const reportUrl = new URL(manager.page.url());
  const id = reportUrl.searchParams.get("report");
  expect(id).toBeTruthy();
  await client.page.goto(reportUrl.pathname + reportUrl.search);
  await expect(client.page.getByRole("figure", { name: "Views by channel" }).getByText("21,700", { exact: true })).toBeVisible();
  await expect(client.page.getByText("Followers", { exact: true })).toHaveCount(0);
  const source = `/api/portal/clients/${manager.accountId}/social-reports/${id}/source`;
  expect((await client.page.request.get(source)).ok()).toBeTruthy();
  expect((await outsider.page.request.get(source)).status()).toBe(404);
  expect((await outsider.page.request.get(source.replace(manager.accountId, outsider.accountId))).status()).toBe(404);
});

test("campaign demo, risk radar and 404 load at a phone width", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "a-approver", { viewport: { width: 390, height: 844 } });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/w/${accountId}/gantt`);
  await expect(page.getByRole("heading", { name: "Campaign milestones" })).toBeVisible();
  await expect(page.getByText("Final submission and client approval fall on the same working day.")).toBeVisible();
  for (const [title, owner] of [["Concepts, deliverables and media plan", "Agency"], ["Confirm concepts and media plan", "Client"]]) {
    const row = page.locator(".gt-name").filter({ hasText: title });
    await expect(row.locator("small")).toHaveText(owner);
    await expect(row.locator("small")).toBeVisible();
      await expect(row.locator("b")).toHaveText(title);
      await expect.poll(() => row.evaluate(el => {
        const bounds = el.getBoundingClientRect();
        return [...el.querySelectorAll("b, small")].every(label => {
          const range = document.createRange();
          range.selectNodeContents(label);
          const text = range.getBoundingClientRect();
          return text.width > 0 && text.left >= bounds.left && text.right <= bounds.right
            && text.top >= bounds.top && text.bottom <= bounds.bottom;
        });
      })).toBe(true);
  }
  const bar = page.getByRole("button", { name: /Creative production and internal review/ });
  await bar.focus();
  await bar.press("Shift+ArrowRight");
  await expect(page.getByRole("button", { name: "Reset" })).toBeEnabled();
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByRole("button", { name: "Reset" })).toBeDisabled();
  await page.goto(`/w/${accountId}/risk`);
  await expect(page.getByRole("region", { name: "Radar", exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Private QA task");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  const response = await page.goto("/this-page-does-not-exist");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});
