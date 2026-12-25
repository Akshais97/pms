import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { signIn } from "./helpers";

test("report upload is a draft until the agency checks and publishes it; the PDF stays scoped", async ({ browser }) => {
  const manager = await signIn(browser, "pm");
  const client = await signIn(browser, "a-approver", { viewport: { width: 390, height: 844 } });
  const outsider = await signIn(browser, "b-client");
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Instagram, September 1 - September 30, 2026\nViews: 21,700\nInteractions: 0\nFollowers: unavailable", { x: 30, y: 700, lineHeight: 18 });
  await manager.page.goto(`/w/${manager.accountId}/social-report`);
  await manager.page.getByLabel("Upload a social media report").setInputFiles({ name: "Pilot social report.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await manager.page.getByRole("button", { name: "Upload for review" }).click();
  const views = manager.page.getByLabel("Instagram Views value");
  await expect(views).toHaveValue("21700");
  await manager.page.waitForURL(/report=/);
  const reportUrl = new URL(manager.page.url());
  const id = reportUrl.searchParams.get("report");
  expect(id).toBeTruthy();
  const source = `/api/portal/clients/${manager.accountId}/social-reports/${id}/source`;
  // Draft: the client can't open it or its PDF.
  expect((await client.page.request.get(source)).status()).toBe(404);
  // Correct a misread value against the source page, then publish.
  await views.fill("21,800");
  await manager.page.getByRole("row", { name: /Instagram Views/ }).getByRole("button", { name: "Save" }).click();
  await expect(manager.page.getByRole("row", { name: /Instagram Views/ }).getByText("Extracted 21,700")).toBeVisible();
  await manager.page.getByRole("button", { name: "Publish to client" }).click();
  await expect(manager.page.getByText("Published. Your client can see these figures now.")).toBeVisible();
  await client.page.goto(reportUrl.pathname + reportUrl.search);
  await expect(client.page.getByRole("figure", { name: "Views by channel" }).getByText("21,800", { exact: true })).toBeVisible();
  await expect(client.page.getByText("Followers", { exact: true })).toHaveCount(0);
  await expect(client.page.getByRole("button", { name: "Publish to client" })).toHaveCount(0);
  expect((await client.page.request.get(source)).ok()).toBeTruthy();
  // Channel performance on Reports & Analytics reads the same published figure.
  await client.page.goto(`/w/${client.accountId}/reports?from=2026-09-01&to=2026-09-30`);
  await expect(client.page.getByRole("table", { name: "Channel performance" }).getByText("21,800", { exact: true })).toBeVisible();
  expect((await outsider.page.request.get(source)).status()).toBe(404);
  expect((await outsider.page.request.get(source.replace(manager.accountId, outsider.accountId))).status()).toBe(404);
});

test("campaign template, risk radar and 404 load at a phone width", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "a-approver", { viewport: { width: 390, height: 844 } });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/w/${accountId}/gantt`);
  // Live projects are the default; the template is a preview for a chosen month.
  await expect(page.getByRole("button", { name: "Live projects" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Monthly campaign template" }).click();
  await page.getByLabel("Campaign month").fill("2027-03");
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
