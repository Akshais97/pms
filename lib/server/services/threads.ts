import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { one, q } from "../db";
import { conflict, invalid, notFound } from "../errors";
import { isUuid, VISIBLE_THREAD_SQL, type AccessCtx } from "../access";
import { attachedText, COMMENT_MAX_FILES } from "@/lib/shared/attachments";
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

export async function listThreads(ctx: AccessCtx, projectId?: string) {
  return q(
    `select t.id, t.title, t.anchor_kind, t.anchor_id, t.project_id, p.name project_name, t.last_seq,
            coalesce(rc.last_seq, 0) read_seq,
            (select count(*)::int from portal.messages m where m.thread_id = t.id and m.seq > coalesce(rc.last_seq,0) and m.author_id <> $4 and m.removed_at is null) unread,
            (select max(created_at) from portal.messages m where m.thread_id = t.id and m.removed_at is null) last_at,
            case when t.anchor_kind = 'pin' then (select pn.version_id from portal.pins pn where pn.id = t.anchor_id) end pin_version_id,
            case when t.anchor_kind in ('pin','version') then (select v.deliverable_id from portal.versions v where v.id = coalesce((select pn.version_id from portal.pins pn where pn.id = t.anchor_id), t.anchor_id)) end deliverable_id
       from portal.threads t join portal.projects p on p.id = t.project_id
       left join portal.read_cursors rc on rc.thread_id = t.id and rc.user_id = $4
      where ${VISIBLE_THREAD_SQL} and ($5::uuid is null or t.project_id = $5)
      order by last_at desc nulls last limit 200`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, ctx.user.id, projectId ?? null],
  );
}

export async function visibleThread(ctx: AccessCtx, id: string, db?: PoolClient) {
  if (!isUuid(id)) throw notFound();
  const t = await one<{ id: string; project_id: string; title: string; last_seq: number; anchor_kind: string }>(
    `select t.id, t.project_id, t.title, t.last_seq, t.anchor_kind from portal.threads t join portal.projects p on p.id = t.project_id where t.id = $4 and ${VISIBLE_THREAD_SQL}`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, id],
    db,
  );
  if (!t) throw notFound();
  return t;
}

export async function getMessages(ctx: AccessCtx, threadId: string, afterSeq = 0) {
  const t = await visibleThread(ctx, threadId);
  const items = await q<ThreadMessage>(
    `select m.id, m.seq, m.body, m.parent_id, m.mentions, m.created_at, m.author_id, u.display_name author, u.side author_side,
            (select w.display_name from portal.messages x join portal.users w on w.id = x.author_id where x.id = m.forwarded_from) forwarded_author,
            coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.filename, 'mime', f.verified_mime, 'bytes', f.bytes) order by array_position(m.attachments, f.id))
                        from portal.files f where f.id = any(m.attachments) and f.state = 'clean'), '[]'::jsonb) attachments
       from portal.messages m join portal.users u on u.id = m.author_id where m.thread_id = $1 and m.seq > $2 and m.removed_at is null order by m.seq limit 200`,
    [t.id, afterSeq],
  );
  const pin = await pinState(ctx,threadId);
  // Sent whole each time: work made from an older message, or one taken back, still reaches a page that is already open.
  const tasks = await q<{ message_id: string; id: string; title: string; stage: string; owner: string | null }>(
    `select k.source_message_id message_id, k.id, k.title, k.stage, coalesce(u.display_name, k.owner_label) owner from portal.tasks k
       join portal.messages m on m.id = k.source_message_id left join portal.users u on u.id = k.owner_user_id
      where m.thread_id = $1 and k.stage <> 'cancelled' and ($2::boolean or k.shared) order by k.created_at`, [t.id, ctx.isAgency]);
  const removed = (await q<{ id: string }>(`select id from portal.messages where thread_id = $1 and removed_at is not null`, [t.id])).map((r) => r.id);
  return { thread: t, items, resolved: pin?.resolved ?? false, tasks, removed, link: threadLink(ctx, t.id, pin), internal: !(await clientCanSee(ctx, t.id)) };
}
export type ThreadMessage = {
  id: string; seq: number; body: string; parent_id: string | null; mentions: string[]; created_at: Date; author_id: string; author: string; author_side: string;
  forwarded_author: string | null; attachments: { id: string; name: string; mime: string; bytes: number }[];
};

/** Whether the client's people can open this conversation. Agency-only ones can't be passed on to them. */
export async function clientCanSee(ctx: AccessCtx, threadId: string, db?: PoolClient) {
  return !!(await one(`select 1 from portal.threads t join portal.projects p on p.id = t.project_id where t.id = $4 and ${VISIBLE_THREAD_SQL}`, [ctx.tenantId, ctx.accountId, false, threadId], db));
}

type Pin = { id: string; version_id: string; deliverable_id: string } | null | undefined;
export const threadLink = (ctx: AccessCtx, threadId: string, pin: Pin) => pin ? `/w/${ctx.accountId}/approvals/${pin.deliverable_id}?version=${pin.version_id}&pin=${pin.id}` : `/w/${ctx.accountId}/inbox?thread=${threadId}`;

export async function pinState(ctx: AccessCtx, threadId: string, db?: PoolClient) {
  return one<{resolved:boolean; id:string; version_id:string; deliverable_id:string; internal:boolean}>(`
    select pn.id,pn.version_id,v.deliverable_id,pn.internal,
      (select count(*) % 2 = 1 from portal.activity a where a.subject_id=pn.id and a.subject_kind='pin'
        and a.account_id=$2 and a.kind in ('pin.resolved','pin.reopened')) resolved
    from portal.pins pn join portal.versions v on v.id=pn.version_id where pn.thread_id=$1`,[threadId,ctx.accountId],db);
}

export async function postMessageTx(c: PoolClient, ctx: AccessCtx, threadId: string, input: { body: string; mentions: string[]; parentId: string | null; attachments?: string[]; forwardedFrom?: string }, link: string) {
  const files = await attachable(c, ctx, input.attachments ?? [], !!input.forwardedFrom);
  // A message that is only files still says what it holds, for notices and search.
  const body = input.body.trim() || (files.length ? attachedText(files.map((f) => f.filename)) : "");
  if (!body) throw invalid({ body: "Write a message or attach a file first." });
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
    `insert into portal.messages(thread_id, seq, author_id, parent_id, body, mentions, attachments, forwarded_from) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id, created_at`,
    [threadId, seq, ctx.user.id, input.parentId, body, mentions, files.map((f) => f.id), input.forwardedFrom ?? null],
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
      title: `${ctx.user.displayName} mentioned you`, body: `In ${t.rows[0].title}`, link: `${link}&m=${m.rows[0].id}`, eventKey: `message:${m.rows[0].id}:mention`, email: false,
    });
  }
  return { id: m.rows[0].id, seq, createdAt: m.rows[0].created_at };
}

/** Files a person may send: their own finished comment uploads. A forward passes on files the reader could already open. */
async function attachable(c: PoolClient, ctx: AccessCtx, ids: string[], forwarding: boolean) {
  if (!ids.length) return [];
  if (ids.length > COMMENT_MAX_FILES) throw invalid({ attachments: `Attach up to ${COMMENT_MAX_FILES} files at a time.` });
  if (!ids.every(isUuid) || new Set(ids).size !== ids.length) throw invalid({ attachments: "Check the files you attached." });
  const r = await c.query<{ id: string; filename: string }>(
    `select id, filename from portal.files where id = any($1::uuid[]) and tenant_id=$2 and account_id=$3 and state='clean' and from_comment and ($4::boolean or owner_user_id=$5) order by array_position($1::uuid[], id)`,
    [ids, ctx.tenantId, ctx.accountId, forwarding, ctx.user.id]);
  if (r.rowCount !== ids.length) throw invalid({ attachments: "A file isn't ready or is no longer available. Remove it and attach it again." });
  return r.rows;
}

export async function postMessage(ctx: AccessCtx, threadId: string, input: { requestId: string; body: string; mentions: string[]; parentId: string | null; attachments?: string[] }) {
  const t = await visibleThread(ctx, threadId);
  return runCommand(ctx, "message.post", input.requestId, { threadId, ...input }, async (c) => {
    await c.query("select id from portal.pins where thread_id=$1 for update",[threadId]);
    const pin = await pinState(ctx,threadId,c);
    if (pin?.resolved) throw conflict("Reopen this comment in Approval Studio to reply.");
    if (pin?.internal && input.mentions.length) {
      const outside = await c.query(`select 1 from portal.memberships where account_id=$1 and user_id = any($2::uuid[]) and role like 'client_%'`, [ctx.accountId, input.mentions.filter(isUuid)]);
      if (outside.rowCount) throw invalid({ mentions: "This is an internal comment. Mention agency colleagues only." });
    }
    return postMessageTx(c,ctx,t.id,input,threadLink(ctx,t.id,pin));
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
