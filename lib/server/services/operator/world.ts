import "server-only";
import { q } from "../../db";
import { now } from "../../clock";
import { notFound } from "../../errors";
import type { SessionUser } from "../../auth";
import { accountMembers, resolveAccount, type AccessCtx } from "../../access";
import { accountOf, agencyCtx, type AgencyCtx } from "../../agency";
import type { WorkCalendar } from "../../calendar";
import { accountCalendar } from "../workspace";
import { team } from "../agency/team";

/** Who is asking and which clients they may touch. A client only ever acts inside the account they have open. */
export type Actor = { user: SessionUser; tenantId: string; agency: AgencyCtx | null; accounts: AccessCtx[]; here: AccessCtx | null };
export async function actorFor(user: SessionUser, clientId?: string | null): Promise<Actor> {
  if (user.side === "agency") {
    const a = await agencyCtx(user);
    return { user, tenantId: a.tenantId, agency: a, accounts: a.accounts, here: clientId ? accountOf(a, clientId) : a.accounts.length === 1 ? a.accounts[0] : null };
  }
  if (!clientId) throw notFound();
  const ctx = await resolveAccount(user, clientId);
  return { user, tenantId: ctx.tenantId, agency: null, accounts: [ctx], here: ctx };
}
export const ctxOf = (a: Actor, accountId: string | null) => { const c = a.accounts.find((x) => x.accountId === accountId); if (!c) throw notFound(); return c; };

export type Row = {
  key: string; kind: "task" | "creative"; id: string; accountId: string; client: string; title: string; projectId: string; project: string; type: string; side: string; stage: string; open: boolean;
  /** The client can see this work and its date. */
  shared: boolean; ownerId: string | null; owner: string | null; revision: number; start: Date | null; original: Date | null; agreed: Date | null; internal: Date | null; due: Date | null;
  duration: number | null; dependsOn: string[]; version: string | null; reviewer: string | null; linked: boolean;
};
/** Work this person can already see, and nothing else. */
export async function workRows(a: Actor): Promise<Row[]> {
  const ids = a.accounts.map((x) => x.accountId), agency = !!a.agency;
  return q<Row>(
    `select 'task:'||k.id "key", 'task' kind, k.id, k.account_id "accountId", ac.name client, k.title, k.project_id "projectId", p.name project, coalesce(k.workstream,'') "type", k.side, k.stage,
            k.stage not in ('complete','cancelled') "open", (k.shared and p.published) shared, k.owner_user_id "ownerId", coalesce(u.display_name, k.owner_label) "owner", k.revision, k.planned_start "start",
            k.original_due original, k.agreed_due agreed, case when $3 then k.internal_due end internal, case when $3 then coalesce(k.internal_due, k.agreed_due, k.original_due) else coalesce(k.agreed_due, k.original_due) end due,
            k.duration_minutes duration, coalesce(k.depends_on, '{}') "dependsOn", null "version", null reviewer,
            (exists (select 1 from portal.briefs b where b.task_id=k.id and b.closed_at is null) or exists (select 1 from portal.deliverables d where d.task_id=k.id and d.archived_at is null)) linked
       from portal.tasks k join portal.projects p on p.id=k.project_id join portal.accounts ac on ac.id=k.account_id left join portal.users u on u.id=k.owner_user_id
      where k.tenant_id=$1 and k.account_id = any($2::uuid[]) and ($3 or (k.shared and p.published))
     union all
     select 'creative:'||d.id, 'creative', d.id, d.account_id, ac.name, d.title, d.project_id, p.name, d.category, 'agency', coalesce(v.status,'making'),
            coalesce(v.status,'') <> 'approved', v.published_at is not null, case when $3 then d.owner_user_id end, case when $3 then u.display_name end, d.revision, null, null, null, case when $3 then d.internal_due end,
            case when $3 then coalesce(d.revision_due_at, d.internal_due) end, null, '{}', v.status, r.display_name, false
       from portal.deliverables d join portal.projects p on p.id=d.project_id join portal.accounts ac on ac.id=d.account_id left join portal.users u on u.id=d.owner_user_id
       left join lateral (select x.status, x.reviewer_user_id, x.published_at from portal.versions x where x.deliverable_id=d.id and ($3 or x.published_at is not null) order by x.seq desc limit 1) v on true
       left join portal.users r on r.id=v.reviewer_user_id
      where d.tenant_id=$1 and d.account_id = any($2::uuid[]) and d.archived_at is null and ($3 or v.published_at is not null)`, [a.tenantId, ids, agency]);
}

export type Person = { id: string; name: string; side: string; title: string | null; /** Minutes booked and available this week. */ load: number | null; capacity: number | null; unestimated: number; away: boolean };
export type World = {
  actor: Actor; now: Date; rows: Row[]; row: (key: string | null) => Row | null; people: (accountId: string) => Person[]; projects: (accountId: string) => { id: string; name: string }[]; calendar: (accountId: string) => WorkCalendar | null;
};
/** One snapshot for the whole request, so every step of a plan is worked out from the same facts. */
export async function world(a: Actor): Promise<World> {
  const ids = a.accounts.map((x) => x.accountId);
  const [rows, projects, week, members, cals] = await Promise.all([
    workRows(a),
    q<{ id: string; name: string; account_id: string }>(`select p.id, p.name, p.account_id from portal.projects p where p.tenant_id=$1 and p.account_id = any($2::uuid[]) and ($3 or p.published) order by p.created_at desc`, [a.tenantId, ids, !!a.agency]),
    a.agency ? team(a.agency) : null,
    Promise.all(a.accounts.map(async (c) => [c.accountId, await accountMembers(c)] as const)),
    Promise.all(a.accounts.map(async (c) => [c.accountId, await accountCalendar(c)] as const)),
  ]);
  const loads = new Map((week?.people ?? []).map((p) => [p.id, p])), byKey = new Map(rows.map((r) => [r.key, r])), today = week?.today ?? "";
  const people = new Map(members.map(([id, list]) => [id, list.map((m): Person => {
    const l = loads.get(m.id);
    return { id: m.id, name: m.display_name, side: m.side, title: l?.title ?? null, load: l?.load ?? null, capacity: l?.capacity ?? null, unestimated: l?.unestimated ?? 0, away: !!l?.absences.some((x) => x.starts_on <= today && x.ends_on >= today) };
  })]));
  return { actor: a, now: now(), rows, row: (k) => (k ? (byKey.get(k) ?? null) : null), people: (id) => people.get(id) ?? [], projects: (id) => projects.filter((p) => p.account_id === id), calendar: (id) => cals.find(([x]) => x === id)?.[1] ?? null };
}
