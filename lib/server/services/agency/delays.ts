import "server-only";
import type { PoolClient } from "pg";
import { one, q } from "../../db";
import { now } from "../../clock";
import { conflict, forbidden, invalid, notFound } from "../../errors";
import { isUuid, requireClient, requirePM, type AccessCtx } from "../../access";
import { runCommand } from "../../commands";
import { accountPMs, logActivity, queueNotice } from "../../notify";
import { workingMinutesBetween, type WorkCalendar } from "../../calendar";
import { delayKind, mergeSpans } from "@/lib/shared/delays";

type Row = { id: string; account_id: string; project_id: string | null; project: string | null; side: string; cause: string; due_at: Date; opened_at: Date; resolved_at: Date | null; resolution: string | null; voided_at: Date | null; episode_key: string; disputed_at: Date | null; dispute_closed_at: Date | null; client_sees: boolean };
async function delay(ctx: AccessCtx, id: string, c?: PoolClient) {
  if (!isUuid(id)) throw notFound();
  const b = await one<Row>(
    `select b.id, b.account_id, b.project_id, p.name project, b.side, b.cause, b.due_at, b.opened_at, b.resolved_at, b.resolution, b.voided_at, b.episode_key, b.disputed_at, b.dispute_closed_at,
            ((b.project_id is null or p.published) and (k.id is null or k.shared)) client_sees
       from portal.blockers b left join portal.projects p on p.id=b.project_id left join portal.tasks k on k.id=b.task_id
      where b.id=$1 and b.tenant_id=$2 and b.account_id=$3 ${c ? "for update of b" : ""}`, [id, ctx.tenantId, ctx.accountId], c);
  if (!b || (!ctx.isAgency && (!b.client_sees || b.voided_at))) throw notFound();
  return b;
}
const instant = (v: string, field: string) => {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw invalid({ [field]: "Choose a valid date and time." });
  return d;
};

/**
 * Correct a delay that was recorded wrongly: whose side it was, when it started or ended, or that it never
 * happened. Project managers and admins only, always with a reason. The original values are kept.
 */
export async function correctDelay(ctx: AccessCtx, id: string, input: { requestId: string; side?: "client" | "agency" | "external"; startedAt?: string; endedAt?: string | null; notADelay?: boolean; reason: string }) {
  requirePM(ctx);
  await delay(ctx, id);
  const reason = input.reason.trim();
  if (!reason) throw invalid({ reason: "Say why this is being corrected." });
  return runCommand(ctx, "delay.correct", input.requestId, { id, ...input }, async (c) => {
    const b = await delay(ctx, id, c);
    const at = now();
    const before = { side: b.side, startedAt: b.opened_at.toISOString(), endedAt: b.resolved_at?.toISOString() ?? null, notADelay: !!b.voided_at };
    const after = {
      side: input.side ?? b.side,
      startedAt: (input.startedAt ? instant(input.startedAt, "startedAt") : b.opened_at).toISOString(),
      endedAt: input.endedAt === undefined ? before.endedAt : input.endedAt ? instant(input.endedAt, "endedAt").toISOString() : null,
      notADelay: input.notADelay ?? before.notADelay,
    };
    if (JSON.stringify(before) === JSON.stringify(after)) throw invalid({ reason: "Change the side or a time, or mark it as not a delay." });
    if (after.startedAt > at.toISOString()) throw invalid({ startedAt: "The start can't be in the future." });
    if (after.endedAt && (after.endedAt < after.startedAt || after.endedAt > at.toISOString())) throw invalid({ endedAt: "The end must be after the start and not in the future." });
    await c.query(`update portal.blockers set side=$2, opened_at=$3, resolved_at=$4, resolution=case when $4::timestamptz is null then null else coalesce(resolution, 'Corrected by the agency') end,
        voided_at=case when $5 then coalesce(voided_at, $6::timestamptz) else null end, dispute_closed_at=case when disputed_at is not null then coalesce(dispute_closed_at, $6) end,
        dispute_answer=case when disputed_at is not null and dispute_closed_at is null then $7 else dispute_answer end where id=$1`,
      [b.id, after.side, after.startedAt, after.endedAt, after.notADelay, at, reason]);
    await c.query(`insert into portal.blocker_corrections(blocker_id, before, after, reason, corrected_by, corrected_at) values ($1,$2,$3,$4,$5,$6)`, [b.id, JSON.stringify(before), JSON.stringify(after), reason, ctx.user.id, at]);
    if (after.notADelay || after.endedAt) await c.query(`update portal.outbox set status='cancelled' where account_id=$1 and status='pending' and dedupe_key like $2`, [ctx.accountId, `blocker:${b.id}:%`]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: b.project_id, actorId: ctx.user.id, kind: "delay.corrected", subjectKind: "blocker", subjectId: b.id, summary: `Delay corrected (${after.notADelay ? "not a delay" : `${after.side} side`}): ${b.cause.slice(0, 120)}`, clientVisible: b.client_sees });
    if (b.client_sees) await tellClient(c, ctx, b, `Delay corrected: ${b.cause.slice(0, 70)}`, reason, "corrected", at);
    return { id: b.id, ...after };
  });
}

async function tellClient(c: PoolClient, ctx: AccessCtx, b: Row, title: string, body: string, what: string, at: Date) {
  const people = (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and active and revoked_at is null and role like 'client_%'`, [ctx.accountId])).rows.map((r) => r.user_id);
  await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: people, kind: "delay.updated", title, body, link: b.project_id ? `/w/${ctx.accountId}/timeline?project=${b.project_id}&blocker=${b.id}` : `/w/${ctx.accountId}/briefs`, eventKey: `delay:${b.id}:${what}:${at.toISOString()}`, email: false });
}

/** The client says a delay is wrong. It stays on record until a project manager answers. */
export async function disputeDelay(ctx: AccessCtx, id: string, input: { requestId: string; note: string }) {
  requireClient(ctx);
  await delay(ctx, id);
  if (!input.note.trim()) throw invalid({ note: "Say what is wrong with this delay." });
  return runCommand(ctx, "delay.dispute", input.requestId, { id, ...input }, async (c) => {
    const b = await delay(ctx, id, c);
    if (b.disputed_at && !b.dispute_closed_at) throw conflict("Your agency is already looking at this.");
    const at = now();
    await c.query(`update portal.blockers set disputed_at=$2, disputed_by=$3, dispute_note=$4, dispute_answer=null, dispute_closed_at=null where id=$1`, [b.id, at, ctx.user.id, input.note.trim()]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: b.project_id, actorId: ctx.user.id, kind: "delay.disputed", subjectKind: "blocker", subjectId: b.id, summary: `${ctx.user.displayName} questioned a delay: ${b.cause.slice(0, 120)}` });
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: await accountPMs(c, ctx.accountId, ctx.tenantId), kind: "delay.disputed", title: `Delay questioned: ${b.cause.slice(0, 70)}`, body: `${ctx.user.displayName}: ${input.note.trim()}`, link: `/agency/schedule?client=${ctx.accountId}&view=delays&delay=${b.id}`, eventKey: `delay:${b.id}:disputed:${at.toISOString()}` });
    return { id: b.id, disputedAt: at.toISOString() };
  });
}

/** Keep the delay as it is and tell the client why. */
export async function answerDispute(ctx: AccessCtx, id: string, input: { requestId: string; answer: string }) {
  requirePM(ctx);
  await delay(ctx, id);
  if (!input.answer.trim()) throw invalid({ answer: "Write a reply for the client." });
  return runCommand(ctx, "delay.answer", input.requestId, { id, ...input }, async (c) => {
    const b = await delay(ctx, id, c);
    if (!b.disputed_at || b.dispute_closed_at) throw conflict("There is no open question on this delay.");
    const at = now();
    await c.query(`update portal.blockers set dispute_answer=$2, dispute_closed_at=$3 where id=$1`, [b.id, input.answer.trim(), at]);
    await tellClient(c, ctx, b, `Reply about a delay: ${b.cause.slice(0, 70)}`, input.answer.trim(), "answered", at);
    return { id: b.id };
  });
}

/** Delay records across clients, newest first. Reads only the accounts passed in. */
export async function listDelays(ids: string[], opts: { open?: boolean; projectId?: string | null; limit?: number } = {}) {
  const rows = await q<Row & { client: string; next_action: string; owner: string | null; dispute_note: string | null; dispute_answer: string | null; task_id: string | null; brief_id: string | null; deliverable_id: string | null }>(
    `select b.id, b.account_id, a.name client, b.project_id, p.name project, b.side, b.cause, b.next_action, b.due_at, b.opened_at, b.resolved_at, b.resolution, b.voided_at, b.episode_key,
            b.disputed_at, b.dispute_note, b.dispute_answer, b.dispute_closed_at, u.display_name "owner", b.task_id, b.brief_id, b.deliverable_id,
            ((b.project_id is null or p.published) and (k.id is null or k.shared)) client_sees
       from portal.blockers b join portal.accounts a on a.id=b.account_id left join portal.projects p on p.id=b.project_id left join portal.tasks k on k.id=b.task_id left join portal.users u on u.id=b.owner_user_id
      where b.account_id = any($1::uuid[]) and ($2::boolean is not true or (b.resolved_at is null and b.voided_at is null)) and ($3::uuid is null or b.project_id=$3)
      order by (b.disputed_at is not null and b.dispute_closed_at is null) desc, (b.resolved_at is null and b.voided_at is null) desc, b.opened_at desc limit $4`,
    [ids, opts.open ?? null, opts.projectId ?? null, opts.limit ?? 100]);
  const fixes = rows.length
    ? await q<{ blocker_id: string; before: { side: string; startedAt: string; endedAt: string | null; notADelay: boolean }; after: { side: string; startedAt: string; endedAt: string | null; notADelay: boolean }; reason: string; corrected_at: Date; by: string }>(
        `select x.blocker_id, x.before, x.after, x.reason, x.corrected_at, u.display_name "by" from portal.blocker_corrections x join portal.users u on u.id=x.corrected_by where x.blocker_id = any($1::uuid[]) order by x.corrected_at`, [rows.map((r) => r.id)])
    : [];
  return rows.map(({ episode_key, ...r }) => ({ ...r, kind: delayKind(episode_key), corrections: fixes.filter((f) => f.blocker_id === r.id) }));
}

/** Working time lost per side inside a period. Delays that overlap on the same side count the clock once. */
export function lostMinutes(rows: { side: string; opened_at: Date; resolved_at: Date | null; voided_at?: Date | null }[], cal: WorkCalendar, from: Date, to: Date, at: Date) {
  const out: Record<string, number> = {};
  const until = Math.min(to.getTime(), at.getTime());
  for (const side of ["client", "agency", "external"]) {
    const spans = mergeSpans(rows.filter((r) => r.side === side && !r.voided_at).map((r) => ({ from: Math.max(r.opened_at.getTime(), from.getTime()), to: Math.min(r.resolved_at?.getTime() ?? until, until) })));
    out[side] = spans.reduce((n, s) => n + workingMinutesBetween(new Date(s.from), new Date(s.to), cal), 0);
  }
  return out as { client: number; agency: number; external: number };
}
export const assertPMSomewhere = (ok: boolean) => { if (!ok) throw forbidden("Only a project manager or an admin can open this."); };
