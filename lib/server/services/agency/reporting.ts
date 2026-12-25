import "server-only";
import { Temporal } from "@js-temporal/polyfill";
import { one, q } from "../../db";
import { now } from "../../clock";
import { conflict, invalid } from "../../errors";
import { requirePM, type AccessCtx } from "../../access";
import { scopeIds, type AgencyCtx } from "../../agency";
import { lockRevision, runCommand } from "../../commands";
import { metrics } from "../workspace";
import { publishReport } from "../collab";
import { lostMinutes } from "./delays";
import { calendarOf } from "./sla";
import { clientList } from "./common";
import { delayKind, type DelayKind } from "@/lib/shared/delays";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export type Highlight = { label: string; value: string };

function span(period: string, zone: string) {
  const m = Temporal.PlainYearMonth.from(period);
  const at = (x: Temporal.PlainYearMonth) => new Date(x.toPlainDate({ day: 1 }).toZonedDateTime({ timeZone: zone }).epochMilliseconds);
  return { from: at(m), to: at(m.add({ months: 1 })) };
}

/** Delays by side per client for one month, next to how each side kept its own deadlines. */
export async function delaysBySide(a: AgencyCtx, period: string, clientId?: string | null) {
  if (!MONTH.test(period)) throw invalid({ period: "Choose a month." });
  const at = now();
  const accounts = a.accounts.filter((x) => scopeIds(a, clientId).includes(x.accountId));
  const clients = await Promise.all(accounts.map(async (ctx) => {
    const { from, to } = span(period, ctx.timezone);
    const [cal, rows, kept] = await Promise.all([
      calendarOf(ctx.accountId),
      q<{ side: string; opened_at: Date; resolved_at: Date | null; episode_key: string; disputed: boolean }>(
        `select side, opened_at, resolved_at, episode_key, (disputed_at is not null and dispute_closed_at is null) disputed from portal.blockers
          where account_id=$1 and voided_at is null and opened_at < $3 and opened_at <= $4 and coalesce(resolved_at, $4) >= $2`, [ctx.accountId, from, to, at]),
      one<{ briefs: number; briefs_ok: number; reviews: number; reviews_ok: number; intake: number; intake_ok: number; fixes: number; fixes_ok: number }>(
        // Each side is measured only on deadlines that have passed or been met.
        `select (select count(*)::int from portal.briefs where account_id=$1 and closed_at is null and due_at >= $2 and due_at < least($3::timestamptz,$4::timestamptz)) briefs,
                (select count(*)::int from portal.briefs where account_id=$1 and closed_at is null and due_at >= $2 and due_at < least($3::timestamptz,$4::timestamptz) and complete_receipt_at <= due_at) briefs_ok,
                (select count(*)::int from portal.versions v join portal.deliverables d on d.id=v.deliverable_id where d.account_id=$1 and v.review_due_at >= $2 and v.review_due_at < least($3::timestamptz,$4::timestamptz) and v.status <> 'superseded') reviews,
                (select count(*)::int from portal.versions v join portal.deliverables d on d.id=v.deliverable_id join portal.decisions x on x.version_id=v.id where d.account_id=$1 and v.review_due_at >= $2 and v.review_due_at < least($3::timestamptz,$4::timestamptz) and v.status <> 'superseded' and x.decided_at <= v.review_due_at) reviews_ok,
                (select count(*)::int from portal.brief_submissions s join portal.briefs b on b.id=s.brief_id where b.account_id=$1 and b.closed_at is null and s.review_due_at >= $2 and s.review_due_at < least($3::timestamptz,$4::timestamptz)) intake,
                (select count(*)::int from portal.brief_submissions s join portal.briefs b on b.id=s.brief_id where b.account_id=$1 and b.closed_at is null and s.review_due_at >= $2 and s.review_due_at < least($3::timestamptz,$4::timestamptz)
                    and exists (select 1 from portal.brief_reviews r where r.submission_id=s.id and r.decided_at <= s.review_due_at)) intake_ok,
                (select count(*)::int from portal.decisions x join portal.deliverables d on d.id=x.deliverable_id where d.account_id=$1 and x.revision_due_at >= $2 and x.revision_due_at < least($3::timestamptz,$4::timestamptz)) fixes,
                (select count(*)::int from portal.decisions x join portal.deliverables d on d.id=x.deliverable_id where d.account_id=$1 and x.revision_due_at >= $2 and x.revision_due_at < least($3::timestamptz,$4::timestamptz)
                    and exists (select 1 from portal.versions v where v.deliverable_id=d.id and v.published_at > x.decided_at and v.published_at <= x.revision_due_at)) fixes_ok`,
        [ctx.accountId, from, to, at]),
    ]);
    const kinds: Partial<Record<DelayKind, number>> = {};
    for (const r of rows) kinds[delayKind(r.episode_key)] = (kinds[delayKind(r.episode_key)] ?? 0) + 1;
    const count = (side: string) => rows.filter((r) => r.side === side).length;
    return {
      id: ctx.accountId, name: ctx.accountName, hasCalendar: !!cal,
      minutes: cal ? lostMinutes(rows, cal, from, to, at) : null, delays: { client: count("client"), agency: count("agency"), external: count("external") }, open: rows.filter((r) => !r.resolved_at).length, disputed: rows.filter((r) => r.disputed).length, kinds,
      kept: { briefs: [kept!.briefs_ok, kept!.briefs], reviews: [kept!.reviews_ok, kept!.reviews], intake: [kept!.intake_ok, kept!.intake], fixes: [kept!.fixes_ok, kept!.fixes] } as Record<"briefs" | "reviews" | "intake" | "fixes", [number, number]>,
    };
  }));
  return { period, clients };
}

type Draft = { id: string; account_id: string; period: string; title: string; summary: string; highlights: Highlight[]; file_id: string | null; filename: string | null; data_as_of: string | null; revision: number; updated_at: Date; updated_by: string };
export async function reporting(a: AgencyCtx, period: string, clientId?: string | null) {
  const ids = scopeIds(a, clientId);
  const delays = await delaysBySide(a, period, clientId);
  const [drafts, published, social] = await Promise.all([
    q<Draft>(`select d.id, d.account_id, d.period, d.title, d.summary, d.highlights, d.file_id, f.filename, d.data_as_of::text, d.revision, d.updated_at, u.display_name updated_by
        from portal.report_drafts d join portal.users u on u.id=d.updated_by left join portal.files f on f.id=d.file_id where d.account_id = any($1::uuid[]) and d.published_report_id is null and d.discarded_at is null order by d.updated_at desc`, [ids]),
    q<{ id: string; account_id: string; period: string; title: string; summary: string; published_at: Date; by: string }>(`select r.id, r.account_id, r.period, r.title, r.summary, r.published_at, u.display_name "by" from portal.published_reports r join portal.users u on u.id=r.published_by where r.account_id = any($1::uuid[]) order by r.published_at desc limit 400`, [ids]),
    q<{ account_id: string; status: string; n: number }>(`select account_id, status, count(*)::int n from portal.social_reports where account_id = any($1::uuid[]) and status in ('draft','failed','processing') group by 1, 2`, [ids]),
  ]);
  const zone = a.accounts[0]?.timezone ?? "UTC";
  return { asOf: now().toISOString(), today: Temporal.Instant.fromEpochMilliseconds(now().getTime()).toZonedDateTimeISO(zone).toPlainDate().toString(), period, clients: clientList(a), drafts, published, social, delays: delays.clients };
}

/** Figures the portal already knows for the month. Anything without data is left out rather than shown as zero. */
export async function reportFacts(ctx: AccessCtx, period: string): Promise<Highlight[]> {
  requirePM(ctx);
  if (!MONTH.test(period)) throw invalid({ period: "Choose a month." });
  const m = await metrics(ctx, span(period, ctx.timezone));
  const scope = await one<{ contracted: number; delivered: number; lines: number }>(
    `select count(*)::int lines, coalesce(sum(sl.original_units + coalesce((select sum(units) from portal.change_requests cr where cr.scope_line_id=sl.id and cr.status='approved'),0)),0)::int contracted,
            coalesce(sum((select count(*) from portal.deliveries dv where dv.scope_line_id=sl.id)),0)::int delivered from portal.scope_lines sl where sl.account_id=$1 and sl.period=$2`, [ctx.accountId, period]);
  const pct = (x: { value: number; numerator: number; denominator: number } | null, label: string): Highlight[] => (x ? [{ label, value: `${Math.round(x.value * 100)}% (${x.numerator} of ${x.denominator})` }] : []);
  return [
    ...(scope?.lines ? [{ label: "Delivered against scope", value: `${scope.delivered} of ${scope.contracted}` }] : []),
    ...pct(m.firstPassApproval, "Approved first time"), ...pct(m.onTimeInputs, "Briefs received on time"),
    ...(m.meanApprovalHours ? [{ label: "Average time to a decision", value: `${Math.round(m.meanApprovalHours.value * 10) / 10} hours` }] : []),
    ...(m.completedInPeriod ? [{ label: "Tasks finished", value: String(m.completedInPeriod) }] : []),
  ];
}

export async function saveReportDraft(ctx: AccessCtx, input: { requestId: string; id?: string; expectedRevision?: number; period: string; title: string; summary: string; highlights: Highlight[]; dataAsOf?: string | null; fileId?: string | null }) {
  requirePM(ctx);
  if (!MONTH.test(input.period)) throw invalid({ period: "Choose the month this report covers." });
  return runCommand(ctx, "report.draft", input.requestId, input, async (c) => {
    if (input.fileId && !(await c.query(`select 1 from portal.files where id=$1 and account_id=$2 and state='clean'`, [input.fileId, ctx.accountId])).rowCount) throw invalid({ fileId: "Upload the file again." });
    const values = [input.period, input.title.trim(), input.summary.trim(), JSON.stringify(input.highlights.slice(0, 8)), input.fileId ?? null, input.dataAsOf || null, ctx.user.id, now()];
    if (input.id) {
      const own = await c.query(`select 1 from portal.report_drafts where id=$1 and account_id=$2 and published_report_id is null and discarded_at is null`, [input.id, ctx.accountId]);
      if (!own.rowCount) throw conflict("This draft was published or discarded. Reload to see the latest.");
      const revision = await lockRevision(c, "portal.report_drafts", input.id, input.expectedRevision);
      await c.query(`update portal.report_drafts set period=$2, title=$3, summary=$4, highlights=$5, file_id=$6, data_as_of=$7, updated_by=$8, updated_at=$9 where id=$1`, [input.id, ...values]);
      return { id: input.id, revision };
    }
    if ((await c.query(`select 1 from portal.report_drafts where account_id=$1 and period=$2 and published_report_id is null and discarded_at is null`, [ctx.accountId, input.period])).rowCount) throw conflict("There is already a draft for this month. Open that one.");
    const r = await c.query<{ id: string; revision: number }>(`insert into portal.report_drafts(tenant_id, account_id, period, title, summary, highlights, file_id, data_as_of, created_by, updated_by, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10) returning id, revision`, [ctx.tenantId, ctx.accountId, ...values]);
    return { id: r.rows[0].id, revision: r.rows[0].revision };
  });
}

/** Publish exactly the saved draft. The client sees nothing before this. */
export async function publishReportDraft(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number }) {
  requirePM(ctx);
  const d = await one<Draft & { published_report_id: string | null }>(`select id, period, title, summary, highlights, file_id, data_as_of::text, revision, published_report_id from portal.report_drafts where id=$1 and account_id=$2 and discarded_at is null`, [id, ctx.accountId]);
  if (!d) throw conflict("This draft no longer exists.");
  if (d.published_report_id) return { id: d.published_report_id };
  if (d.revision !== input.expectedRevision) throw conflict("This draft changed since you opened it. Reload and check it before publishing.");
  if (!d.title.trim()) throw invalid({ title: "Give the report a title." });
  if (!d.data_as_of) throw invalid({ dataAsOf: "Say which day the figures go up to." });
  // One draft can only ever produce one report: the request ID comes from the draft itself.
  const r = await publishReport(ctx, { requestId: `draft-${d.id}`, period: d.period, title: d.title, summary: d.summary, highlights: d.highlights, fileId: d.file_id, dataAsOf: d.data_as_of });
  await q(`update portal.report_drafts set published_report_id=$2 where id=$1`, [d.id, r.id]);
  return { id: r.id };
}

export async function discardReportDraft(ctx: AccessCtx, id: string, input: { requestId: string }) {
  requirePM(ctx);
  return runCommand(ctx, "report.discard", input.requestId, { id }, async (c) => {
    const r = await c.query(`update portal.report_drafts set discarded_at=$3 where id=$1 and account_id=$2 and published_report_id is null and discarded_at is null`, [id, ctx.accountId, now()]);
    if (!r.rowCount) throw conflict("This draft was already published or discarded.");
    return { id };
  });
}
