import { expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ScopeSummary } from "@/components/scope/ScopeSummary";

const records = ["Posts", "Reels", "Stories"].map(category => ({
  id: category, category, period: "2027-01", original: 4, approvedExtras: 1, delivered: 1, pending: 2,
}));

test("scope visual defaults to actual deliveries and respects approved extras", () => {
  const html = renderToStaticMarkup(<ScopeSummary records={records} timezone="UTC" />);
  expect(html).toContain("Everything is within scope");
  expect(html).toContain("4 left");
  expect(html).toContain("1 of 5 delivered");
  expect(html).toContain('data-label="Delivered">1</td>');
  expect(html).toContain("3 of 15");
  expect(html).not.toContain("Sample deliveries");
});

test("the preview shows three extra units without linking real quotes or modifying the ledger", () => {
  const html = renderToStaticMarkup(<ScopeSummary previewOverflow records={records} timezone="UTC" />);
  expect(html).toContain("18 of 15");
  expect(html).toContain("Delivery by category");
  expect(html).not.toMatch(/scope overflow|\bdemo\b/i);
  for (const [index, delivered] of [7, 6, 5].entries()) {
    expect(html).toContain(`>${delivered} of 5 delivered</span>`);
    expect(html).toContain(`data-label="Delivered">${delivered}</td>`);
    expect(html).toContain(`<b>${delivered}</b> <span>of 5</span>`);
    if (index < 2) expect(html).toContain(`${2 - index} beyond the agreement`);
  }
  expect(html).not.toMatch(/sample deliveries|show (live|sample) numbers|so-controls/i);
  expect(html).toContain("2 units beyond scope");
  expect(html).not.toContain("#change-requests");
  expect(records.map(line => line.delivered)).toEqual([1, 1, 1]);
});

test("multiple months keep the month selector without the delivery source controls", () => {
  const months = [...records, ...records.map(line => ({ ...line, id: line.id + "-feb", period: "2027-02" }))];
  const html = renderToStaticMarkup(<ScopeSummary previewOverflow records={months} timezone="UTC" />);
  expect(html).toContain('aria-label="Month"');
  expect(html).toContain("January 2027");
  expect(html).toContain("February 2027");
  expect(html).not.toMatch(/sample deliveries|show (live|sample) numbers/i);
});

test("February shows four outstanding items across the sample bars, table and category chart only", () => {
  const february = [
    { category: "posts", original: 12 },
    { category: "reels", original: 4 },
    { category: "stories", original: 8 },
    { category: "web banners", original: 4 },
  ].map(line => ({ ...line, id: line.category, period: "2027-02", approvedExtras: 0, delivered: 1 }));
  const html = renderToStaticMarkup(<ScopeSummary previewOverflow records={february} timezone="UTC" />);
  expect(html).toContain("24 of 28");
  const rows = html.split("<tbody>")[1].split("</tbody>")[0].split("</tr>");
  for (const [i, delivered] of [10, 3, 7, 4].entries()) {
    const { original } = february[i];
    expect(html).toContain(`>${delivered} of ${original} delivered</span>`);
    expect(rows[i]).toContain(`data-label="Delivered">${delivered}</td>`);
    expect(rows[i]).toContain(`data-label="Remaining">${original - delivered}</td>`);
    expect(html).toContain(`<b>${delivered}</b> <span>of ${original}</span>`);
  }
  const live = renderToStaticMarkup(<ScopeSummary records={february} timezone="UTC" />);
  expect(live).toContain("4 of 28");
});
