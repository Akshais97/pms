import "server-only";
import type { PoolClient } from "pg";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { SocialChannel, SocialReport } from "@/lib/shared/social-report";
import { METRIC_LABELS, compareMetrics, monthsBetween, needsReview, previousWindow, type DraftMetric, type MetricRow, type PublishedMetric } from "@/lib/shared/report-metrics";
import { isUuid, requireAgency, requirePM, type AccessCtx } from "../access";
import { lockRevision, runCommand } from "../commands";
import { one, q, tx } from "../db";
import { now } from "../clock";
import { conflict, invalid, notFound } from "../errors";
import { accountPMs, logActivity, queueNotice } from "../notify";
import { cleanKeyFor, putQuarantine, promote, quarantineKey, readObject } from "../storage";
import { extractSocialPdf } from "./social-pdf";
import { aiExtract, aiExtractionConfigured, aiExtractorName, mergeMetrics, parserMetrics, periodFromText, type Extractor } from "./report-extract";

/**
 * Performance reports: upload a PDF → extraction draft → agency review and correction → PM publishes.
 * Clients see published revisions only, plus their own uploads while they are being reviewed.
 * The published revision's metric rows are the one performance dataset (viewer, charts, CSV, assistant).
 */
export const REPORT_MAX_BYTES = 20 * 1024 * 1024;
export const REPORT_MAX_PAGES = 60;
const TEXT_EXTRACTOR = "pdf-text-v1";

type ReportRow = {
  id: string; file_id: string; filename: string; status: string; period: string | null; revision: number; analysis: SocialReport;
  created_by: string; creator: string; created_at: Date; published_at: Date | null; publisher: string | null; replaces_id: string | null;
  extractor: string | null; error_category: string | null; attempts: number; updated_at: Date;
};

const REPORT_SQL = `select r.id, r.file_id, f.filename, r.status, r.period, r.revision, r.analysis, r.created_by, cu.display_name creator, r.created_at,
    r.published_at, pu.display_name publisher, r.replaces_id, r.extractor, r.error_category, r.attempts, r.updated_at
  from portal.social_reports r join portal.files f on f.id = r.file_id
  join portal.users cu on cu.id = r.created_by left join portal.users pu on pu.id = r.published_by`;

/** Client visibility: published revisions, plus reports the client uploaded themselves (never replaced or unpublished ones). */
const visibleSql = (alias = "r") => `(${"$3"}::boolean or ${alias}.status = 'published' or (${alias}.created_by = $4 and ${alias}.status in ('processing','draft','failed')))`;

async function metricRows(reportIds: string[]) {
  if (!reportIds.length) return [];
  return q<{ report_id: string; id: string; platform: string; metric_key: string; label: string; value: string | null; unit: "count" | "percent"; page: number | null; status: DraftMetric["status"]; source: DraftMetric["source"]; extracted_value: string | null; note: string }>(
    `select report_id, id, platform, metric_key, label, value, unit, page, status, source, extracted_value, note
       from portal.report_metrics where report_id = any($1::uuid[]) order by platform, metric_key`,
    [reportIds],
  );
}

const num = (v: string | null) => (v == null ? null : Number(v));

function shape(ctx: AccessCtx, r: ReportRow, rows: Awaited<ReturnType<typeof metricRows>>) {
  const metrics: MetricRow[] = rows.filter(m => m.report_id === r.id).map(m => ({
    id: m.id, platform: m.platform, key: m.metric_key, label: m.label, value: num(m.value), unit: m.unit, page: m.page,
    status: m.status, source: m.source, extractedValue: num(m.extracted_value), note: m.note,
  }));
  // The viewer and charts read channels built from the stored rows, so corrections show everywhere.
  const channels = new Map<string, SocialChannel>();
  for (const m of metrics) {
    if (m.value == null) continue;
    const c = channels.get(m.platform) ?? { name: m.platform, metrics: [] };
    c.metrics.push({ key: m.key, label: m.label, value: m.value, unit: m.unit, page: m.page ?? 1 });
    channels.set(m.platform, c);
  }
  const analysis = r.analysis ?? { channels: [], creative: [], layout: [] };
  const layout = analysis.layout?.length ? analysis.layout : [...(channels.size ? ["channels" as const] : [])];
  const report: SocialReport = { period: analysis.period, channels: [...channels.values()], creative: analysis.creative ?? [], layout };
  return {
    id: r.id, filename: r.filename, createdAt: r.created_at.toISOString(), status: r.status, period: r.period, revision: r.revision,
    creator: r.creator, publishedAt: r.published_at?.toISOString() ?? null, publisher: r.publisher, replacesId: r.replaces_id,
    // Extractor identity is for agency reviewers; clients see the published values only.
    extractor: ctx.isAgency ? r.extractor : null, problem: r.error_category, mine: r.created_by === ctx.user.id,
    pendingReview: metrics.filter(needsReview).length,
    report, metrics: ctx.isAgency || r.status !== "published" ? metrics : metrics.filter(m => m.value != null),
  };
}

export async function listSocialReports(ctx: AccessCtx) {
  const rows = await q<ReportRow>(
    `${REPORT_SQL} where r.tenant_id = $1 and r.account_id = $2 and ${visibleSql()} and ($3::boolean or r.status <> 'replaced')
      order by r.period desc nulls last, r.created_at desc limit 60`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, ctx.user.id],
  );
  const metrics = await metricRows(rows.map(r => r.id));
  return { canUpload: true, canEdit: ctx.isAgency, canPublish: ctx.isPM, aiExtraction: aiExtractionConfigured(), items: rows.map(r => shape(ctx, r, metrics)) };
}

async function loadReport(ctx: AccessCtx, id: string, db?: PoolClient) {
  if (!isUuid(id)) throw notFound();
  const r = await one<ReportRow & { storage_key: string }>(
    `${REPORT_SQL.replace("select r.id,", "select f.storage_key, r.id,")} where r.id = $5 and r.tenant_id = $1 and r.account_id = $2 and ${visibleSql()}`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, ctx.user.id, id], db,
  );
  if (!r) throw notFound();
  return r;
}

export async function getSocialReport(ctx: AccessCtx, id: string) {
  const r = await loadReport(ctx, id);
  return shape(ctx, r, await metricRows([r.id]));
}

/* ------------------------------------------------------------------ upload and extraction */

/** Upload a report PDF for review. Anyone on the account may submit one; it starts as a private draft. */
export async function submitReport(ctx: AccessCtx, input: { fileId: string; requestId: string }, deps: { extractor?: Extractor } = {}) {
  if (!isUuid(input.fileId)) throw notFound();
  const file = await one<{ id: string; bytes: number }>(
    `select id, bytes from portal.files where id=$1 and tenant_id=$2 and account_id=$3 and owner_user_id=$4
       and state='clean' and purpose='reference' and verified_mime='application/pdf'`,
    [input.fileId, ctx.tenantId, ctx.accountId, ctx.user.id],
  );
  if (!file) throw notFound();
  if (file.bytes > REPORT_MAX_BYTES) throw invalid({ file: "Upload a PDF under 20 MB." });
  const created = await runCommand(ctx, "report.submit", input.requestId, input, async (c) => {
    const existing = await c.query<{ id: string }>(`select id from portal.social_reports where file_id=$1`, [file.id]);
    if (existing.rows[0]) return { id: existing.rows[0].id };
    const r = await c.query<{ id: string }>(
      `insert into portal.social_reports(tenant_id, account_id, file_id, analysis, created_by, status) values ($1,$2,$3,$4,$5,'processing') returning id`,
      [ctx.tenantId, ctx.accountId, file.id, JSON.stringify({ channels: [], creative: [], layout: [] }), ctx.user.id],
    );
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: null, actorId: ctx.user.id, kind: "report.submitted", subjectKind: "social_report", subjectId: r.rows[0].id, summary: `${ctx.user.displayName} uploaded a performance report for review`, clientVisible: false });
    if (!ctx.isAgency) {
      await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: await accountPMs(c, ctx.accountId, ctx.tenantId), kind: "report.submitted", title: "Report uploaded for review", body: `${ctx.user.displayName} uploaded a performance report. Review the extracted figures before publishing.`, link: `/w/${ctx.accountId}/social-report?report=${r.rows[0].id}`, eventKey: `social-report:${r.rows[0].id}:submitted` });
    }
    return { id: r.rows[0].id };
  });
  // A repeated submission returns the existing report; a failed one waits for an explicit retry.
  await extractReport(created.id, { ...deps, only: "processing" });
  return getSocialReport(ctx, created.id);
}

async function pageCount(bytes: Uint8Array) {
  const loading = getDocument({ data: Uint8Array.from(bytes), useSystemFonts: true, disableFontFace: true });
  try { return (await loading.promise).numPages; } finally { await loading.destroy(); }
}

/**
 * Extract one report. Safe to retry: only a report still in processing or failed is claimed, and its
 * extracted rows are replaced as a set. Manual rows stay. Never logs contents.
 */
export async function extractReport(id: string, deps: { extractor?: Extractor; only?: "processing"; reset?: boolean } = {}) {
  const claim = await one<{ id: string; storage_key: string; tenant_id: string; account_id: string }>(
    `update portal.social_reports r set status='processing', attempts = case when $3 then 1 else r.attempts + 1 end, updated_at = now()
       from portal.files f where r.id=$1 and f.id = r.file_id and r.status = any($2::text[]) returning r.id, f.storage_key, r.tenant_id, r.account_id`,
    [id, deps.only ? [deps.only] : ["processing", "failed"], !!deps.reset],
  );
  if (!claim) return { id, status: "skipped" };
  const fail = async (category: string) => {
    await q(`update portal.social_reports set status='failed', error_category=$2, updated_at=now() where id=$1`, [id, category]);
    return { id, status: "failed", category };
  };
  let bytes: Buffer;
  try { bytes = await readObject(claim.storage_key); } catch { return fail("file_unavailable"); }
  let parsed: SocialReport;
  let pages: number;
  try {
    pages = await pageCount(bytes);
    if (pages > REPORT_MAX_PAGES) return fail("too_many_pages");
    parsed = await extractSocialPdf(bytes);
  } catch {
    return fail("unreadable_pdf");
  }
  let metrics = parserMetrics(parsed);
  let period = periodFromText(parsed.period);
  let extractor = TEXT_EXTRACTOR;
  let problem: string | null = null;
  // Incomplete or unknown layouts (including scans with no text layer) go to the configured vision model.
  const incomplete = metrics.length < 3 || !period;
  if (incomplete && (deps.extractor || aiExtractionConfigured())) {
    try {
      const ai = await aiExtract(bytes, pages, deps.extractor);
      metrics = mergeMetrics(metrics, ai.metrics);
      period ??= ai.period;
      extractor = `${TEXT_EXTRACTOR}+${aiExtractorName()}`;
    } catch {
      problem = "ai_unavailable";
    }
  }
  if (!metrics.length) problem ??= "no_metrics_found";
  await tx(async (c) => {
    await c.query(`delete from portal.report_metrics where report_id=$1 and source <> 'manual'`, [id]);
    for (const m of metrics) {
      await c.query(
        `insert into portal.report_metrics(report_id, tenant_id, account_id, platform, metric_key, label, value, unit, page, status, source, extracted_value)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$7) on conflict (report_id, platform, metric_key) do nothing`,
        [id, claim.tenant_id, claim.account_id, m.platform, m.key, m.label, m.value, m.unit, m.page, m.value == null ? "uncertain" : m.status, m.source],
      );
    }
    await c.query(
      `update portal.social_reports set status='draft', analysis=$2, period=coalesce(period, $3), extractor=$4, error_category=$5, updated_at=now(), revision=revision+1 where id=$1`,
      [id, JSON.stringify({ ...parsed, channels: [] }), period, extractor, problem],
    );
  });
  return { id, status: "draft", extractor, problem };
}

/** Retry a failed extraction. The uploader or any agency member may retry. */
export async function retryExtraction(ctx: AccessCtx, id: string, input: { requestId: string }, deps: { extractor?: Extractor } = {}) {
  const r = await loadReport(ctx, id);
  if (!ctx.isAgency && r.created_by !== ctx.user.id) throw notFound();
  if (r.status !== "failed") throw conflict("Only a failed extraction can be retried.");
  await runCommand(ctx, "report.retry", input.requestId, { id }, async () => ({ id }));
  // A person asking again starts a fresh attempt budget for the background resume job.
  await extractReport(id, { ...deps, reset: true });
  return getSocialReport(ctx, id);
}

/** Job: resume extractions interrupted mid-request (crash or timeout). Bounded attempts. */
export async function resumeExtractions() {
  // updated_at is written by the database clock, so staleness is measured with it too.
  const stuck = await q<{ id: string }>(`select id from portal.social_reports where status='processing' and attempts < 3 and updated_at < now() - interval '2 minutes' order by updated_at limit 5`);
  for (const r of stuck) await extractReport(r.id);
  await q(`update portal.social_reports set status='failed', error_category='retries_exhausted' where status='processing' and attempts >= 3 and updated_at < now() - interval '2 minutes'`);
  return { resumed: stuck.length };
}

/* ------------------------------------------------------------------ review and correction */

const metricInput = (m: { platform: string; key: string; label?: string; value: number | null; unit: "count" | "percent"; page?: number | null }) => {
  if (!/^[A-Za-z0-9:_-]{1,60}$/.test(m.key)) throw invalid({ key: "Choose a metric." });
  if (!m.platform.trim() || m.platform.length > 40) throw invalid({ platform: "Choose a platform." });
  if (m.value != null && !Number.isFinite(m.value)) throw invalid({ value: "Enter a number." });
  if (m.unit === "percent" && m.value != null && Math.abs(m.value) > 1000) throw invalid({ value: "Enter a percentage." });
  if (m.page != null && (!Number.isInteger(m.page) || m.page < 1 || m.page > REPORT_MAX_PAGES)) throw invalid({ page: "Enter the source page." });
};

/**
 * Agency reviewers correct a draft against its source: set the period, confirm, correct, add or remove metric rows.
 * Only drafts change. A published report is revised through a replacement draft so the visible figures never shift silently.
 */
export async function updateDraft(ctx: AccessCtx, id: string, input: {
  requestId: string; expectedRevision: number; period?: string;
  set?: { platform: string; key: string; label?: string; value: number | null; unit: "count" | "percent"; page?: number | null; note?: string }[];
  confirm?: { platform: string; key: string }[];
  remove?: { platform: string; key: string }[];
}) {
  requireAgency(ctx);
  const r = await loadReport(ctx, id);
  if (r.status !== "draft") throw conflict("Only a draft can be edited. Revise the published report to make a replacement draft.");
  if (input.period !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(input.period)) throw invalid({ period: "Choose the month this report covers." });
  for (const m of input.set ?? []) metricInput(m);
  return runCommand(ctx, "report.edit", input.requestId, { id, ...input }, async (c) => {
    const revision = await lockRevision(c, "portal.social_reports", id, input.expectedRevision, "This report was edited by someone else. Reload to see their changes.");
    if (input.period) await c.query(`update portal.social_reports set period=$2 where id=$1`, [id, input.period]);
    for (const m of input.set ?? []) {
      const prev = await c.query<{ extracted_value: string | null; source: string }>(`select extracted_value, source from portal.report_metrics where report_id=$1 and platform=$2 and metric_key=$3`, [id, m.platform, m.key]);
      const was = prev.rows[0];
      const status = !was ? "manual" : was.source !== "manual" && num(was.extracted_value) === m.value ? "confirmed" : was.source === "manual" ? "manual" : "corrected";
      await c.query(
        `insert into portal.report_metrics(report_id, tenant_id, account_id, platform, metric_key, label, value, unit, page, status, source, note, updated_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'manual',$11,$12)
         on conflict (report_id, platform, metric_key) do update set label=excluded.label, value=excluded.value, unit=excluded.unit,
           page=coalesce(excluded.page, portal.report_metrics.page), status=$10, note=excluded.note, updated_by=excluded.updated_by, updated_at=now()`,
        [id, ctx.tenantId, ctx.accountId, m.platform.trim(), m.key, (m.label ?? METRIC_LABELS[m.key] ?? m.key).trim().slice(0, 120), m.value, m.unit, m.page ?? null, status, (m.note ?? "").slice(0, 500), ctx.user.id],
      );
    }
    for (const m of input.confirm ?? []) {
      const u = await c.query(`update portal.report_metrics set status='confirmed', updated_by=$4, updated_at=now() where report_id=$1 and platform=$2 and metric_key=$3 and value is not null and status in ('extracted','uncertain') `, [id, m.platform, m.key, ctx.user.id]);
      if (!u.rowCount) throw invalid({ confirm: "Enter a value before confirming that metric." });
    }
    for (const m of input.remove ?? []) await c.query(`delete from portal.report_metrics where report_id=$1 and platform=$2 and metric_key=$3`, [id, m.platform, m.key]);
    return { id, revision };
  });
}

/**
 * Publish atomically: the draft becomes the visible revision and any published report for the same month is marked replaced,
 * so clients, analytics and the assistant switch together. Uncertain or empty rows block publication.
 */
export async function publishSocialReport(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number }) {
  requirePM(ctx);
  await loadReport(ctx, id);
  return runCommand(ctx, "report.publish.social", input.requestId, { id, ...input }, async (c) => {
    const revision = await lockRevision(c, "portal.social_reports", id, input.expectedRevision, "This report changed since you opened it. Reload and review it again.");
    const cur = (await c.query<{ status: string; period: string | null }>(`select status, period from portal.social_reports where id=$1`, [id])).rows[0];
    if (cur.status !== "draft") throw conflict("Only a reviewed draft can be published.");
    if (!cur.period) throw invalid({ period: "Choose the month this report covers before publishing." });
    const rows = (await c.query<{ status: DraftMetric["status"]; value: string | null }>(`select status, value from portal.report_metrics where report_id=$1`, [id])).rows;
    if (!rows.length) throw invalid({ metrics: "Add at least one figure from the report before publishing." });
    const open = rows.filter(m => needsReview({ status: m.status, value: num(m.value) })).length;
    if (open) throw invalid({ metrics: `${open} figure${open === 1 ? " needs" : "s need"} checking against the source page first.` });
    const replaced = await c.query<{ id: string }>(
      `update portal.social_reports set status='replaced', updated_at=now() where account_id=$1 and tenant_id=$2 and period=$3 and status='published' and id <> $4 returning id`,
      [ctx.accountId, ctx.tenantId, cur.period, id],
    );
    await c.query(`update portal.social_reports set status='published', published_at=$2, published_by=$3, unpublished_at=null, replaces_id=coalesce(replaces_id, $4), updated_at=now() where id=$1`,
      [id, now(), ctx.user.id, replaced.rows[0]?.id ?? null]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: null, actorId: ctx.user.id, kind: "report.published", subjectKind: "social_report", subjectId: id, summary: `${cur.period} performance report published${replaced.rowCount ? " (replaces the earlier version)" : ""}` });
    const clients = (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and tenant_id=$2 and active and revoked_at is null and role like 'client_%'`, [ctx.accountId, ctx.tenantId])).rows.map(x => x.user_id);
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: clients, kind: "report.published", title: `Performance report ready: ${cur.period}`, body: replaced.rowCount ? "Your agency published a corrected report for this month." : "Your agency published a new performance report.", link: `/w/${ctx.accountId}/social-report?report=${id}`, eventKey: `social-report:${id}:published` });
    return { id, status: "published", revision, replaced: replaced.rows[0]?.id ?? null };
  });
}

export async function unpublishSocialReport(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number }) {
  requirePM(ctx);
  await loadReport(ctx, id);
  return runCommand(ctx, "report.unpublish", input.requestId, { id, ...input }, async (c) => {
    const revision = await lockRevision(c, "portal.social_reports", id, input.expectedRevision);
    const u = await c.query(`update portal.social_reports set status='unpublished', unpublished_at=now(), updated_at=now() where id=$1 and status='published'`, [id]);
    if (!u.rowCount) throw conflict("This report isn't published.");
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: null, actorId: ctx.user.id, kind: "report.unpublished", subjectKind: "social_report", subjectId: id, summary: "Performance report withdrawn" });
    return { id, status: "unpublished", revision };
  });
}

/** Start a replacement draft for a published report. The published revision stays visible until the draft is published. */
export async function reviseSocialReport(ctx: AccessCtx, id: string, input: { requestId: string }) {
  requireAgency(ctx);
  const r = await loadReport(ctx, id);
  if (!["published", "unpublished"].includes(r.status)) throw conflict("Only a published report can be revised.");
  return runCommand(ctx, "report.revise", input.requestId, { id }, async (c) => {
    const open = await c.query<{ id: string }>(`select id from portal.social_reports where replaces_id=$1 and status in ('draft','processing')`, [id]);
    if (open.rows[0]) return { id: open.rows[0].id };
    // The draft gets its own copy of the original PDF: the published revision's source stays untouched.
    const bytes = await readObject(r.storage_key);
    const key = quarantineKey(ctx.accountId);
    await putQuarantine(key, bytes);
    const clean = cleanKeyFor(key);
    await promote(key, clean);
    const f = await c.query<{ id: string }>(
      `insert into portal.files(tenant_id, account_id, storage_key, filename, declared_mime, verified_mime, bytes, sha256, state, purpose, owner_user_id, completed_at)
       select tenant_id, account_id, $2, filename, declared_mime, verified_mime, bytes, sha256, 'clean', purpose, $3, now() from portal.files where id=$1 returning id`,
      [r.file_id, clean, ctx.user.id],
    );
    const draft = await c.query<{ id: string }>(
      `insert into portal.social_reports(tenant_id, account_id, file_id, analysis, created_by, status, period, replaces_id, extractor)
       select tenant_id, account_id, $2, analysis, $3, 'draft', period, id, extractor from portal.social_reports where id=$1 returning id`,
      [id, f.rows[0].id, ctx.user.id],
    );
    await c.query(
      `insert into portal.report_metrics(report_id, tenant_id, account_id, platform, metric_key, label, value, unit, page, status, source, extracted_value, note)
       select $2, tenant_id, account_id, platform, metric_key, label, value, unit, page, status, source, extracted_value, note from portal.report_metrics where report_id=$1`,
      [id, draft.rows[0].id],
    );
    return { id: draft.rows[0].id };
  });
}

/** Source PDF, on the same visibility rule as the report. */
export async function socialSource(ctx: AccessCtx, id: string) {
  const r = await loadReport(ctx, id);
  const bytes = await readObject(r.storage_key);
  return new Response(new Blob([new Uint8Array(bytes)]).stream(), { headers: {
    "Content-Type": "application/pdf", "Content-Disposition": "inline",
    "Cache-Control": "private, no-store", "Content-Security-Policy": "default-src 'none'; sandbox", "X-Content-Type-Options": "nosniff",
  } });
}

/* ------------------------------------------------------------------ the performance dataset */

/** Published metrics for whole months [from, to]. The only query behind Channel performance, the CSV and the assistant. */
export async function publishedMetrics(ctx: AccessCtx, from: string, to: string, platform?: string): Promise<PublishedMetric[]> {
  if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to) || from > to) throw invalid({ period: "Choose a valid month range." });
  if (monthsBetween(from, to).length > 24) throw invalid({ period: "Choose two years or less." });
  const rows = await q<{ report_id: string; period: string; platform: string; metric_key: string; label: string; value: string; unit: "count" | "percent"; page: number | null }>(
    `select m.report_id, r.period, m.platform, m.metric_key, m.label, m.value, m.unit, m.page
       from portal.report_metrics m join portal.social_reports r on r.id = m.report_id
      where r.tenant_id=$1 and r.account_id=$2 and r.status='published' and r.period between $3 and $4 and m.value is not null
        and ($5::text is null or m.platform = $5)
      order by r.period, m.platform, m.metric_key`,
    [ctx.tenantId, ctx.accountId, from, to, platform ?? null],
  );
  return rows.map(r => ({ reportId: r.report_id, period: r.period, platform: r.platform, key: r.metric_key, label: r.label, value: Number(r.value), unit: r.unit, page: r.page }));
}

/**
 * Channel performance for a month range: each month's published figures, and the latest month compared with the
 * month before it (same platform, metric and unit only). Months without a published report are listed as missing.
 */
export async function performance(ctx: AccessCtx, from: string, to: string, platform?: string) {
  const prev = previousWindow(from, to);
  const [rows, earlier] = await Promise.all([publishedMetrics(ctx, from, to, platform), publishedMetrics(ctx, prev.from, prev.to, platform)]);
  const months = monthsBetween(from, to);
  const reported = months.filter(m => rows.some(r => r.period === m));
  const latest = reported.at(-1) ?? null;
  const before = latest ? [...earlier, ...rows].filter(r => r.period < latest).map(r => r.period).sort().at(-1) ?? null : null;
  const comparison = latest ? compareMetrics(rows.filter(r => r.period === latest), [...earlier, ...rows].filter(r => r.period === before)) : [];
  return {
    asOf: now().toISOString(), from, to, platform: platform ?? null,
    months: months.map(m => ({ period: m, reportId: rows.find(r => r.period === m)?.reportId ?? null, metrics: rows.filter(r => r.period === m) })),
    missing: months.filter(m => !reported.includes(m)),
    latest, comparedWith: before, comparison,
    link: `/w/${ctx.accountId}/social-report`,
  };
}

/** Months covered by a date-based report filter, in the workspace time zone. */
export function monthRange(fromIso: Date, toIso: Date, zone: string) {
  const f = new Intl.DateTimeFormat("sv-SE", { timeZone: zone });
  return { from: f.format(fromIso).slice(0, 7), to: f.format(toIso).slice(0, 7) };
}
