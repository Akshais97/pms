import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { one, q } from "../db";
import { conflict, invalid, notFound } from "../errors";
import { isUuid, type AccessCtx } from "../access";
import { runCommand } from "../commands";
import { queueNotice } from "../notify";

export async function ensureThread(c: PoolClient, ctx: AccessCtx, t: { projectId: string; anchorKind: "project" | "task" | "version" | "pin"; anchorId: string | null; title: string }) {
  const r = await c.query<{ id: string }>(
    `insert into portal.threads(tenant_id, account_id, project_id, anchor_kind, anchor_id, title) values ($1,$2,$3,$4,$5,$6)
     on conflict (anchor_kind, anchor_id) do update set title = portal.threads.title returning id`,
    [ctx.tenantId, ctx.accountId, t.projectId, t.anchorKind, t.anchorId ?? randomUUID(), t.title],
  );
  return r.rows[0];
}

/**
 * Visibility of a thread for this context. Clients need a published project, plus: a shared task (task threads),
 * or a published version (version and pin threads). Agency members see all threads of their account.
 */
const VISIBLE_THREAD_SQL = `
  t.tenant_id = $1 and t.account_id = $2 and ($3::boolean or (
    p.published and (
      t.anchor_kind = 'project'
      or (t.anchor_kind = 'task' and exists (select 1 from portal.tasks k where k.id = t.anchor_id and k.shared))
      or (t.anchor_kind = 'version' and exists (select 1 from portal.versions v where v.id = t.anchor_id and v.published_at is not null))
      or (t.anchor_kind = 'pin' and exists (select 1 from portal.pins pn join portal.versions v on v.id = pn.version_id where pn.id = t.anchor_id and v.published_at is not null))
    )))`;

export async function listThreads(ctx: AccessCtx, projectId?: string) {
  return q(
    `select t.id, t.title, t.anchor_kind, t.anchor_id, t.project_id, p.name project_name, t.last_seq,
            coalesce(rc.last_seq, 0) read_seq,
            (select count(*)::int from portal.messages m where m.thread_id = t.id and m.seq > coalesce(rc.last_seq,0) and m.author_id <> $4) unread,
            (select max(created_at) from portal.messages m where m.thread_id = t.id) last_at,
            case when t.anchor_kind = 'pin' then (select pn.version_id from portal.pins pn where pn.id = t.anchor_id) end pin_version_id,
            case when t.anchor_kind in ('pin','version') then (select v.deliverable_id from portal.versions v where v.id = coalesce((select pn.version_id from portal.pins pn where pn.id = t.anchor_id), t.anchor_id)) end deliverable_id
       from portal.threads t join portal.projects p on p.id = t.project_id
       left join portal.read_cursors rc on rc.thread_id = t.id and rc.user_id = $4
      where ${VISIBLE_THREAD_SQL} and ($5::uuid is null or t.project_id = $5)
      order by last_at desc nulls last limit 200`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, ctx.user.id, projectId ?? null],
  );
}

async function visibleThread(ctx: AccessCtx, id: string, db?: PoolClient) {
  if (!isUuid(id)) throw notFound();
  const t = await one<{ id: string; project_id: string; title: string; last_seq: number }>(
    `select t.id, t.project_id, t.title, t.last_seq from portal.threads t join portal.projects p on p.id = t.project_id where t.id = $4 and ${VISIBLE_THREAD_SQL}`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, id],
    db,
  );
  if (!t) throw notFound();
  return t;
}

export async function getMessages(ctx: AccessCtx, threadId: string, afterSeq = 0) {
  const t = await visibleThread(ctx, threadId);
  const items = await q(
    `select m.id, m.seq, m.body, m.parent_id, m.mentions, m.created_at, m.author_id, u.display_name author, u.side author_side
       from portal.messages m join portal.users u on u.id = m.author_id where m.thread_id = $1 and m.seq > $2 order by m.seq limit 200`,
    [t.id, afterSeq],
  );
  const pin = await pinState(ctx,threadId);
  return { thread: t, items, resolved: pin?.resolved ?? false };
}

async function pinState(ctx: AccessCtx, threadId: string, db?: PoolClient) {
  return one<{resolved:boolean; id:string; version_id:string; deliverable_id:string}>(`
    select pn.id,pn.version_id,v.deliverable_id,
      (select count(*) % 2 = 1 from portal.activity a where a.subject_id=pn.id and a.subject_kind='pin'
        and a.account_id=$2 and a.kind in ('pin.resolved','pin.reopened')) resolved
    from portal.pins pn join portal.versions v on v.id=pn.version_id where pn.thread_id=$1`,[threadId,ctx.accountId],db);
}

export async function postMessageTx(c: PoolClient, ctx: AccessCtx, threadId: string, input: { body: string; mentions: string[]; parentId: string | null }, link: string) {
  const body = input.body.trim();
  if (!body) throw invalid({ body: "Write a message first." });
  if (body.length > 5000) throw invalid({ body: "Keep messages under 5,000 characters." });
  const mentions = [...new Set(input.mentions)];
  if (!mentions.every(isUuid)) throw invalid({ mentions: "Check the people you mentioned." });
  if (mentions.length) {
    const ok = await c.query(`select count(*)::int n from portal.memberships where account_id=$1 and tenant_id=$2 and user_id = any($3::uuid[]) and active and revoked_at is null`, [ctx.accountId, ctx.tenantId, mentions]);
    if (ok.rows[0].n !== mentions.length) throw invalid({ mentions: "You can only mention people on this account." });
  }
  if (input.parentId) {
    if (!isUuid(input.parentId)) throw invalid({ parentId: "That reply target doesn't exist." });
    const p = await c.query(`select 1 from portal.messages where id=$1 and thread_id=$2`, [input.parentId, threadId]);
    if (!p.rowCount) throw invalid({ parentId: "That reply target isn't in this conversation." });
  }
  const t = await c.query<{ last_seq: number; title: string }>(`update portal.threads set last_seq = last_seq + 1 where id=$1 returning last_seq, title`, [threadId]);
  const seq = t.rows[0].last_seq;
  const m = await c.query<{ id: string; created_at: Date }>(
    `insert into portal.messages(thread_id, seq, author_id, parent_id, body, mentions) values ($1,$2,$3,$4,$5,$6) returning id, created_at`,
    [threadId, seq, ctx.user.id, input.parentId, body, mentions],
  );
  // The sender has read their own message.
  await c.query(
    `insert into portal.read_cursors(user_id, thread_id, last_seq) values ($1,$2,$3)
     on conflict (user_id, thread_id) do update set last_seq = greatest(portal.read_cursors.last_seq, excluded.last_seq), updated_at = now()`,
    [ctx.user.id, threadId, seq],
  );
  if (mentions.length) {
    await queueNotice(c, {
      tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: mentions, excludeUserId: ctx.user.id, kind: "mention",
      title: `${ctx.user.displayName} mentioned you`, body: `In ${t.rows[0].title}`, link, eventKey: `message:${m.rows[0].id}:mention`, email: false,
    });
  }
  return { id: m.rows[0].id, seq, createdAt: m.rows[0].created_at };
}

export async function postMessage(ctx: AccessCtx, threadId: string, input: { requestId: string; body: string; mentions: string[]; parentId: string | null }) {
  const t = await visibleThread(ctx, threadId);
  return runCommand(ctx, "message.post", input.requestId, { threadId, ...input }, async (c) => {
    await c.query("select id from portal.pins where thread_id=$1 for update",[threadId]);
    const pin = await pinState(ctx,threadId,c);
    if (pin?.resolved) throw conflict("Reopen this comment in Approval Studio to reply.");
    const link = pin ? `/w/${ctx.accountId}/approvals/${pin.deliverable_id}?version=${pin.version_id}&pin=${pin.id}`
      : `/w/${ctx.accountId}/inbox?thread=${t.id}`;
    return postMessageTx(c,ctx,t.id,input,link);
  });
}

/** Monotonic per-user read cursor. */
export async function markRead(ctx: AccessCtx, threadId: string, lastSeq: number) {
  const t = await visibleThread(ctx, threadId);
  const seq = Math.max(0, Math.min(Math.floor(lastSeq), t.last_seq));
  await q(
    `insert into portal.read_cursors(user_id, thread_id, last_seq) values ($1,$2,$3)
     on conflict (user_id, thread_id) do update set last_seq = greatest(portal.read_cursors.last_seq, excluded.last_seq), updated_at = now()`,
    [ctx.user.id, t.id, seq],
  );
  return { threadId: t.id, lastSeq: seq };
}

export async function threadForProject(ctx: AccessCtx, c: PoolClient, projectId: string, title: string) {
  return ensureThread(c, ctx, { projectId, anchorKind: "project", anchorId: projectId, title });
}
