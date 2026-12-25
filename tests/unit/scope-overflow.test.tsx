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

test("over-delivery is shown as beyond scope from the real ledger, never hidden", () => {
  const over = records.map((line, index) => ({ ...line, delivered: [7, 6, 5][index] }));
  const html = renderToStaticMarkup(<ScopeSummary records={over} timezone="UTC" />);
  expect(html).toContain("18 of 15");
  for (const delivered of [7, 6, 5]) {
    expect(html).toContain(`>${delivered} of 5 delivered</span>`);
    expect(html).toContain(`data-label="Delivered">${delivered}</td>`);
  }
  expect(html).toContain("#change-requests");
  expect(html).not.toMatch(/sample|preview|\bdemo\b/i);
});

test("multiple months keep the month selector", () => {
  const months = [...records, ...records.map(line => ({ ...line, id: line.id + "-feb", period: "2027-02" }))];
  const html = renderToStaticMarkup(<ScopeSummary records={months} timezone="UTC" month="2027-01" />);
  expect(html).toContain('aria-label="Month"');
  expect(html).toContain("January 2027");
  expect(html).toContain("February 2027");
});

test("28 committed with 24 recorded deliveries shows 24 of 28, four remaining and 86% everywhere", () => {
  const february = [
    { category: "posts", original: 12, delivered: 10 },
    { category: "reels", original: 4, delivered: 3 },
    { category: "stories", original: 8, delivered: 7 },
    { category: "web banners", original: 4, delivered: 4 },
  ].map(line => ({ ...line, id: line.category, period: "2027-02", approvedExtras: 0 }));
  const html = renderToStaticMarkup(<ScopeSummary records={february} timezone="UTC" />);
  expect(html).toContain("24 of 28");
  const rows = html.split("<tbody>")[1].split("</tbody>")[0].split("</tr>");
  for (const [i, line] of february.entries()) {
    expect(rows[i]).toContain(`data-label="Delivered">${line.delivered}</td>`);
    expect(rows[i]).toContain(`data-label="Remaining">${line.original - line.delivered}</td>`);
  }
  expect(rows[0]).toContain('data-label="Original fulfilment">83%</td>');
});

test("zero commitment shows no percentage instead of 0% or 100%", () => {
  const none = [{ id: "x", category: "reels", period: "2027-03", original: 0, approvedExtras: 0, delivered: 0 }];
  const html = renderToStaticMarkup(<ScopeSummary records={none} timezone="UTC" />);
  expect(html).toContain("No contracted units");
  expect(html).toContain("No eligible items");
  expect(html).not.toMatch(/>0%<|>100%</);
});
