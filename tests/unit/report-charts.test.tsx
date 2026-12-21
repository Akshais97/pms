import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SocialCharts } from "@/app/w/[clientId]/social-report/SocialCharts";
import type { SocialMetric } from "@/lib/shared/social-report";

const metric = (key: string, value: number): SocialMetric => ({ key, label: key, value, unit: "count", page: 3 });
const render = (...metrics: SocialMetric[]) => renderToStaticMarkup(
  <SocialCharts channels={[{ name: "Facebook", metrics }]} source="/report.pdf" />,
);

describe("social report charts", () => {
  it("omits missing views and incomplete splits", () => {
    expect(render(metric("paidViews", 23))).toBe("");
  });
  it("shows reported zeros without inventing a paid share", () => {
    const html = render(metric("views", 0), metric("paidViews", 0), metric("organicViews", 0));
    expect(html).toContain("width:0%");
    expect(html).not.toContain("<svg");
    expect(html).toContain("No views reported");
  });
  it("uses the paid and organic subtotal and links the source", () => {
    const html = render(metric("views", 120), metric("paidViews", 75), metric("organicViews", 25));
    expect(html).toContain("75%");
    expect(html).toContain('href="/report.pdf#page=3"');
    expect(html).toContain('stroke-dasharray="75 100"');
  });
  it("uses one scale across platforms", () => {
    const html = renderToStaticMarkup(<SocialCharts channels={[
      { name: "Instagram", metrics: [metric("views", 20)] },
      { name: "Facebook", metrics: [metric("views", 80)] },
    ]} source="/report.pdf" />);
    expect(html).toContain("width:25%");
    expect(html).toContain("width:100%");
  });
});
