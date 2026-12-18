import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { signIn } from "./helpers";

test("briefs open from the menu, reload and list projects for a new request", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "a-approver");
  try {
    const nav = page.getByRole("navigation", { name: "Main" });
    await nav.getByRole("button", { name: "Approvals" }).click();
    await nav.getByRole("link", { name: "Briefs & Requests" }).click();
    await expect(page).toHaveURL(`/w/${accountId}/briefs`);
    await expect(page.locator("main tbody tr").first()).toBeVisible();
    await page.reload();
    await expect(page.locator("main tbody tr").first()).toBeVisible();
    await page.getByRole("button", { name: "New one-off request" }).click();
    await expect(page.getByRole("combobox", { name: "Project" }).locator("option").nth(1)).toBeAttached();
    await expect(page.getByRole("button", { name: "Start request" })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: /couldn.t load/ })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});

test("collaboration metrics, filters and downloads use the same project", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "a-approver");
  try {
    const nav = page.getByRole("navigation", { name: "Main" });
    await nav.getByRole("button", { name: "Insights" }).click();
    await nav.getByRole("link", { name: "Reports & Collaboration" }).click();
    await expect(page.getByRole("heading", { name: "Collaboration scorecard" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Delivery summary" })).toBeVisible();
    const picker = page.getByRole("combobox", { name: "Project" });
    const [id] = await picker.selectOption({ index: 1 });
    const pdf = page.getByRole("link", { name: /Download monthly report/ });
    await expect(pdf).toHaveAttribute("href", new RegExp("project=" + id));
    const csv = await page.getByRole("link", { name: "Export CSV" }).getAttribute("href");
    expect(csv).toContain("project=" + id);
    const [download, exported, scoped] = await Promise.all([
      page.request.get((await pdf.getAttribute("href"))!),
      page.request.get(csv!),
      page.request.get(csv!.replace("/export?", "?")),
    ]);
    expect(download.headers()["content-type"]).toContain("application/pdf");
    expect((await PDFDocument.load(await download.body())).getPageCount()).toBe(1);
    const data = await scoped.json();
    const rows = await exported.text();
    expect(rows).toContain("completed_deliverables," + data.completedDeliverables);
    expect(rows).toContain("feedback_within_sla,");
    expect(data.project).toBe(await picker.locator("option:checked").textContent());
    const invalid = await page.request.get(`/api/portal/clients/${accountId}/reports/pdf?project=00000000-0000-4000-8000-000000000000`);
    expect(invalid.status()).toBe(404);
  } finally {
    await page.context().close();
  }
});
