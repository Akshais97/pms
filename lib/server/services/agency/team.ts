import "server-only";
import { Temporal } from "@js-temporal/polyfill";
import { one, q } from "../../db";
import { now } from "../../clock";
import { conflict, forbidden, invalid, notFound } from "../../errors";
import { isUuid } from "../../access";
import { isManager, runAgencyCommand, type AgencyCtx } from "../../agency";
import { localDate, workingMinutesBetween, WORKDAY_MINUTES } from "../../calendar";
import { queueNotice } from "../../notify";
import { calendarOf } from "./sla";
import { clientList } from "./common";

const day = (s: string) => Temporal.PlainDate.from(s);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Monday of the week that holds this date. */
export function weekOf(date: string) {
  const d = day(date);
  return d.subtract({ days: d.dayOfWeek - 1 }).toString();
}

type Work = { key: string; kind: "task" | "creative"; id: string; account_id: string; client: string; title: string; project: string; due: Date | null; minutes: number | null; owner_id: string | null; revision: number };
/** Open agency work. A task that is made of creatives is counted through them, never twice. */
const WORK = `
  select 'task:'||k.id "key", 'task' kind, k.id, k.account_id, a.name client, k.title, p.name project, coalesce(k.internal_due, k.agreed_due, k.original_due) due, k.estimated_minutes "minutes", k.owner_user_id owner_id, k.revision
    from portal.tasks k join portal.projects p on p.id=k.project_id join portal.accounts a on a.id=k.account_id
   where k.tenant_id=$1 and k.side='agency' and k.stage not in ('complete','cancelled') and not exists (select 1 from portal.deliverables d where d.task_id=k.id and d.archived_at is null)
  union all
  select 'creative:'||d.id, 'creative', d.id, d.account_id, a.name, d.title, p.name, coalesce(d.revision_due_at, d.internal_due, k.internal_due, k.agreed_due, k.original_due), d.estimated_minutes, d.owner_user_id, d.revision
    from portal.deliverables d join portal.projects p on p.id=d.project_id join portal.accounts a on a.id=d.account_id left join portal.tasks k on k.id=d.task_id
   where d.tenant_id=$1 and d.archived_at is null and not exists (select 1 from portal.versions v where v.deliverable_id=d.id and v.status in ('in_review','approved') and v.seq=(select max(seq) from portal.versions x where x.deliverable_id=d.id))`;

/**
 * Who has what in one week. The load is the estimated time of work due that week, plus anything overdue, against
 * the person's working time after absences. Work without an estimate is counted beside it, never guessed.
 */
export async function team(a: AgencyCtx, week?: string | null) {
  const zone = a.accounts[0]?.timezone ?? "Asia/Kolkata";
  const today = localDate(now(), zone);
  if (week && !DATE.test(week)) throw invalid({ week: "Choose a week." });
  const from = weekOf(week || today), to = day(from).add({ days: 7 }).toString();
  const cal = a.accounts[0] ? await calendarOf(a.accounts[0].accountId) : null;
  const start = new Date(day(from).toZonedDateTime({ timeZone: zone }).epochMilliseconds), end = new Date(day(to).toZonedDateTime({ timeZone: zone }).epochMilliseconds);
  const [people, work, away] = await Promise.all([
    q<{ id: string; name: string; title: string | null; weekly: number | null; admin: boolean; clients: string[]; pm: boolean; reviews: boolean }>(
      `select u.id, u.display_name "name", u.job_title title, u.weekly_minutes weekly, u.agency_admin "admin", array_agg(m.account_id) clients, bool_or(m.role='agency_pm') pm, bool_or('brand_manager'=any(m.capabilities)) reviews
         from portal.users u join portal.memberships m on m.user_id=u.id and m.active and m.revoked_at is null and m.role like 'agency_%'
        where u.tenant_id=$1 and u.active and u.side='agency' and (m.account_id = any($2::uuid[]) or $3) group by u.id order by u.display_name`, [a.tenantId, a.ids, a.isAdmin]),
    q<Work>(WORK, [a.tenantId]),
    q<{ id: string; user_id: string; starts_on: string; ends_on: string; kind: string; note: string; cover_user_id: string | null; cover: string | null }>(
      `select x.id, x.user_id, x.starts_on::text, x.ends_on::text, x.kind, x.note, x.cover_user_id, c.display_name cover from portal.absences x left join portal.users c on c.id=x.cover_user_id
        where x.tenant_id=$1 and x.cancelled_at is null and x.ends_on >= least($2::date, $3::date) order by x.starts_on`, [a.tenantId, from, today]),
  ]);
  const inWeek = (w: Work) => !!w.due && w.due < end && (w.due >= start || (from <= today && w.due < now()));
  const mine = new Set(a.ids);
  const show = (w: Work) => ({ key: w.key, kind: w.kind, id: w.id, accountId: w.account_id, client: w.client, title: w.title, project: w.project, due: w.due, minutes: w.minutes, ownerId: w.owner_id, thisWeek: inWeek(w), overdue: !!w.due && w.due < now(), revision: w.revision });
  const full = cal ? workingMinutesBetween(start, end, cal) : null;
  return {
    asOf: now().toISOString(), week: from, today, timezone: zone, hasCalendar: !!cal, canManage: isManager(a), dayMinutes: cal ? WORKDAY_MINUTES(cal) : null, me: a.user.id,
    clients: clientList(a),
    people: people.map((p) => {
      const visible = new Set(p.clients.filter((c) => mine.has(c)));
      const own = work.filter((w) => w.owner_id === p.id);
      const due = own.filter(inWeek);
      const absences = away.filter((x) => x.user_id === p.id);
      let gone = 0;
      if (cal) for (const x of absences) {
        const s = x.starts_on > from ? x.starts_on : from, e = day(x.ends_on).add({ days: 1 }).toString(), stop = e < to ? e : to;
        if (s < stop) gone += workingMinutesBetween(new Date(day(s).toZonedDateTime({ timeZone: zone }).epochMilliseconds), new Date(day(stop).toZonedDateTime({ timeZone: zone }).epochMilliseconds), cal);
      }
      const base = full === null ? null : p.weekly == null ? full : Math.min(p.weekly, full);
      return {
        id: p.id, name: p.name, title: p.title, admin: p.admin, pm: p.pm, reviews: p.reviews, weekly: p.weekly, clients: [...visible],
        capacity: base === null ? null : Math.max(0, base - Math.min(gone, base)), awayMinutes: gone,
        load: due.reduce((n, w) => n + (w.minutes ?? 0), 0), unestimated: due.filter((w) => w.minutes == null).length,
        // Work on clients the viewer isn't part of counts toward the load, without naming it.
        elsewhere: due.filter((w) => !mine.has(w.account_id)).reduce((n, w) => n + (w.minutes ?? 0), 0), elsewhereCount: own.filter((w) => !mine.has(w.account_id)).length,
        absences,
      };
    }),
    work: work.filter((w) => mine.has(w.account_id)).map(show).sort((x, y) => (x.due?.getTime() ?? 9e15) - (y.due?.getTime() ?? 9e15)),
  };
}

async function colleague(a: AgencyCtx, userId: string) {
  if (!isUuid(userId)) throw notFound();
  const u = await one<{ id: string; name: string }>(
    `select u.id, u.display_name "name" from portal.users u where u.id=$1 and u.tenant_id=$2 and u.side='agency' and u.active and ($3 or u.id=$4 or exists (select 1 from portal.memberships m where m.user_id=u.id and m.active and m.revoked_at is null and m.account_id = any($5::uuid[])))`,
    [userId, a.tenantId, a.isAdmin, a.user.id, a.ids]);
  if (!u) throw notFound();
  return u;
}

export async function addAbsence(a: AgencyCtx, input: { requestId: string; userId: string; from: string; to: string; kind: "leave" | "sick" | "other"; note: string; coverUserId?: string | null }) {
  if (input.userId !== a.user.id && !isManager(a)) throw forbidden("You can add your own time off. A project manager adds it for others.");
  const u = await colleague(a, input.userId);
  if (!DATE.test(input.from) || !DATE.test(input.to)) throw invalid({ from: "Choose the first and last day." });
  if (input.to < input.from) throw invalid({ to: "The last day must be on or after the first." });
  if (input.coverUserId === u.id) throw invalid({ coverUserId: "Choose someone else to cover." });
  if (input.coverUserId) await colleague(a, input.coverUserId);
  return runAgencyCommand(a, "absence.add", input.requestId, input, `${u.name} away ${input.from} to ${input.to}`, async (c) => {
    if ((await c.query(`select 1 from portal.absences where user_id=$1 and cancelled_at is null and starts_on <= $3 and ends_on >= $2`, [u.id, input.from, input.to])).rowCount) throw conflict(`${u.name} already has time off in these dates.`);
    const r = await c.query<{ id: string }>(`insert into portal.absences(tenant_id, user_id, starts_on, ends_on, kind, note, cover_user_id, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [a.tenantId, u.id, input.from, input.to, input.kind, input.note.trim(), input.coverUserId ?? null, a.user.id]);
    return { id: r.rows[0].id };
  });
}

export async function cancelAbsence(a: AgencyCtx, id: string, input: { requestId: string }) {
  if (!isUuid(id)) throw notFound();
  const x = await one<{ user_id: string }>(`select user_id from portal.absences where id=$1 and tenant_id=$2 and cancelled_at is null`, [id, a.tenantId]);
  if (!x) throw notFound();
  if (x.user_id !== a.user.id && !isManager(a)) throw forbidden("Only a project manager can cancel someone else's time off.");
  const u = await colleague(a, x.user_id);
  return runAgencyCommand(a, "absence.cancel", input.requestId, { id }, `Time off cancelled for ${u.name}`, async (c) => {
    await c.query(`update portal.absences set cancelled_at=$2 where id=$1`, [id, now()]);
    return { id };
  });
}

/** Hand over what is due while someone is away. Only work on clients where the caller is PM and the cover also works. */
export async function coverAbsence(a: AgencyCtx, id: string, input: { requestId: string }) {
  if (!isUuid(id)) throw notFound();
  const x = await one<{ user_id: string; cover_user_id: string | null; starts_on: string; ends_on: string }>(`select user_id, cover_user_id, starts_on::text, ends_on::text from portal.absences where id=$1 and tenant_id=$2 and cancelled_at is null`, [id, a.tenantId]);
  if (!x) throw notFound();
  if (!x.cover_user_id) throw invalid({ coverUserId: "Choose who covers first." });
  const pm = a.accounts.filter((y) => y.isPM);
  if (!pm.length) throw forbidden("Only a project manager can move work.");
  const [who, cover] = [await colleague(a, x.user_id), await colleague(a, x.cover_user_id)];
  const covered = new Set((await q<{ account_id: string }>(`select account_id from portal.memberships where user_id=$1 and active and revoked_at is null and role like 'agency_%'`, [cover.id])).map((r) => r.account_id));
  return runAgencyCommand(a, "absence.cover", input.requestId, { id }, `Work moved from ${who.name} to ${cover.name}`, async (c) => {
    const all = (await c.query<Work>(WORK, [a.tenantId])).rows.filter((w) => w.owner_id === who.id && w.due);
    let moved = 0, left = 0;
    for (const w of all) {
      const ctx = a.accounts.find((y) => y.accountId === w.account_id);
      const on = localDate(w.due!, ctx?.timezone ?? "UTC");
      if (on < x.starts_on || on > x.ends_on) continue;
      if (!ctx?.isPM || !covered.has(w.account_id)) { left++; continue; }
      if (w.kind === "task") await c.query(`update portal.tasks set owner_user_id=$2, owner_label=$3, revision=revision+1 where id=$1`, [w.id, cover.id, cover.name]);
      else await c.query(`update portal.deliverables set owner_user_id=$2 where id=$1`, [w.id, cover.id]);
      await queueNotice(c, { tenantId: a.tenantId, accountId: w.account_id, userIds: [cover.id], excludeUserId: a.user.id, kind: "work.assigned", title: `Covering for ${who.name}: ${w.title}`, body: `${a.user.displayName} moved this to you.`, link: w.kind === "task" ? `/agency/today?item=${w.key}` : `/agency/production?client=${w.account_id}&creative=${w.id}`, eventKey: `cover:${id}:${w.key}`, email: false });
      moved++;
    }
    return { moved, left };
  });
}

/** Weekly hours and job title, for people who don't work a full week. */
export async function saveCapacity(a: AgencyCtx, userId: string, input: { requestId: string; weeklyMinutes: number | null; jobTitle: string }) {
  if (!isManager(a)) throw forbidden("Only a project manager or an admin can change this.");
  const u = await colleague(a, userId);
  return runAgencyCommand(a, "person.capacity", input.requestId, { userId, ...input }, `Working time updated for ${u.name}`, async (c) => {
    await c.query(`update portal.users set weekly_minutes=$2, job_title=$3 where id=$1`, [u.id, input.weeklyMinutes, input.jobTitle.trim() || null]);
    return { id: u.id };
  });
}
