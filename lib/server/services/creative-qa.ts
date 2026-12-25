import "server-only";
import { createHash } from "node:crypto";
import { one, q } from "../db";
import { invalid, notFound } from "../errors";
import { isUuid, requireAgency, type AccessCtx } from "../access";
import { runCommand } from "../commands";
import { readObject } from "../storage";
import { imageSize } from "../image-size";

/**
 * Creative QA, server side. Requirements are loaded from the deliverable's project brief (latest submitted
 * inputs) and the Brand Hub; the PM can add to them. Checks are deterministic over the files and the text
 * provided. Anything without evidence is "review_required". Findings are stored against the exact revision
 * (manifest hash) with the extractor identity. Running QA never signs off or approves anything.
 */

export const QA_EXTRACTOR = "deterministic-v1";
export type Requirements = {
  sizes: { width: number; height: number }[];
  types: string[];
  maxBytes: number | null;
  mandatoryText: string[];
  offerText: string[];
  source: { briefId: string | null; submissionId: string | null; brandFileId: string | null; brandFile: string | null };
};
export type Finding = { check: "dimensions" | "aspect" | "size" | "type" | "offer" | "mandatory_text"; result: "pass" | "fail" | "review_required"; detail: string; slide?: number };

const SIZE = /(\d{3,5})\s*[x×*]\s*(\d{3,5})/gi;
const DEFAULT_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const norm = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim();

/** Offer lines worth checking: percentages, prices, codes and dates mentioned in the brief. */
export function offerTokens(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b\d{1,3}\s?%\s?(?:off)?|(?:₹|rs\.?|inr|\$)\s?\d[\d,]*|\b[A-Z]{3,}\d{1,4}\b|\b\d{1,2}(?:st|nd|rd|th)?\s(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi)) out.add(m[0].trim());
  return [...out];
}

export function sizesIn(text: string) {
  return [...text.matchAll(SIZE)].map((m) => ({ width: Number(m[1]), height: Number(m[2]) })).filter((s, i, a) => a.findIndex((x) => x.width === s.width && x.height === s.height) === i);
}

async function versionFor(ctx: AccessCtx, versionId: string) {
  requireAgency(ctx);
  if (!isUuid(versionId)) throw notFound();
  const v = await one<{ id: string; seq: number; caption: string; manifest_hash: string; deliverable_id: string; project_id: string }>(
    `select v.id, v.seq, v.caption, v.manifest_hash, d.id deliverable_id, d.project_id from portal.versions v join portal.deliverables d on d.id=v.deliverable_id
      where v.id=$1 and d.account_id=$2 and d.tenant_id=$3`, [versionId, ctx.accountId, ctx.tenantId]);
  if (!v) throw notFound();
  return v;
}

export async function qaRequirements(ctx: AccessCtx, versionId: string): Promise<Requirements> {
  const v = await versionFor(ctx, versionId);
  const sub = await one<{ brief_id: string; id: string; kind: string; fields: Record<string, unknown> }>(
    `select b.id brief_id, s.id, b.kind, s.fields from portal.briefs b join portal.brief_submissions s on s.brief_id=b.id
      where b.project_id=$1 order by (b.status='accepted') desc, s.submitted_at desc limit 1`, [v.project_id]);
  const brand = await one<{ id: string; title: string }>(
    `select id, title from portal.files where account_id=$1 and purpose='brand' and asset_id is not null and superseded_at is null and state='clean'
      and (folder ~* '(guideline|brand)' or title ~* '(guideline|brand book)') order by created_at desc limit 1`, [ctx.accountId]);
  const f = sub?.fields ?? {};
  const text = (k: string) => { const x = f[k]; return typeof x === "string" ? x : x && typeof x === "object" && typeof (x as { text?: unknown }).text === "string" ? (x as { text: string }).text : ""; };
  const offers = sub?.kind === "monthly" && (f.offers as { mode?: string } | undefined)?.mode === "offer" ? text("offers") : "";
  return {
    sizes: sizesIn(`${text("deliverables")} ${text("description")}`),
    types: DEFAULT_TYPES,
    maxBytes: null,
    mandatoryText: [],
    offerText: offers ? offerTokens(offers) : [],
    source: { briefId: sub?.brief_id ?? null, submissionId: sub?.id ?? null, brandFileId: brand?.id ?? null, brandFile: brand?.title ?? null },
  };
}

/** Pure checks, unit-testable. `text` is the evidence the PM provided (caption and artwork copy). */
export function evaluate(req: Requirements, slides: { slide: number; mime: string; bytes: number; width: number | null; height: number | null }[], text: string | null): Finding[] {
  const out: Finding[] = [];
  for (const s of slides) {
    out.push(req.types.includes(s.mime) ? { check: "type", result: "pass", slide: s.slide, detail: s.mime } : { check: "type", result: "fail", slide: s.slide, detail: `${s.mime} isn't an approved type.` });
    if (req.maxBytes != null) out.push(s.bytes <= req.maxBytes ? { check: "size", result: "pass", slide: s.slide, detail: `${s.bytes} bytes` } : { check: "size", result: "fail", slide: s.slide, detail: `${s.bytes} bytes is over the ${req.maxBytes} limit.` });
    if (!req.sizes.length) { out.push({ check: "dimensions", result: "review_required", slide: s.slide, detail: "No approved sizes were found in the brief. Add them to check." }); continue; }
    if (s.width == null || s.height == null) { out.push({ check: "dimensions", result: "review_required", slide: s.slide, detail: "The file's dimensions couldn't be read." }); continue; }
    const exact = req.sizes.some((z) => z.width === s.width && z.height === s.height);
    const ratio = req.sizes.some((z) => Math.abs(z.width / z.height - s.width! / s.height!) < 0.01);
    out.push(exact ? { check: "dimensions", result: "pass", slide: s.slide, detail: `${s.width} × ${s.height}` } : { check: "dimensions", result: "fail", slide: s.slide, detail: `${s.width} × ${s.height} isn't one of ${req.sizes.map((z) => `${z.width} × ${z.height}`).join(", ")}.` });
    out.push(ratio ? { check: "aspect", result: "pass", slide: s.slide, detail: (s.width / s.height).toFixed(3) } : { check: "aspect", result: "fail", slide: s.slide, detail: `Aspect ${(s.width / s.height).toFixed(3)} doesn't match an approved size.` });
  }
  const evidence = text == null || !text.trim() ? null : norm(text);
  for (const [check, items] of [["offer", req.offerText], ["mandatory_text", req.mandatoryText]] as const) {
    if (!items.length) continue;
    for (const item of items) {
      if (evidence == null) out.push({ check, result: "review_required", detail: `No artwork text to check “${item}” against. Add the copy or check by eye.` });
      else out.push(evidence.includes(norm(item)) ? { check, result: "pass", detail: `“${item}” found.` } : { check, result: "fail", detail: `“${item}” wasn't found in the copy.` });
    }
  }
  return out;
}

export async function runQa(ctx: AccessCtx, versionId: string, input: { requestId: string; artworkText?: string; add?: Partial<Pick<Requirements, "sizes" | "mandatoryText" | "offerText" | "maxBytes">> }) {
  const v = await versionFor(ctx, versionId);
  const base = await qaRequirements(ctx, versionId);
  const add = input.add ?? {};
  if (add.sizes?.some((s) => !Number.isInteger(s.width) || !Number.isInteger(s.height) || s.width < 1 || s.height < 1 || s.width > 20000 || s.height > 20000)) throw invalid({ sizes: "Enter sizes as whole pixels." });
  const req: Requirements = {
    ...base,
    sizes: [...base.sizes, ...(add.sizes ?? [])],
    mandatoryText: [...base.mandatoryText, ...(add.mandatoryText ?? []).map((s) => s.trim()).filter(Boolean)].slice(0, 30),
    offerText: [...base.offerText, ...(add.offerText ?? []).map((s) => s.trim()).filter(Boolean)].slice(0, 30),
    maxBytes: add.maxBytes ?? base.maxBytes,
  };
  const files = await q<{ slide_no: number; storage_key: string; verified_mime: string; bytes: number }>(
    `select vf.slide_no, f.storage_key, f.verified_mime, f.bytes from portal.version_files vf join portal.files f on f.id=vf.file_id where vf.version_id=$1 order by vf.slide_no`, [v.id]);
  const slides = [];
  for (const f of files) {
    let dims: { width: number; height: number } | null = null;
    try { if (f.verified_mime.startsWith("image/")) dims = imageSize(await readObject(f.storage_key)); } catch { dims = null; }
    slides.push({ slide: f.slide_no, mime: f.verified_mime, bytes: f.bytes, width: dims?.width ?? null, height: dims?.height ?? null });
  }
  const text = [v.caption, input.artworkText ?? ""].join("\n");
  const findings = evaluate(req, slides, input.artworkText?.trim() || v.caption?.trim() ? text : null);
  return runCommand(ctx, "qa.run", input.requestId, { versionId, ...input }, async (c) => {
    const r = await c.query<{ id: string; created_at: Date }>(
      `insert into portal.qa_runs(tenant_id, account_id, version_id, manifest_hash, brief_id, brief_submission_id, brand_file_id, requirements, findings, extractor, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id, created_at`,
      [ctx.tenantId, ctx.accountId, v.id, v.manifest_hash, req.source.briefId, req.source.submissionId, req.source.brandFileId, JSON.stringify(req), JSON.stringify(findings), QA_EXTRACTOR, ctx.user.id]);
    return { id: r.rows[0].id, versionId: v.id, manifestHash: v.manifest_hash, extractor: QA_EXTRACTOR, requirements: req, findings, at: r.rows[0].created_at.toISOString(),
      summary: { pass: findings.filter((x) => x.result === "pass").length, fail: findings.filter((x) => x.result === "fail").length, review: findings.filter((x) => x.result === "review_required").length },
      evidenceHash: createHash("sha256").update(text).digest("hex").slice(0, 16) };
  });
}

export async function qaHistory(ctx: AccessCtx, versionId: string) {
  const v = await versionFor(ctx, versionId);
  return q(`select r.id, r.manifest_hash, r.extractor, r.requirements, r.findings, r.created_at, u.display_name run_by, r.manifest_hash = $2 current
              from portal.qa_runs r join portal.users u on u.id=r.created_by where r.version_id=$1 order by r.created_at desc limit 20`, [v.id, v.manifest_hash]);
}

