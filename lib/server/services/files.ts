import "server-only";
import type { PoolClient } from "pg";
import { one, q } from "../db";
import { now } from "../clock";
import { ApiError, invalid, notFound } from "../errors";
import { isUuid, requireAgency, type AccessCtx } from "../access";
import { ALLOWED_MIME, MAX_BYTES, cleanKeyFor, promote, putQuarantine, quarantineKey, readObject, removeObject, sha256, signedUploadUrl, sniffMime } from "../storage";

type Purpose = "brief" | "version" | "reference" | "brand";

const safeName = (n: string) => n.replace(/[\\/\u0000-\u001f<>:"|?*]+/g, "_").replace(/^\.+/, "").slice(0, 180) || "file";

/** Step 1: an upload intent scoped to this account, purpose, type and size. */
export async function createUpload(ctx: AccessCtx, input: { filename: string; mime: string; bytes: number; purpose: Purpose }) {
  if (input.purpose === "version") requireAgency(ctx);
  if (!(ALLOWED_MIME as readonly string[]).includes(input.mime)) throw invalid({ file: "Use a PNG, JPEG, WebP, GIF or PDF file." });
  if (input.bytes <= 0 || input.bytes > MAX_BYTES) throw invalid({ file: `Files must be under ${Math.round(MAX_BYTES / 1048576)} MB.` });
  const key = quarantineKey(ctx.accountId);
  const r = await one<{ id: string }>(
    `insert into portal.files(tenant_id, account_id, storage_key, filename, declared_mime, bytes, purpose, owner_user_id) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [ctx.tenantId, ctx.accountId, key, safeName(input.filename), input.mime, input.bytes, input.purpose, ctx.user.id],
  );
  // Hosted: the browser sends the bytes straight to private storage. Local: through the portal.
  const direct = await signedUploadUrl(key);
  return direct
    ? { id: r!.id, uploadUrl: direct, uploadMethod: "PUT" as const }
    : { id: r!.id, uploadUrl: `/api/portal/clients/${ctx.accountId}/uploads/${r!.id}/content`, uploadMethod: "POST" as const };
}

async function ownPending(ctx: AccessCtx, id: string) {
  if (!isUuid(id)) throw notFound();
  const f = await one<{ id: string; storage_key: string; declared_mime: string; bytes: number; state: string }>(
    `select id, storage_key, declared_mime, bytes, state from portal.files where id=$1 and account_id=$2 and tenant_id=$3 and owner_user_id=$4`,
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
export async function completeUpload(ctx: AccessCtx, id: string) {
  const f = await ownPending(ctx, id);
  if (f.state === "clean") return { id, state: "clean" };
  if (f.state !== "pending") throw new ApiError(409, "upload_rejected", "This file was rejected. Upload a different file.");
  let bytes: Buffer;
  try {
    bytes = await readObject(f.storage_key);
  } catch {
    throw new ApiError(409, "upload_missing", "We didn't receive the file. Try uploading it again.");
  }
  const real = sniffMime(bytes);
  // A malware scanner is not configured in the pilot: type allowlisting by magic bytes is the gate.
  if (!real || real !== f.declared_mime || bytes.byteLength !== f.bytes) {
    await q(`update portal.files set state='rejected', completed_at=$2 where id=$1`, [id, now()]);
    await removeObject(f.storage_key).catch(() => {});
    throw invalid({ file: "That file's contents don't match a supported image or PDF. Export it again and retry." }, "The file couldn't be accepted.");
  }
  const clean = cleanKeyFor(f.storage_key);
  await promote(f.storage_key, clean);
  await q(`update portal.files set state='clean', storage_key=$2, verified_mime=$3, sha256=$4, completed_at=$5 where id=$1`, [id, clean, real, sha256(bytes), now()]);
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
 * Clients read their own uploads and files shared through a submitted brief or a published version of a published project.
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
     select 1 from portal.brief_submissions s join portal.briefs b on b.id = s.brief_id join portal.projects p on p.id = b.project_id
      where $1 = any(s.file_ids) and b.account_id = $2 and p.published
     limit 1`,
    [id, ctx.accountId],
  );
  if (!shared) throw notFound();
  return f;
}

export async function streamFile(ctx: AccessCtx, id: string, download: boolean) {
  const f = await readableFile(ctx, id);
  const bytes = await readObject(f.storage_key);
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": f.verified_mime,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${encodeURIComponent(f.filename)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

export async function listFiles(ctx: AccessCtx) {
  // Clients: own clean uploads + files on published versions. Agency: all clean account files.
  return q(
    `select f.id, f.filename, f.verified_mime mime, f.bytes, f.purpose, f.created_at, u.display_name owner
       from portal.files f join portal.users u on u.id = f.owner_user_id
      where f.account_id = $1 and f.tenant_id = $2 and f.state = 'clean'
        and ($3::boolean or f.owner_user_id = $4 or exists (
              select 1 from portal.version_files vf join portal.versions v on v.id = vf.version_id join portal.deliverables d on d.id = v.deliverable_id
              join portal.projects p on p.id = d.project_id where vf.file_id = f.id and v.published_at is not null and p.published))
      order by f.created_at desc limit 200`,
    [ctx.accountId, ctx.tenantId, ctx.isAgency, ctx.user.id],
  );
}
