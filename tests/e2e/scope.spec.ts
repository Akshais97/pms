import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

type Line = { period: string; category: string; authorised: number; delivered: number; remaining: number };

for (const vp of [{ name: "desktop", width: 1440, height: 900 }, { name: "mobile", width: 390, height: 844 }]) {
  test(`scope bars show the ledger's delivered and remaining units (${vp.name})`, async ({ browser }) => {
    const { page, accountId } = await signIn(browser, "a-approver", { viewport: vp });
    await page.goto(`/w/${accountId}/scope`);
    const bars = page.getByRole("region", { name: /^Agreed work/ });
    await expect(bars).toBeVisible();
    const { lines } = (await (await page.request.get(`/api/portal/clients/${accountId}/scope`)).json()) as { lines: Line[] };
    expect(new Set(lines.map((l) => l.period)).size).toBe(1); // the fixture has one month
    for (const [label, key] of [["Delivered", "delivered"], ["Remaining", "remaining"]] as const) {
      await bars.getByRole("button", { name: label }).click();
      await expect(bars.getByRole("button", { name: label })).toHaveAttribute("aria-pressed", "true");
      await expect(bars.getByRole("listitem")).toHaveCount(lines.length);
      for (const l of lines) {
        const row = bars.getByRole("listitem").filter({ hasText: l.category.replace(/_/g, " ") });
        await expect(row).toContainText(`${l[key]} of ${l.authorised} ${key}`);
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await page.context().close();
  });
}
