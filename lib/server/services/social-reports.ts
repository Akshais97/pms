import "server-only";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import OpenAI from "openai";
import type { SocialBlock, SocialEntry, SocialReport } from "@/lib/shared/social-report";
import { isUuid, type AccessCtx } from "../access";
import { runCommand } from "../commands";
import { one, q } from "../db";
import { ApiError, invalid, notFound } from "../errors";
import { logActivity } from "../notify";
import { readObject } from "../storage";
import { extractSocialPdf } from "./social-pdf";

const SAMPLE = "crash.club - SM September 2026 (1).pdf";
export const REPORT_MAX_BYTES = 20 * 1024 * 1024;
let sample: Promise<{ bytes: Buffer; report: SocialReport }> | undefined;

async function parse(bytes: Uint8Array) {
  let report: SocialReport;
  try {
    report = await extractSocialPdf(bytes);
  } catch (error) {
    if (error instanceof Error && error.message === "too_many_pages") throw invalid({}, "Upload a PDF of 60 pages or fewer.");
    throw invalid({}, "This PDF couldn't be read. Export an unlocked PDF and try again.");
  }
  if (!report.layout.length) throw invalid({}, "We couldn't find labelled social metrics in this PDF. Upload a text-based social media report.");
  return report;
}

/** The model may arrange validated UI blocks. Values, labels, sources and calculations come from the PDF. */
async function arrange(report: SocialReport) {
  const model = process.env.PORTAL_SOCIAL_REPORT_MODEL;
  if (!model || !process.env.OPENAI_API_KEY || process.env.PORTAL_AI_ENABLED === "false" || report.layout.length < 2) return report;
  try {
    const ai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 3000, maxRetries: 0 });
    const response = await ai.responses.create({
      model, store: false, max_output_tokens: 250,
      instructions: "Arrange the available dashboard block identifiers for a social media report. Return a JSON array using every available identifier exactly once. Return only the array.",
      input: JSON.stringify({ available: report.layout, channels: report.channels.length, featuredAssets: report.creative.length }),
    });
    const order: unknown = JSON.parse(response.output_text);
    if (Array.isArray(order) && order.length === report.layout.length && new Set(order).size === order.length && order.every(block => report.layout.includes(block))) {
      return { ...report, layout: order as SocialBlock[] };
    }
  } catch {
    // Evidence-based blocks are available even when the provider is down.
  }
  return report;
}

async function sampleReport(ctx: AccessCtx) {
  if (process.env.PORTAL_SOCIAL_SAMPLE_ACCOUNT_ID !== ctx.accountId) return null;
  sample ??= readFile(resolve(/* turbopackIgnore: true */ process.cwd(), process.env.PORTAL_SOCIAL_SAMPLE_PATH || SAMPLE))
    .then(async bytes => ({ bytes, report: await parse(bytes) }))
    .catch(error => { sample = undefined; throw error; });
  return sample;
}

// The private sample can be viewed before the report storage migration runs.
async function hasReportStorage() {
  const row = await one<{ ready: boolean }>("select to_regclass('portal.social_reports') is not null as ready");
  return row?.ready === true;
}

export async function listSocialReports(ctx: AccessCtx) {
  const canUpload = await hasReportStorage();
  const items = canUpload ? await q<SocialEntry>(
    `select r.id, f.filename, r.created_at "createdAt", r.analysis report from portal.social_reports r
       join portal.files f on f.id=r.file_id
      where r.tenant_id=$1 and r.account_id=$2 and f.tenant_id=$1 and f.account_id=$2
      order by r.created_at desc limit 30`,
    [ctx.tenantId, ctx.accountId],
  ) : [];
  const demo = await sampleReport(ctx).catch(() => null);
  return { canUpload, items, demo: demo ? { id: "sample", filename: SAMPLE, report: demo.report } : null };
}

export async function analyseSocialReport(ctx: AccessCtx, input: { fileId: string; requestId: string }) {
  if (!await hasReportStorage()) throw new ApiError(503, "report_storage_pending", "Report uploads are paused. Try again later.");
  const file = await one<{ id: string; storage_key: string; bytes: number }>(
    `select id, storage_key, bytes from portal.files where id=$1 and tenant_id=$2 and account_id=$3 and owner_user_id=$4
       and state='clean' and purpose='reference' and verified_mime='application/pdf'`,
    [input.fileId, ctx.tenantId, ctx.accountId, ctx.user.id],
  );
  if (!file) throw notFound();
  if (file.bytes > REPORT_MAX_BYTES) throw invalid({}, "Upload a PDF under 20 MB.");
  let bytes: Buffer;
  try {
    bytes = await readObject(file.storage_key);
  } catch {
    throw new ApiError(503, "report_file_unavailable", "The uploaded PDF couldn't be opened. Try again.");
  }
  const result = await arrange(await parse(bytes));
  return runCommand(ctx, "report.social.analyse", input.requestId, input, async db => {
    const inserted = await one<{ id: string }>(
      `insert into portal.social_reports(tenant_id, account_id, file_id, analysis, created_by) values($1,$2,$3,$4,$5)
       on conflict(file_id) do nothing returning id`,
      [ctx.tenantId, ctx.accountId, file.id, JSON.stringify(result), ctx.user.id], db,
    );
    if (!inserted) {
      const previous = await one<{ id: string }>("select id from portal.social_reports where file_id=$1 and tenant_id=$2 and account_id=$3", [file.id, ctx.tenantId, ctx.accountId], db);
      if (!previous) throw notFound();
      return previous;
    }
    await logActivity(db, { tenantId: ctx.tenantId, accountId: ctx.accountId, actorId: ctx.user.id, projectId: null, kind: "report.social.analysed", subjectKind: "social_report", subjectId: inserted.id, summary: "Shared a social media report", clientVisible: true });
    return inserted;
  });
}

export async function socialSource(ctx: AccessCtx, id: string) {
  let bytes: Buffer;
  if (id === "sample") {
    const demo = await sampleReport(ctx).catch(() => null);
    if (!demo) throw notFound();
    bytes = demo.bytes;
  } else {
    if (!isUuid(id)) throw notFound();
    const file = await one<{ storage_key: string }>(
      `select f.storage_key from portal.social_reports r join portal.files f on f.id=r.file_id
        where r.id=$1 and r.tenant_id=$2 and r.account_id=$3 and f.tenant_id=$2 and f.account_id=$3 and f.state='clean'`,
      [id, ctx.tenantId, ctx.accountId],
    );
    if (!file) throw notFound();
    bytes = await readObject(file.storage_key);
  }
  // Stream large source PDFs through the authenticated route without buffering the HTTP response.
  return new Response(new Blob([new Uint8Array(bytes)]).stream(), { headers: {
    "Content-Type": "application/pdf", "Content-Disposition": "inline",
    "Cache-Control": "private, no-store", "Content-Security-Policy": "default-src 'none'; sandbox",
  } });
}
