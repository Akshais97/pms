import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { accountRoute } from "@/lib/server/http";
import { localDate } from "@/lib/server/calendar";
import { collaborationReport } from "@/lib/server/services/collaboration";
import { reportFilters } from "@/lib/server/services/reports";
import { delay, deliverySummary, percent, scorecard } from "@/lib/shared/scorecard";

export const GET = accountRoute(async (req, ctx) => {
  const f = reportFilters(req.nextUrl.searchParams, ctx.timezone);
  const m = await collaborationReport(ctx, f);
  const from = localDate(f.period.from, ctx.timezone);
  const to = localDate(f.period.to, ctx.timezone);
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(.09, .09, .09);
  const accent = rgb(.67, .07, .33);
  const muted = rgb(.36, .36, .36);
  const ratio = (r: typeof m.progress) => r ? `${percent(r)}  (${r.numerator}/${r.denominator})` : percent(r);
  const text = (value: string, y: number, size = 11, font = regular, color = ink, right = false) => {
    page.drawText(value, { x: right ? 552 - font.widthOfTextAtSize(value, size) : 43, y, size, font, color });
  };
  pdf.setTitle("Reports & collaboration");
  text("Reports & collaboration", 779, 26, bold);
  text(from + "  to  " + to, 751, 12, regular, accent);
  const supported = new Set(regular.getCharacterSet());
  const scope = ctx.accountName + " / " + (m.project || "All projects");
  const safe = Array.from(scope, c => supported.has(c.codePointAt(0)!) ? c : "?").join("");
  text(safe.length > 72 ? safe.slice(0, 69) + "..." : safe, 729, 10, regular, muted);
  let y = 695;
  function group(title: string, rows: string[][]) {
    text(title, y, 14, bold, accent);
    y -= 24;
    for (const [name, value] of rows) {
      text(name, y);
      text(value, y, 11, bold, ink, true);
      page.drawLine({ start: { x: 43, y: y - 7 }, end: { x: 552, y: y - 7 }, thickness: .5, color: rgb(.86,.86,.86) });
      y -= 23;
    }
    y -= 12;
  }
  group("Milestones and delays", [
    ["On-time milestones", ratio(m.onTimeMilestones)],
    ["Original deadline adherence", ratio(m.originalAdherence)],
    ["Average approval time", m.meanApprovalHours ? m.meanApprovalHours.value.toFixed(1) + " h (n=" + m.meanApprovalHours.sample + ")" : "No eligible items"],
    ...["client", "agency", "external"].map(side => [side[0].toUpperCase() + side.slice(1) + " delay (working hours)", delay(m, side)]),
  ]);
  group("Collaboration scorecard", scorecard(m).map(({ label, rate }) => [label, ratio(rate)]));
  group("Delivery summary", [
    ...deliverySummary(m).map(({ label, value }) => [label, String(value)]),
    ["Progress", ratio(m.progress)], ["First-pass approval", ratio(m.firstPassApproval)],
    ["Revision rounds", String(m.revisionRounds)], ["Pending reviews", String(m.pendingReviews)],
  ]);
  text("Source  /  Portal records as of " + m.asOf, 65, 9, regular, muted);
  text("Rates include elapsed deadlines only. The collaboration index requires approved weights.", 49, 9, regular, muted);
  return new Response(new Uint8Array(await pdf.save()), { headers: {
    "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="report-${from}-${to}.pdf"`,
    "Cache-Control": "private, no-store",
  } });
});
