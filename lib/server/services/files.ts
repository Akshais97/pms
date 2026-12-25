import "server-only";
import type { PoolClient } from "pg";
import { one, q } from "../db";
import { now } from "../clock";
import { ApiError, invalid, notFound } from "../errors";
import { isUuid, requireAgency, VISIBLE_THREAD_SQL, type AccessCtx } from "../access";
import { COMMENT_MAX_BYTES, COMMENT_TYPES } from "@/lib/shared/attachments";
import { scanMessage, scanUpload, type ScanDeps, type ScanResult } from "../scan";
import { ALLOWED_MIME, MAX_BYTES, pdfActiveContent, cleanKeyFor, promote, putQuarantine, quarantineKey, readObject, removeObject, sha256, signedUploadUrl, sniffComment, sniffMime } from "../storage";

/** "comment" is a reference file that arrived with a message: more types, up to 30 MB, and seen by whoever sees the message. */
type Purpose = "brief" | "version" | "reference" | "brand";

const safeName = (n: string) => n.replace(/[\\/\u0000-\u001f<>:"|?*]+/g, "_").replace(/^\.+/, "").slice(0, 180) || "file";

/** Step 1: an upload intent scoped to this account, purpose, type and size. */
export async function createUpload(ctx: AccessCtx, input: { filename: string; mime: string; bytes: number; purpose: Purpose | "comment" }) {
  if (input.purpose === "version") requireAgency(ctx);
  const comment = input.purpose === "comment", limit = comment ? COMMENT_MAX_BYTES : MAX_BYTES;
  if (comment ? !Object.hasOwn(COMMENT_TYPES, input.mime) : !(ALLOWED_MIME as readonly string[]).includes(input.mime))
    throw invalid({ file: comment ? "Attach an image, PDF, Word, Excel or PowerPoint file, a video or a recording." : "Use a PNG, JPEG, WebP, GIF or PDF file." });
  if (input.bytes <= 0 || input.bytes > limit) throw invalid({ file: `Files must be under ${Math.round(limit / 1048576)} MB.` });
  const key = quarantineKey(ctx.accountId);
  const r = await one<{ id: string }>(
    `insert into portal.files(tenant_id, account_id, storage_key, filename, declared_mime, bytes, purpose, owner_user_id, from_comment) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [ctx.tenantId, ctx.accountId, key, safeName(input.filename), input.mime, input.bytes, comment ? "reference" : input.purpose, ctx.user.id, comment],
  );
  // Hosted: the browser sends the bytes straight to private storage. Local: through the portal.
  const direct = await signedUploadUrl(key);
  return direct
    ? { id: r!.id, uploadUrl: direct, uploadMethod: "PUT" as const }
    : { id: r!.id, uploadUrl: `/api/portal/clients/${ctx.accountId}/uploads/${r!.id}/content`, uploadMethod: "POST" as const };
}

async function ownPending(ctx: AccessCtx, id: string) {
  if (!isUuid(id)) throw notFound();
  const f = await one<{ id: string; storage_key: string; declared_mime: string; bytes: number; state: string; from_comment: boolean }>(
    `select id, storage_key, declared_mime, bytes, state, from_comment from portal.files where id=$1 and account_id=$2 and tenant_id=$3 and owner_user_id=$4`,
    [id, ctx.accountId, ctx.tenantId, ctx.user.id],
  );
  if (!f) throw notFound();
  return f;
}

/** Step 2: bytes go to a generated quarantine key. Never overwrites. */
export async function putUploadContent(ctx: AccessCtx, id: string, bytes: Uint8Array) {
  const f = await ownPending(ctx, id);
  if (f.state !== "pending") throw new ApiError(409, "upload_closed", "This upload is already finished. Start a new upload.");
  if (bytes.byteLength !== f.bytes) throw invalid({ file: "The upload was interrupted. Try again." });
  try {
    await putQuarantine(f.storage_key, bytes);
  } catch {
    throw new ApiError(409, "upload_exists", "This upload already has content. Start a new upload.");
  }
  return { id };
}

/** Step 3: verify real type, size and hash server-side before the file can be linked anywhere. */
export async function completeUpload(ctx: AccessCtx, id: string, scanDeps: ScanDeps = {}) {
  const f = await ownPending(ctx, id);
  if (f.state === "clean") return { id, state: "clean" };
  if (f.state !== "pending") throw new ApiError(409, "upload_rejected", "This file was rejected. Upload a different file.");
  let bytes: Buffer;
  try {
    bytes = await readObject(f.storage_key);
  } catch {
    throw new ApiError(409, "upload_missing", "We didn't receive the file. Try uploading it again.");
  }
  const real = f.from_comment ? sniffComment(bytes, f.declared_mime) : sniffMime(bytes);
  // Type allowlisting by magic bytes first; nothing else is parsed until the type matches.
  if (!real || real !== f.declared_mime || bytes.byteLength !== f.bytes) {
    await q(`update portal.files set state='rejected', completed_at=$2 where id=$1`, [id, now()]);
    await removeObject(f.storage_key).catch(() => {});
    throw invalid({ file: "That file's contents don't match its type. Export it again and retry." }, "The file couldn't be accepted.");
  }
  // Fast pre-check on the raw bytes, then the full scan (ClamAV when configured, PDF structure, image decode).
  const active = real === "application/pdf" ? pdfActiveContent(bytes) : null;
  const scan: ScanResult = active
    ? { ok: false, reason: "active_content", detail: active, engines: ["pdf-bytes"] }
    : await scanUpload(bytes, real, scanDeps);
  if (!scan.ok && scan.reason === "scanner_unavailable") {
    // Fail closed but keep the upload: the same file can be completed again once the scanner answers.
    await q(`update portal.files set scan_result=$2 where id=$1`, [id, `scan_unavailable:${scan.detail}`]);
    throw new ApiError(503, "scan_unavailable", scanMessage(scan));
  }
  if (!scan.ok) {
    await q(`update portal.files set state='rejected', scan_result=$3, completed_at=$2 where id=$1`, [id, now(), `${scan.reason}:${scan.detail}`.slice(0, 300)]);
    await removeObject(f.storage_key).catch(() => {});
    throw invalid({ file: scanMessage(scan) }, "The file couldn't be accepted.");
  }
  const clean = cleanKeyFor(f.storage_key);
  await promote(f.storage_key, clean);
  await q(`update portal.files set state='clean', storage_key=$2, verified_mime=$3, sha256=$4, completed_at=$5, scan_result=$6 where id=$1`, [id, clean, real, sha256(bytes), now(), `clean:type+size+${scan.engines.join("+")}`.slice(0, 300)]);
  return { id, state: "clean" };
}

/** Files referenced by a command must be clean, in this account, and owned by the actor (or agency-prepared for versions). */
export async function assertFilesUsable(c: PoolClient, ctx: AccessCtx, ids: string[], purpose: Purpose) {
  if (!ids.length) return;
  if (ids.length > 30 || !ids.every(isUuid)) throw invalid({ fileIds: "Check the attached files." });
  const r = await c.query<{ id: string }>(
    `select id from portal.files where id = any($1::uuid[]) and account_id=$2 and tenant_id=$3 and state='clean' and purpose=$4 and (owner_user_id=$5 or $6::boolean)`,
    [ids, ctx.accountId, ctx.tenantId, purpose, ctx.user.id, ctx.isAgency],
  );
  if (r.rowCount !== new Set(ids).size) throw invalid({ fileIds: "One of the files isn't ready or failed its checks. Remove it and upload again." });
}

export async function linkFilesShared(c: PoolClient, ctx: AccessCtx, ids: string[]) {
  if (ids.length) await c.query(`update portal.files set visibility='shared' where id = any($1::uuid[]) and account_id=$2`, [ids, ctx.accountId]);
}

/**
 * Read check on every download. Agency members of the account may read any clean account file.
 * Clients read their own uploads, files shared through a submitted brief or a published version of a published project,
 * the attachment or source of a published report, and Brand Hub assets explicitly shared with the account.
 */
export async function readableFile(ctx: AccessCtx, id: string) {
  if (!isUuid(id)) throw notFound();
  const f = await one<{ id: string; storage_key: string; filename: string; verified_mime: string; owner_user_id: string; visibility: string }>(
    `select id, storage_key, filename, verified_mime, owner_user_id, visibility from portal.files where id=$1 and account_id=$2 and tenant_id=$3 and state='clean'`,
    [id, ctx.accountId, ctx.tenantId],
  );
  if (!f) throw notFound();
  if (ctx.isAgency || f.owner_user_id === ctx.user.id) return f;
  const shared = await one(
    `select 1 from portal.version_files vf join portal.versions v on v.id = vf.version_id join portal.deliverables d on d.id = v.deliverable_id
       join portal.projects p on p.id = d.project_id
      where vf.file_id = $1 and v.published_at is not null and p.published and d.account_id = $2
     union all
     select 1 from portal.brief_submissions s join portal.briefs b on b.id = s.brief_id left join portal.projects p on p.id = b.project_id
      where $1 = any(s.file_ids) and b.account_id = $2 and (b.project_id is null or p.published)
     union all
     -- A PDF attached to a report the agency published for this account (and, if project-scoped, a shared project).
     select 1 from portal.published_reports r left join portal.projects p on p.id = r.project_id
      where r.file_id = $1 and r.account_id = $2 and (r.project_id is null or p.published)
     union all
     -- The source PDF of a currently published performance report.
     select 1 from portal.social_reports sr where sr.file_id = $1 and sr.account_id = $2 and sr.status = 'published'
     union all
     -- A Brand Hub asset the agency explicitly shared with this client account.
     select 1 from portal.files bf where bf.id = $1 and bf.account_id = $2 and bf.client_shared_at is not null
     union all
     -- A Brand Hub asset another client user on this account uploaded.
     select 1 from portal.files bf join portal.users bu on bu.id = bf.owner_user_id where bf.id = $1 and bf.account_id = $2 and bf.purpose = 'brand' and bf.asset_id is not null and bu.side = 'client'
     limit 1`,
    [id, ctx.accountId],
  );
  if (!shared && !(await attachedForClient(ctx, id))) throw notFound();
  return f;
}

/** Attached to a message in a conversation this client can open. */
const attachedForClient = (ctx: AccessCtx, id: string) => one(
  `select 1 from portal.messages m join portal.threads t on t.id = m.thread_id join portal.projects p on p.id = t.project_id
    where m.attachments @> array[$4]::uuid[] and m.removed_at is null and ${VISIBLE_THREAD_SQL} limit 1`, [ctx.tenantId, ctx.accountId, ctx.isAgency, id]);

export async function streamFile(ctx: AccessCtx, id: string, download: boolean, range?: string | null) {
  const f = await readableFile(ctx, id);
  const whole = await readObject(f.storage_key).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT" || e.message === "storage_missing") throw new ApiError(404, "file_missing", "This file is missing from storage. Ask for it to be uploaded again.");
    throw e;
  });
  // Sound and video players ask for one part at a time; Safari plays nothing without it.
  const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? "");
  let bytes = whole, partial: string | null = null;
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, whole.length - Number(m[2])), end = m[1] && m[2] ? Math.min(Number(m[2]), whole.length - 1) : whole.length - 1;
    if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${whole.length}` } });
    bytes = whole.subarray(start, end + 1);
    partial = `bytes ${start}-${end}/${whole.length}`;
  }
  return new Response(new Uint8Array(bytes), {
    status: partial ? 206 : 200,
    headers: {
      ...(partial ? { "Content-Range": partial } : {}),
      "Accept-Ranges": "bytes",
      "Content-Type": f.verified_mime,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${encodeURIComponent(f.filename)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

export async function listFiles(ctx: AccessCtx) {
  // Clients: own clean uploads, files on published versions, and what came with messages they can read. Agency: all
  // clean account files. A file picked for a comment that was never sent stays with the person who picked it.
  const sent = `exists (select 1 from portal.messages m join portal.threads t on t.id = m.thread_id join portal.projects p on p.id = t.project_id where m.attachments @> array[f.id] and m.removed_at is null and ${VISIBLE_THREAD_SQL})`;
  return q(
    `select f.id, f.filename, f.verified_mime mime, f.bytes, case when f.from_comment then 'comment' else f.purpose end purpose, f.created_at, u.display_name owner
       from portal.files f join portal.users u on u.id = f.owner_user_id
      where f.account_id = $2 and f.tenant_id = $1 and f.state = 'clean' and (not f.from_comment or f.owner_user_id = $4 or ${sent})
        and ($3::boolean or f.owner_user_id = $4 or f.from_comment or exists (
              select 1 from portal.version_files vf join portal.versions v on v.id = vf.version_id join portal.deliverables d on d.id = v.deliverable_id
              join portal.projects p on p.id = d.project_id where vf.file_id = f.id and v.published_at is not null and p.published))
      order by f.created_at desc limit 200`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, ctx.user.id],
  );
}
