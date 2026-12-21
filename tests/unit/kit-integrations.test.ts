import { existsSync, readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { describe, expect, test } from "vitest";
import { campaignPlan, WEEKDAYS } from "@/lib/shared/campaign-plan";
import { plan, toDay, toIso } from "@/components/gantt/schedule";
import { extractSocialPdf } from "@/lib/server/services/social-pdf";
import { socialInsights } from "@/lib/shared/social-report";

describe("recurring campaign", () => {
  test("reconciles the January–February 2027 planning demo and keeps rollout fixed", () => {
    const { steps, notes } = campaignPlan("2027-03", WEEKDAYS);
    expect(steps.map(step => toIso(step.ruleDate))).toEqual([
      "2027-01-22", "2027-02-03", "2027-02-05", "2027-02-19", "2027-02-23", "2027-02-26", "2027-02-27", "2027-03-01",
    ]);
    expect(steps.map(step => toIso(step.reconciledDate))).toEqual([
      "2027-01-22", "2027-02-03", "2027-02-05", "2027-02-19", "2027-02-23", "2027-02-26", "2027-02-26", "2027-03-01",
    ]);
    expect(steps.find(step => step.id === "production")?.days).toBe(10);
    expect(steps.find(step => step.id === "revisions")?.days).toBe(3);
    expect(notes.some(note => note.includes("same working day"))).toBe(true);
    const moved = plan(steps, { production: { days: 18 } }, WEEKDAYS);
    expect(moved.spans.revisions.end).toBeGreaterThan(toDay("2027-02-26"));
    expect(toIso(moved.spans.rollout.end)).toBe("2027-03-01");
    expect(toIso(plan(steps, {}, WEEKDAYS).spans.revisions.end)).toBe("2027-02-26");
  });

  test("counts holidays inside the production window", () => {
    const { steps } = campaignPlan("2027-03", { ...WEEKDAYS, holidays: [toDay("2027-02-12")] });
    expect(toIso(steps.find(step => step.id === "production")!.reconciledDate)).toBe("2027-02-22");
  });
});

describe("social PDF extraction", () => {
  test("keeps a reported zero and omits a missing metric", async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage();
    page.drawText("Instagram\nViews: 42\nInteractions: 0\nFollowers: unavailable", { x: 30, y: 700, lineHeight: 18 });
    const report = await extractSocialPdf(await pdf.save());
    expect(report.channels).toEqual([{ name: "Instagram", metrics: [
      { key: "views", label: "Views", value: 42, unit: "count", page: 1 },
      { key: "interactions", label: "Interactions", value: 0, unit: "count", page: 1 },
    ] }]);
    expect(report.layout).toEqual(["channels"]);
  });

  const sample = "crash.club - SM September 2026 (1).pdf";
  test.skipIf(!existsSync(sample))("matches September source metrics and creative pages", async () => {
    const report = await extractSocialPdf(readFileSync(sample));
    const metric = (channel: string, key: string) => report.channels.find(c => c.name === channel)?.metrics.find(m => m.key === key)?.value;
    expect(metric("Instagram", "views")).toBe(1_419_149);
    expect(metric("Instagram", "profileVisits")).toBe(1751);
    expect(metric("Instagram", "format:reels")).toBe(11167);
    expect(metric("Instagram", "followers")).toBeUndefined();
    expect(metric("Facebook", "paidViews")).toBe(1_062_816);
    expect(metric("Facebook", "organicViews")).toBe(4556);
    expect(report.creative).toHaveLength(6);
    expect(socialInsights(report).map(i => i.text).join(" ")).toContain("99.57%");
  }, 15_000);
});
