import "server-only";
import { isUuid, type AccessCtx } from "../access";
import { localDate } from "../calendar";
import { now } from "../clock";
import { invalid } from "../errors";
import { q } from "../db";
import { VISIBLE_PROJECT_SQL } from "../access";
import { Temporal } from "@js-temporal/polyfill";
import { collaborationReport } from "./collaboration";
import { monthRange, performance } from "./social-reports";

export type ReportFilters = { period: { from: Date; to: Date }; projectId?: string };

export function reportFilters(sp: URLSearchParams, zone = "UTC"): ReportFilters {
  const t = now();
  const boundary = (key: "from" | "to", fallback: Date) => {
    const value = sp.get(key);
    if (!value) return fallback;
    if (!/^\d{4}-\d\d-\d\d$/.test(value)) return new Date(value);
    try {
      const day = Temporal.PlainDate.from(value);
      if (key === "from") return new Date(day.toZonedDateTime(zone).epochMilliseconds);
      return new Date(day.add({ days: 1 }).toZonedDateTime(zone).epochMilliseconds - 1);
    } catch { throw invalid({ period: "Choose a valid date." }); }
  };
  const month = Temporal.Instant.fromEpochMilliseconds(t.getTime()).toZonedDateTimeISO(zone).with({ day: 1 }).startOfDay();
  const from = boundary("from", new Date(month.epochMilliseconds));
  const to = boundary("to", t);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw invalid({ period: "Choose a valid period." });
  if (to.getTime() - from.getTime() > 400 * 86400000) throw invalid({ period: "Choose a period of a year or less." });
  const p = sp.get("project");
  if (p && !isUuid(p)) throw invalid({ project: "Choose a valid project." });
  return { period: { from, to }, projectId: p || undefined };
}

/** Neutralise spreadsheet formulas and escape CSV. */
export function csvCell(v: unknown): string {
  let s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const pct = (r: { value: number } | null) => (r ? `${Math.round(r.value * 1000) / 10}%` : "No eligible items");

/** Same filter snapshot and allowlist as the page: summary metrics plus the decision rows behind them. */
export async function exportCsv(ctx: AccessCtx, f: ReportFilters) {
  const m = await collaborationReport(ctx, f);
  const rows: unknown[][] = [
    ["section", "metric", "value", "numerator", "denominator"],
    ...Object.entries({
      on_time_milestones: m.onTimeMilestones, original_adherence: m.originalAdherence,
      approval_turnaround: m.approvalTurnaround, feedback_within_sla: m.feedbackWithinSla,
      agency_delivery_adherence: m.agencyDelivery,
    }).map(([name, r]) => ["summary", name, pct(r), r?.numerator, r?.denominator]),
    ["summary", "completed_deliverables", m.completedDeliverables],
    ["summary", "client_dependencies_overdue", m.clientOverdue],
    ["summary", "agency_tasks_overdue", m.agencyOverdue],
    ...["client", "agency", "external"].map(side => ["summary", side + "_delay_hours", m.delayWorkingHoursBySide ? m.delayWorkingHoursBySide[side] ?? "None recorded" : "No calendar"]),
    ["summary", "progress", pct(m.progress), m.progress?.numerator ?? "", m.progress?.denominator ?? ""],
    ["summary", "pending_reviews", m.pendingReviews, "", ""],
    ["summary", "revision_rounds", m.revisionRounds, "", ""],
    ["summary", "first_pass_approval", pct(m.firstPassApproval), m.firstPassApproval?.numerator ?? "", m.firstPassApproval?.denominator ?? ""],
    ["summary", "on_time_inputs", pct(m.onTimeInputs), m.onTimeInputs?.numerator ?? "", m.onTimeInputs?.denominator ?? ""],
    ["summary", "mean_approval_hours", m.meanApprovalHours ? m.meanApprovalHours.value.toFixed(1) : "No eligible items", "", m.meanApprovalHours?.sample ?? ""],
    [],
    ["decision_id", "deliverable", "version", "outcome", "decided_at", "decided_by", "project"],
  ];
  const decisions = await q(
    `select x.id, d.title, v.seq, x.outcome, x.decided_at, u.display_name, p.name
       from portal.decisions x join portal.versions v on v.id=x.version_id join portal.deliverables d on d.id=x.deliverable_id
       join portal.projects p on p.id=d.project_id join portal.users u on u.id=x.decided_by
      where ${VISIBLE_PROJECT_SQL} and ($4::uuid is null or p.id=$4) and x.decided_at between $5 and $6 order by x.decided_at`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, f.projectId ?? null, f.period.from, f.period.to],
  );
  for (const d of decisions) rows.push([d.id, d.title, `V${d.seq}`, d.outcome, d.decided_at, d.display_name, d.name]);
  // Channel performance: the published report figures for the months in this period (same query as the page and assistant).
  const months = monthRange(f.period.from, f.period.to, ctx.timezone);
  const perf = await performance(ctx, months.from, months.to);
  rows.push([], ["performance_period", "platform", "metric", "value", "unit", "previous_period", "previous_value", "source_page", "report_id"]);
  if (!perf.latest) rows.push([`${months.from}..${months.to}`, "", "No published performance report", "", "", "", "", "", ""]);
  for (const m of perf.months.flatMap((x) => x.metrics)) {
    const cmp = m.period === perf.latest ? perf.comparison.find((c) => c.platform === m.platform && c.key === m.key) : undefined;
    rows.push([m.period, m.platform, m.label, m.value, m.unit, cmp?.previousPeriod ?? "", cmp?.previous ?? "", m.page ?? "", m.reportId]);
  }
  const csv = rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="report-${localDate(f.period.from, ctx.timezone)}.csv"`, "Cache-Control": "no-store" } });
}
