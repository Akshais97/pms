import "server-only";
import { q } from "../../db";
import { now } from "../../clock";
import { notFound } from "../../errors";
import { isUuid, requireAgency, requirePM, type AccessCtx } from "../../access";
import type { AgencyCtx } from "../../agency";
import { runCommand } from "../../commands";
import { workingMinutesBetween, WORKDAY_MINUTES, type WorkCalendar } from "../../calendar";
import { ENOUGH, erosion, learn, realistic, type Rate, type RealTask, type Sample } from "../../realistic";
import { CycleError } from "../../schedule";
import { accountCalendar } from "../workspace";
import { clientList } from "./common";

const stream = (s: string | null) => (s ?? "").trim().toLowerCase() || "general";
const word = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Finished work across the agency, as past items to learn from. */
async function history(tenantId: string, cal: WorkCalendar) {
  const [work, inputs, answers] = await Promise.all([
    q<{ id: string; title: string; account_id: string; client: string; workstream: string | null; began: Date; planned: number | null; planned_start: Date | null; original_due: Date | null; actual_at: Date }>(
      `select k.id, k.title, k.account_id, a.name client, k.workstream, coalesce(k.started_at, k.planned_start) began, k.duration_minutes planned, k.planned_start, k.original_due, k.actual_at
         from portal.tasks k join portal.accounts a on a.id=k.account_id
        where k.tenant_id=$1 and k.side='agency' and k.stage='complete' and k.actual_at > coalesce(k.started_at, k.planned_start) and k.actual_at > $2::timestamptz - interval '18 months' order by k.actual_at desc limit 600`, [tenantId, now()]),
    q<{ id: string; title: string; account_id: string; client: string; due: Date; actual_at: Date }>(
      `select k.id, k.title, k.account_id, a.name client, coalesce(k.agreed_due, k.original_due) due, k.actual_at from portal.tasks k join portal.accounts a on a.id=k.account_id
        where k.tenant_id=$1 and k.side='client' and k.stage='complete' and k.duration_minutes is null and k.actual_at is not null and coalesce(k.agreed_due, k.original_due) is not null order by k.actual_at desc limit 300`, [tenantId]),
    q<{ id: string; title: string; account_id: string; client: string; sent: Date; at: Date }>(
      `select x.id, d.title||' V'||v.seq title, d.account_id, a.name client, v.published_at sent, x.decided_at at from portal.decisions x join portal.versions v on v.id=x.version_id join portal.deliverables d on d.id=v.deliverable_id join portal.accounts a on a.id=d.account_id
        where d.tenant_id=$1 and v.published_at < x.decided_at order by x.decided_at desc limit 300`, [tenantId]),
  ]);
  const out = new Map<string, Sample[]>();
  const add = (key: string, s: Sample) => out.set(key, [...(out.get(key) ?? []), s]);
  for (const w of work) {
    const planned = w.planned ?? (w.planned_start && w.original_due ? workingMinutesBetween(w.planned_start, w.original_due, cal) : null), took = workingMinutesBetween(w.began, w.actual_at, cal);
    if (planned && planned >= 15 && took > 0) add(`work:${stream(w.workstream)}`, { id: w.id, title: w.title, accountId: w.account_id, client: w.client, planned, took, value: took / planned, at: w.actual_at });
  }
  for (const i of inputs) { const late = workingMinutesBetween(i.due, i.actual_at, cal); add("client:input", { id: i.id, title: i.title, accountId: i.account_id, client: i.client, planned: null, took: late, value: late, at: i.actual_at }); }
  for (const r of answers) { const took = workingMinutesBetween(r.sent, r.at, cal); add("client:answer", { id: r.id, title: r.title, accountId: r.account_id, client: r.client, planned: null, took, value: took, at: r.at }); }
  return out;
}

/**
 * Realistic finishes for one client's open work, with the past items behind each one. `skip` replays the sum without
 * some of them; nothing is saved. Agency only: the client sees agreed dates, never a private doubt about them.
 */
export async function realisticView(a: AgencyCtx, ctx: AccessCtx, skip?: string[]) {
  requireAgency(ctx);
  const cal = await accountCalendar(ctx);
  if (!cal) return { day: null, tasks: [], rates: [] };
  const [rows, past] = await Promise.all([
    q<{ id: string; title: string; project_id: string; side: string; stage: string; depends_on: string[]; duration_minutes: number | null; planned_start: Date | null; started_at: Date | null; original_due: Date | null; agreed_due: Date | null; actual_at: Date | null; workstream: string | null }>(
      `select id, title, project_id, side, stage, depends_on, duration_minutes, planned_start, started_at, original_due, agreed_due, actual_at, workstream from portal.tasks where account_id=$1 and tenant_id=$2 and stage <> 'cancelled'`, [ctx.accountId, ctx.tenantId]),
    history(ctx.tenantId, cal),
  ]);
  const day = WORKDAY_MINUTES(cal), ids = new Map(rows.map((r) => [r.id, r.project_id])), left = skip && new Set(skip);
  const keyOf = (r: (typeof rows)[number]) => (r.side === "agency" ? `work:${stream(r.workstream)}` : r.side !== "client" ? null : r.duration_minutes == null ? "client:input" : "client:answer");
  const rates = new Map<string, Rate>();
  for (const k of new Set(rows.map(keyOf))) if (k) rates.set(k, learn(k, k.startsWith("work:") ? "ratio" : k === "client:input" ? "late" : "response", past.get(k) ?? [], ctx.accountId, day, left));
  const tasks: RealTask[] = rows.map((r) => ({
    id: r.id, title: r.title, dependsOn: (r.depends_on ?? []).filter((d) => ids.get(d) === r.project_id), durationMinutes: r.duration_minutes, isInput: r.side === "client" && r.duration_minutes == null,
    inputDue: r.agreed_due ?? r.original_due, plannedStart: r.started_at ?? r.planned_start, actualFinish: r.actual_at, rate: keyOf(r),
  }));
  let real;
  try { real = realistic(tasks, rates, cal, now()); } catch (e) { if (e instanceof CycleError) return { day, tasks: [], rates: [] }; throw e; }
  const mine = new Set(a.ids), title = new Map(rows.map((r) => [r.id, r.title]));
  const label = (r: Rate) => (r.key === "client:input" ? `${ctx.accountName} sends what we ask for` : r.key === "client:answer" ? `${ctx.accountName} answers a review` : r.key === "work:general" ? "Tasks like this" : `${word(r.key.slice(5))} tasks`);
  return {
    day,
    tasks: rows.filter((r) => !r.actual_at).flatMap((r) => { const x = real.get(r.id)!; return x.learned ? [{ id: r.id, finish: x.finish.toISOString(), start: x.start.toISOString(), planned: x.planned, minutes: x.minutes, rate: x.rate, after: x.drivenBy && title.get(x.drivenBy)! }] : []; }),
    // Work on a client the viewer isn't part of counts, without being named.
    rates: [...rates.values()].filter((r) => r.average !== null || left).map((r) => ({ ...r, label: label(r), samples: r.samples.map(({ accountId, client, title: t, ...s }) => ({ ...s, title: mine.has(accountId) ? t : "Work for another client", client: mine.has(accountId) ? client : "" })) })),
  };
}

/** How revisions are likely to eat into the next three weeks, per client. For project managers and admins. */
export async function revisionOutlook(a: AgencyCtx, clientId?: string | null) {
  const clients = clientList(a).filter((c) => c.isPM && (!clientId || c.id === clientId)), t = now(), end = new Date(+t + 21 * 86400_000);
  const out = [];
  for (const c of clients) {
    const cal = await accountCalendar(a.accounts.find((x) => x.accountId === c.id)!);
    const [done, rounds, next, profile] = await Promise.all([
      q<{ id: string; title: string; rounds: number }>(
        `select d.id, d.title, (select count(*)::int from portal.decisions x where x.deliverable_id=d.id and x.outcome='changes_requested') rounds from portal.deliverables d
           join lateral (select decided_at from portal.decisions x where x.deliverable_id=d.id and x.outcome='approved' order by decided_at desc limit 1) ok on true where d.account_id=$1 order by ok.decided_at desc limit 12`, [c.id]),
      q<{ from_at: Date; to_at: Date }>(
        `select x.decided_at from_at, n.created_at to_at from portal.decisions x join portal.versions v on v.id=x.version_id join portal.versions n on n.deliverable_id=v.deliverable_id and n.seq=v.seq+1 join portal.deliverables d on d.id=v.deliverable_id
          where d.account_id=$1 and x.outcome='changes_requested' and n.created_at > x.decided_at order by x.decided_at desc limit 20`, [c.id]),
      q<{ id: string; title: string; due: Date; minutes: number | null; used: number }>(
        `select d.id, d.title, coalesce(d.revision_due_at, d.internal_due, k.internal_due, k.agreed_due, k.original_due) due, d.estimated_minutes "minutes", (select count(*)::int from portal.decisions x where x.deliverable_id=d.id and x.outcome='changes_requested') used
           from portal.deliverables d left join portal.tasks k on k.id=d.task_id where d.account_id=$1 and d.archived_at is null and not exists (select 1 from portal.decisions x where x.deliverable_id=d.id and x.outcome='approved')
            and coalesce(d.revision_due_at, d.internal_due, k.internal_due, k.agreed_due, k.original_due) between $2::timestamptz - interval '14 days' and $3 order by 3`, [c.id, t, end]),
      q<{ included_rounds: number | null }>(`select included_rounds from portal.client_profiles where account_id=$1`, [c.id]),
    ]);
    const average = done.length >= ENOUGH ? done.reduce((n, d) => n + d.rounds, 0) / done.length : null;
    const spans = cal ? rounds.map((r) => workingMinutesBetween(r.from_at, r.to_at, cal)).filter((m) => m > 0 && m <= 5 * WORKDAY_MINUTES(cal)) : [];
    const perRound = spans.length >= ENOUGH ? spans.reduce((n, m) => n + m, 0) / spans.length : null, included = profile[0]?.included_rounds ?? null;
    const planned = next.some((n) => n.minutes == null) ? null : next.reduce((n, x) => n + x.minutes!, 0);
    out.push({ id: c.id, name: c.name, average, included, perRound: perRound === null ? null : Math.round(perRound), upcoming: next.length, planned, past: done, ...erosion(next, average, included, perRound, t) });
  }
  return { asOf: t.toISOString(), clients: out };
}

/** Rounds the price already covers. Agency only. */
export async function saveIncludedRounds(ctx: AccessCtx, input: { requestId: string; rounds: number | null }) {
  requirePM(ctx);
  if (!isUuid(ctx.accountId)) throw notFound();
  return runCommand(ctx, "client.rounds", input.requestId, input, async (c) => {
    await c.query(`insert into portal.client_profiles(account_id, tenant_id, included_rounds, updated_by, updated_at) values ($1,$2,$3,$4,$5) on conflict (account_id) do update set included_rounds=excluded.included_rounds`, [ctx.accountId, ctx.tenantId, input.rounds, ctx.user.id, now()]);
    return { rounds: input.rounds };
  });
}
