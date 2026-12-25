import "server-only";
import { randomUUID } from "node:crypto";
import { one, q } from "../db";
import { now } from "../clock";
import { conflict, invalid, notFound } from "../errors";
import { isUuid, requireAgency, type AccessCtx } from "../access";
import { runCommand } from "../commands";
import { logActivity } from "../notify";

/**
 * Brand Hub: brand assets in simple folders, with revisions. Agency assets are private until an agency user
 * shares a specific revision with the client. A client's own uploads are visible to their account and the agency.
 * Downloads go through readableFile, which applies the same rule.
 */

const FOLDER = /^[\p{L}\p{N}][\p{L}\p{N} &_-]{0,59}$/u;
type Row = { id: string; asset_id: string; asset_revision: number; folder: string; title: string; filename: string; mime: string; bytes: number; sha256: string;
  owner_user_id: string; owner: string; owner_side: string; created_at: Date; client_shared_at: Date | null; shared_by: string | null; superseded_at: Date | null };

export async function listBrandHub(ctx: AccessCtx) {
  const rows = await q<Row>(
    `select f.id, f.asset_id, f.asset_revision, f.folder, f.title, f.filename, f.verified_mime mime, f.bytes, f.sha256, f.owner_user_id, u.display_name owner, u.side owner_side,
            f.created_at, f.client_shared_at, su.display_name shared_by, f.superseded_at
       from portal.files f join portal.users u on u.id=f.owner_user_id left join portal.users su on su.id=f.client_shared_by
      where f.account_id=$1 and f.tenant_id=$2 and f.state='clean' and f.purpose='brand' and f.asset_id is not null
        and ($3::boolean or f.client_shared_at is not null or u.side = 'client')
      order by f.folder, f.title, f.asset_revision desc`,
    [ctx.accountId, ctx.tenantId, ctx.isAgency],
  );
  const assets = new Map<string, { assetId: string; folder: string; title: string; current: ReturnType<typeof shape>; revisions: ReturnType<typeof shape>[] }>();
  function shape(r: Row) {
    return { fileId: r.id, revision: r.asset_revision, filename: r.filename, mime: r.mime, bytes: r.bytes, sha256: r.sha256, owner: r.owner, ownerSide: r.owner_side,
      uploadedAt: r.created_at.toISOString(), visibility: r.owner_side === "client" ? "client_upload" : r.client_shared_at ? "shared" : "agency_only",
      sharedAt: r.client_shared_at?.toISOString() ?? null, sharedBy: r.shared_by, superseded: !!r.superseded_at,
      download: `/api/portal/clients/${ctx.accountId}/files/${r.id}/download` };
  }
  for (const r of rows) {
    const a = assets.get(r.asset_id);
    if (!a) assets.set(r.asset_id, { assetId: r.asset_id, folder: r.folder, title: r.title, current: shape(r), revisions: [shape(r)] });
    else a.revisions.push(shape(r));
  }
  const list = [...assets.values()];
  return { asOf: now().toISOString(), canShare: ctx.isAgency, folders: [...new Set(list.map((a) => a.folder))], assets: list };
}

/** Add a new asset, or a new revision of one. The file must be the actor's clean brand upload. */
export async function addBrandAsset(ctx: AccessCtx, input: { requestId: string; fileId: string; folder?: string; title?: string; assetId?: string }) {
  if (!isUuid(input.fileId)) throw notFound();
  const f = await one<{ id: string; filename: string; asset_id: string | null }>(
    `select id, filename, asset_id from portal.files where id=$1 and account_id=$2 and tenant_id=$3 and owner_user_id=$4 and state='clean' and purpose='brand'`,
    [input.fileId, ctx.accountId, ctx.tenantId, ctx.user.id]);
  if (!f) throw notFound();
  return runCommand(ctx, "brand.add", input.requestId, input, async (c) => {
    if (f.asset_id) throw conflict("This file is already in the Brand Hub.");
    let folder = input.folder?.trim() ?? "", title = input.title?.trim() || f.filename, assetId: string = randomUUID(), revision = 1;
    if (input.assetId) {
      if (!isUuid(input.assetId)) throw notFound();
      const prev = await c.query<{ folder: string; title: string; n: number; side: string }>(
        `select f.folder, f.title, f.asset_revision n, u.side from portal.files f join portal.users u on u.id=f.owner_user_id
          where f.asset_id=$1 and f.account_id=$2 and f.purpose='brand' order by f.asset_revision desc limit 1 for update of f`, [input.assetId, ctx.accountId]);
      const p = prev.rows[0];
      if (!p) throw notFound();
      if (!ctx.isAgency && p.side !== "client") throw notFound(); // clients revise only their own assets
      ({ folder, title } = { folder: p.folder, title: input.title?.trim() || p.title });
      assetId = input.assetId;
      revision = p.n + 1;
      await c.query(`update portal.files set superseded_at=$2 where asset_id=$1 and superseded_at is null`, [assetId, now()]);
    } else if (!FOLDER.test(folder)) throw invalid({ folder: "Name the folder (letters, numbers, spaces)." });
    await c.query(`update portal.files set folder=$2, title=$3, asset_id=$4, asset_revision=$5 where id=$1`, [f.id, folder, title.slice(0, 160), assetId, revision]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: null, actorId: ctx.user.id, kind: "brand.added", subjectKind: "file", subjectId: f.id, summary: `${title} ${revision > 1 ? `revision ${revision}` : "added"} in ${folder}`, clientVisible: !ctx.isAgency });
    return { fileId: f.id, assetId, revision };
  });
}

/** Agency shares (or withdraws) one revision with the client. Nothing is shared by default. */
export async function shareBrandAsset(ctx: AccessCtx, fileId: string, input: { requestId: string; shared: boolean }) {
  requireAgency(ctx);
  if (!isUuid(fileId)) throw notFound();
  const f = await one<{ id: string; title: string; side: string }>(
    `select f.id, f.title, u.side from portal.files f join portal.users u on u.id=f.owner_user_id where f.id=$1 and f.account_id=$2 and f.tenant_id=$3 and f.purpose='brand' and f.asset_id is not null and f.state='clean'`,
    [fileId, ctx.accountId, ctx.tenantId]);
  if (!f) throw notFound();
  if (f.side === "client") throw conflict("Client uploads are already visible to the client.");
  return runCommand(ctx, "brand.share", input.requestId, { fileId, ...input }, async (c) => {
    await c.query(`update portal.files set client_shared_at = case when $2 then coalesce(client_shared_at, $3) else null end, client_shared_by = case when $2 then coalesce(client_shared_by, $4) else null end where id=$1`,
      [f.id, input.shared, now(), ctx.user.id]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: null, actorId: ctx.user.id, kind: input.shared ? "brand.shared" : "brand.unshared", subjectKind: "file", subjectId: f.id, summary: `${f.title} ${input.shared ? "shared with the client" : "no longer shared"}`, clientVisible: input.shared });
    return { fileId: f.id, shared: input.shared };
  });
}
