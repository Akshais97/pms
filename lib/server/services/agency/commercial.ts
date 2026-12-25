import "server-only";
import { one, q } from "../../db";
import { now } from "../../clock";
import { conflict, invalid } from "../../errors";
import { requirePM, requireProject, type AccessCtx } from "../../access";
import { scopeIds, type AgencyCtx } from "../../agency";
import { runCommand } from "../../commands";
import { logActivity } from "../../notify";
import { ledger } from "../scope";
import { noticeAssigned } from "../planning";
import { clientList, peopleByClient } from "./common";
import { unit, words } from "@/lib/shared/agency";

export async function commercial(a: AgencyCtx, period: string, clientId?: string | null) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw invalid({ period: "Choose a month." });
  // Prices are for project managers and admins. A designer on the client doesn't see them.
  const ids = scopeIds(a, clientId).filter((id) => a.accounts.find((x) => x.accountId === id)!.isPM);
  const [lines, making, changes, quotes, projects] = await Promise.all([
    q<{ id: string; account_id: string; category: string; original_units: number; revision: number; approved: number; delivered: number; waiting: number }>(
      `select sl.id, sl.account_id, sl.category, sl.original_units, sl.revision,
              coalesce((select sum(units) from portal.change_requests cr where cr.scope_line_id=sl.id and cr.status='approved'),0)::int approved,
              coalesce((select sum(units) from portal.change_requests cr where cr.scope_line_id=sl.id and cr.status in ('requested','quoted')),0)::int waiting,
              (select count(*)::int from portal.deliveries dv where dv.scope_line_id=sl.id) delivered
         from portal.scope_lines sl where sl.account_id = any($1::uuid[]) and sl.period=$2 order by sl.category`, [ids, period]),
    q<{ account_id: string; category: string; n: number }>(
      `select d.account_id, d.category, count(*)::int n from portal.deliverables d join portal.projects p on p.id=d.project_id
        where d.account_id = any($1::uuid[]) and p.period=$2 and d.archived_at is null and not exists (select 1 from portal.deliveries dv where dv.deliverable_id=d.id) group by 1, 2`, [ids, period]),
    q<{ id: string; account_id: string; client: string; category: string; period: string; units: number; reason: string; status: string; cost_minor: number | null; currency: string | null; schedule_impact: string | null; estimated_minutes: number | null; revision: number; created_at: Date; decided_at: Date | null; decision_note: string | null; requested_by: string; decided_by: string | null; task_id: string | null; project_id: string | null; left: number }>(
      `select cr.id, sl.account_id, a.name client, sl.category, sl.period, cr.units, cr.reason, cr.status, cr.cost_minor, cr.currency, cr.schedule_impact, cr.estimated_minutes, cr.revision, cr.created_at, cr.decided_at, cr.decision_note,
              u.display_name requested_by, x.display_name decided_by, k.id task_id, k.project_id,
              (sl.original_units + coalesce((select sum(units) from portal.change_requests o where o.scope_line_id=sl.id and o.status='approved'),0) - (select count(*) from portal.deliveries dv where dv.scope_line_id=sl.id))::int "left"
         from portal.change_requests cr join portal.scope_lines sl on sl.id=cr.scope_line_id join portal.accounts a on a.id=sl.account_id join portal.users u on u.id=cr.requested_by left join portal.users x on x.id=cr.decided_by
         left join lateral (select id, project_id from portal.tasks k where k.change_request_id=cr.id limit 1) k on true
        where sl.account_id = any($1::uuid[]) and (cr.status in ('requested','quoted') or (cr.status='approved' and k.id is null) or sl.period=$2) order by cr.created_at desc`, [ids, period]),
    q<{ change_id: string; seq: number; cost_minor: number; currency: string; schedule_impact: string; estimated_minutes: number | null; quoted_at: Date; by: string }>(
      `select cq.change_id, cq.seq, cq.cost_minor, cq.currency, cq.schedule_impact, cq.estimated_minutes, cq.quoted_at, u.display_name "by" from portal.change_quotes cq join portal.users u on u.id=cq.quoted_by
         join portal.change_requests cr on cr.id=cq.change_id join portal.scope_lines sl on sl.id=cr.scope_line_id where sl.account_id = any($1::uuid[]) order by cq.seq desc`, [ids]),
    q<{ id: string; account_id: string; name: string }>(`select id, account_id, name from portal.projects where account_id = any($1::uuid[]) order by period desc nulls last, name`, [ids]),
  ]);
  return {
    asOf: now().toISOString(), period, clients: clientList(a).filter((c) => c.isPM), people: await peopleByClient(ids), projects,
    lines: lines.map((l) => ({ id: l.id, accountId: l.account_id, client: a.accounts.find((x) => x.accountId === l.account_id)!.accountName, category: l.category, revision: l.revision, waiting: l.waiting, making: making.find((m) => m.account_id === l.account_id && m.category === l.category)?.n ?? 0, ...ledger(l.original_units, l.approved, l.delivered) })),
    // Creatives in a category nobody contracted this month.
    unplanned: making.filter((m) => !lines.some((l) => l.account_id === m.account_id && l.category === m.category)).map((m) => ({ accountId: m.account_id, client: a.accounts.find((x) => x.accountId === m.account_id)!.accountName, category: m.category, making: m.n })),
    changes: changes.map((c) => ({ ...c, quotes: quotes.filter((x) => x.change_id === c.id) })),
  };
}

/** Turn an approved quote into work, once: a task, and a card on the board for each unit. */
export async function createWork(ctx: AccessCtx, changeId: string, input: { requestId: string; projectId: string; due?: string | null; ownerUserId?: string | null; cards: boolean }) {
  requirePM(ctx);
  const p = await requireProject(ctx, input.projectId);
  return runCommand(ctx, "change.work", input.requestId, { changeId, ...input }, async (c) => {
    const cr = (await c.query<{ status: string; units: number; category: string; reason: string; estimated_minutes: number | null }>(
      `select cr.status, cr.units, sl.category, cr.reason, cr.estimated_minutes from portal.change_requests cr join portal.scope_lines sl on sl.id=cr.scope_line_id where cr.id=$1 and sl.account_id=$2 for update of cr`, [changeId, ctx.accountId])).rows[0];
    if (!cr || cr.status !== "approved") throw conflict("The client needs to approve the quote first.");
    if (await one(`select 1 from portal.tasks where change_request_id=$1`, [changeId], c)) throw conflict("The work for this quote was already created.");
    let owner: string | null = null;
    if (input.ownerUserId) {
      owner = (await one<{ n: string }>(`select u.display_name n from portal.memberships m join portal.users u on u.id=m.user_id where m.account_id=$1 and m.user_id=$2 and m.active and m.revoked_at is null and m.role like 'agency_%'`, [ctx.accountId, input.ownerUserId], c))?.n ?? null;
      if (!owner) throw invalid({ ownerUserId: "Choose someone who works on this client." });
    }
    const title = `${cr.units} extra ${unit(cr.units, cr.category)}`;
    const t = await c.query<{ id: string }>(
      `insert into portal.tasks(tenant_id, account_id, project_id, title, body, workstream, side, shared, owner_user_id, owner_label, original_due, estimated_minutes, change_request_id, sort_order)
       values ($1,$2,$3,$4,$5,'extra','agency',true,$6,$7,$8,$9,$10,(select coalesce(max(sort_order),0)+1 from portal.tasks where project_id=$3)) returning id`,
      [ctx.tenantId, ctx.accountId, p.id, title, cr.reason, input.ownerUserId ?? null, owner, input.due ?? null, cr.estimated_minutes, changeId]);
    const cards = input.cards ? Math.min(cr.units, 40) : 0;
    for (let i = 1; i <= cards; i++) await c.query(
      `insert into portal.deliverables(tenant_id, account_id, project_id, task_id, title, category, created_by, owner_user_id, estimated_minutes) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [ctx.tenantId, ctx.accountId, p.id, t.rows[0].id, cr.units > 1 ? `Extra ${words(cr.category)} ${i} of ${cr.units}` : `Extra ${unit(1, cr.category)}`, cr.category, ctx.user.id, input.ownerUserId ?? null, cr.estimated_minutes == null ? null : Math.round(cr.estimated_minutes / cr.units)]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: p.id, actorId: ctx.user.id, kind: "change.work_created", subjectKind: "task", subjectId: t.rows[0].id, summary: `Approved extra work added to ${p.name}: ${title}` });
    if (input.ownerUserId) await noticeAssigned(c, ctx, { id: t.rows[0].id, title, projectId: p.id, side: "agency", shared: true, userId: input.ownerUserId, revision: 1 });
    return { taskId: t.rows[0].id, projectId: p.id, cards };
  });
}
