import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("overview aligns the metric values, project counts and actions across breakpoints", async ({ browser }) => {
  const { page, accountId } = await signIn(browser, "a-approver");
  try {
    const base = `/w/${accountId}`;
    const action = "Approve or request changes";
    const blockerUrl = base + "/timeline?project=00000000-0000-4000-8000-000000000001&blocker=00000000-0000-4000-8000-000000000002#blocker-00000000-0000-4000-8000-000000000002";
    await page.route(`**/api/portal/clients/${accountId}/overview`, async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      data.actions = [{
        kind: "review", id: "preview", title: "Review V1: " + "Campaign".repeat(10),
        project: "February campaign", owner: "You", consequence: "Production is waiting.",
        overdue: true, dueAt: data.asOf, nextAction: action, link: base + "/approvals",
      }];
      data.blockers = [{ id: "00000000-0000-4000-8000-000000000002", cause: "Waiting on images", next_action: "Send images",
        side: "client", due_at: data.asOf, project: "February campaign", link: blockerUrl }];
      await route.fulfill({ response, json: data });
    });
    await page.reload();
    const review = page.getByRole("link", { name: action });
    await expect(review).toBeVisible();
    await expect(page.getByRole("link", { name: /Waiting on images/ })).toHaveAttribute("href", blockerUrl);
    await review.hover();
    await expect(page.locator("html")).toHaveAttribute("data-hand", "point");
    await page.emulateMedia({ reducedMotion: "reduce" });
    const project = page.locator('section[aria-labelledby="pj"] a[href*="/projects/"]').first();
    await expect(project).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const [width, columns] of [[1440, 6], [1161, 6], [820, 3], [581, 3], [390, 2], [320, 2]]) {
      await page.setViewportSize({ width, height: 844 });
      const positions = await page.locator(".metrics dd:first-of-type").evaluateAll((values) =>
        values.map((v) => Math.round(v.getBoundingClientRect().top))
      );
      expect(positions).toHaveLength(6);
      for (let i = 0; i < positions.length; i += columns) {
        expect(new Set(positions.slice(i, i + columns)).size).toBe(1);
      }
      const counts = await project.locator(":scope > span").evaluateAll((spans) =>
        spans.slice(2).map((el) => ({ y: el.getBoundingClientRect().top, height: el.clientHeight }))
      );
      expect(counts).toHaveLength(2);
      expect(counts[0].y).toBe(counts[1].y);
      expect(counts[0].height).toBeLessThan(30);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const button = await review.boundingBox();
      expect(button?.height).toBeGreaterThanOrEqual(44);
    }
    await review.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(base + "/approvals");
    await page.goBack();
    await page.getByRole("link", { name: "All pending actions" }).click();
    await expect(page).toHaveURL(base + "/inbox?tab=actions");
  } finally {
    // Coming back refreshes the overview quietly; that request may still be running here.
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.context().close();
  }
});
