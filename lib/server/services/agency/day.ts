import "server-only";
import type { PoolClient } from "pg";
import { q } from "../../db";
import { now } from "../../clock";
import { conflict, forbidden, invalid, notFound } from "../../errors";
import { isUuid, type AccessCtx } from "../../access";
import { isManager, requireAdmin, runAgencyCommand, type AgencyCtx } from "../../agency";
import { localDate } from "../../calendar";
import { lockRevision } from "../../commands";
import { logActivity, queueNotice } from "../../notify";
import { clashes, clock, endOf, length, mins, readBlocks, STEP, suggest, trade, type Blocks } from "@/lib/shared/day-plan";
import { isoToZoned, zonedToIso } from "@/lib/shared/zoned";
import { calendarOf } from "./sla";
import { stakeholders } from "./stakeholders";
import { team, weekOf } from "./team";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const zoneOf = (a: AgencyCtx) => a.accounts[0]?.timezone ?? "Asia/Kolkata";
const at = (date: string, m: number, zone: string) => { const v = zonedToIso(`${date}T${clock(m)}`, zone); if (!v) throw invalid({ start: "Choose a time." }); return new Date(v); };
export const dayBlocks = async (tenantId: string) => readBlocks((await q<{ day_blocks: unknown }>(`select day_blocks from portal.agency_settings where tenant_id=$1`, [tenantId]))[0]?.day_blocks);
type Kind = "task" | "creative";
type Slot = { id: string; account_id: string; work_kind: Kind; work_id: string; user_id: string; starts_at: Date; minutes: number; revision: number; title: string; client: string; owner_id: string | null; done: boolean };
const SLOTS = `select s.id, s.account_id, s.work_kind, s.work_id, s.user_id, s.starts_at, s.minutes, s.revision, coalesce(k.title, d.title) title, a.name client, coalesce(k.owner_user_id, d.owner_user_id) owner_id,
    coalesce(k.stage='complete', exists (select 1 from portal.versions v where v.deliverable_id=d.id and v.status in ('in_review','approved'))) done
  from portal.work_slots s join portal.accounts a on a.id=s.account_id left join portal.tasks k on s.work_kind='task' and k.id=s.work_id left join portal.deliverables d on s.work_kind='creative' and d.id=s.work_id
  where s.tenant_id=$1 and s.removed_at is null`;
const slotsOf = async (c: PoolClient, tenantId: string, zone: string, date: string, users: string[]) => (await c.query<Slot>(`${SLOTS} and s.user_id = any($2::uuid[]) and (s.starts_at at time zone $3)::date = $4::date order by s.starts_at`, [tenantId, users, zone, date])).rows;

/** One day for the whole team: what is where, how full each person is, and a suggestion for the time still open. */
export async function dayView(a: AgencyCtx, date?: string | null) {
  const zone = zoneOf(a), today = localDate(now(), zone), on = date || today;
  if (!DATE.test(on) || Number.isNaN(Date.parse(on))) throw invalid({ date: "Choose a day." });
  const [t, blocks, slots, booked] = await Promise.all([
    team(a, weekOf(on)), dayBlocks(a.tenantId),
    q<Slot>(`${SLOTS} and (s.starts_at at time zone $2)::date = $3::date order by s.starts_at`, [a.tenantId, zone, on]),
    q<{ key: string; minutes: number }>(`select work_kind||':'||work_id "key", sum(minutes)::int "minutes" from portal.work_slots where tenant_id=$1 and removed_at is null group by 1`, [a.tenantId]),
  ]);
  const mine = new Set(a.ids), used = new Map(booked.map((b) => [b.key, b.minutes])), cal = a.accounts[0] ? await calendarOf(a.accounts[0].accountId) : null;
  const weekday = ((new Date(`${on}T00:00:00Z`).getUTCDay() + 6) % 7) + 1, works = !cal || (cal.workDays.includes(weekday) && !cal.holidays.includes(on));
  const start = (s: Slot) => mins(isoToZoned(s.starts_at, zone).slice(11)), minute = on === today ? mins(isoToZoned(now(), zone).slice(11)) : on < today ? 1440 : 0;
  const soon = new Date(Date.parse(`${on}T00:00:00Z`) + 8 * 86400_000);
  // What is left to do: the estimate less what already has a place. Work without an estimate gets an hour, and says so.
  const open = t.work.map((w) => ({ ...w, left: w.minutes == null ? (used.get(w.key) ? 0 : 60) : Math.max(0, w.minutes - (used.get(w.key) ?? 0)) })).filter((w) => w.left >= STEP);
  const people = t.people.map((p) => {
    const own = slots.filter((s) => s.user_id === p.id), away = p.absences.find((x) => x.starts_on <= on && x.ends_on >= on), taken = own.map((s) => ({ start: start(s), minutes: s.minutes }));
    const next = !works || away || on < today ? [] : suggest(open.filter((w) => w.ownerId === p.id && w.due && w.due < soon).map((w) => ({ ...w, minutes: Math.min(240, Math.ceil(w.left / STEP) * STEP) })), taken, blocks, minute);
    return {
      id: p.id, name: p.name, title: p.title, pm: p.pm, clients: p.clients, away: away ? away.kind : null, minutes: own.reduce((n, s) => n + s.minutes, 0),
      slots: own.map((s) => { const seen = mine.has(s.account_id); return { id: s.id, revision: s.revision, start: start(s), minutes: s.minutes, key: seen ? `${s.work_kind}:${s.work_id}` : null, kind: s.work_kind, workId: seen ? s.work_id : null, accountId: seen ? s.account_id : null, title: seen ? s.title : "Another client", client: seen ? s.client : "", done: s.done, moved: seen && s.owner_id !== s.user_id }; }),
      suggested: next.map((n) => ({ key: n.work.key, start: n.start, minutes: n.minutes })),
    };
  });
  const hinted = new Set(people.flatMap((p) => p.suggested.map((s) => s.key)));
  return { asOf: now().toISOString(), date: on, today, minute: on === today ? minute : null, works, timezone: zone, blocks, dayMinutes: length(blocks), me: a.user.id, canManage: isManager(a), isAdmin: a.isAdmin, people, open: open.filter((w) => w.thisWeek || w.overdue || !w.due || hinted.has(w.key)) };
}

type Work = { kind: Kind; id: string; title: string; owner: string | null };
async function workFor(c: PoolClient, a: AgencyCtx, kind: Kind, id: string) {
  if (!isUuid(id)) throw notFound();
  const w = (await c.query<Work & { account_id: string; open: boolean }>(kind === "task"
    ? `select 'task' kind, id, title, owner_user_id "owner", account_id, (side='agency' and stage not in ('complete','cancelled')) "open" from portal.tasks where id=$1 for update`
    : `select 'creative' kind, id, title, owner_user_id "owner", account_id, archived_at is null "open" from portal.deliverables where id=$1 for update`, [id])).rows[0];
  const ctx = w && a.accounts.find((x) => x.accountId === w.account_id);
  if (!ctx) throw notFound();
  return { w, ctx };
}
/** People plan their own day. A project manager plans anyone's work on their clients. */
function mayPlan(a: AgencyCtx, ctx: AccessCtx, ...users: (string | null)[]) {
  if (!ctx.isPM && users.some((u) => u !== a.user.id)) throw forbidden("You can plan your own day. A project manager plans work for others.");
}
async function giveTo(c: PoolClient, ctx: AccessCtx, w: Work, userId: string) {
  if (w.owner === userId) return;
  const m = (await c.query<{ n: string }>(`select u.display_name n from portal.memberships m join portal.users u on u.id=m.user_id and u.active where m.account_id=$1 and m.user_id=$2 and m.active and m.revoked_at is null and m.role like 'agency_%'`, [ctx.accountId, userId])).rows[0];
  if (!m) throw invalid({ userId: `They aren't on ${ctx.accountName}. Add them to the client first.` });
  if (w.kind === "task") await c.query(`update portal.tasks set owner_user_id=$2, owner_label=$3, revision=revision+1 where id=$1`, [w.id, userId, m.n]);
  else await c.query(`update portal.deliverables set owner_user_id=$2, revision=revision+1 where id=$1`, [w.id, userId]);
}
/** One change to a person's day at a time, so two people can't fill the same hour. */
const hold = async (c: PoolClient, date: string, users: string[]) => { for (const u of [...new Set(users)].sort()) await c.query(`select pg_advisory_xact_lock(hashtext($1))`, [`day:${date}:${u}`]); };
async function place(c: PoolClient, a: AgencyCtx, p: { date: string; userId: string; start: number; minutes: number; title: string; ignore: string[] }, blocks: Blocks) {
  if (p.start % STEP || p.minutes % STEP || p.minutes < STEP) throw invalid({ start: "Use quarter hours." });
  const end = endOf(p.start, p.minutes, blocks);
  if (end === null) throw invalid({ start: `${p.title} doesn't fit in the working day from ${clock(p.start)}. Start earlier or make it shorter.` });
  if ((await c.query(`select 1 from portal.absences where user_id=$1 and cancelled_at is null and $2::date between starts_on and ends_on`, [p.userId, p.date])).rowCount) throw invalid({ userId: "They are away that day." });
  const zone = zoneOf(a), others = (await slotsOf(c, a.tenantId, zone, p.date, [p.userId])).filter((s) => !p.ignore.includes(s.id)).map((s) => ({ start: mins(isoToZoned(s.starts_at, zone).slice(11)), minutes: s.minutes }));
  const hit = clashes(p.start, p.minutes, others, blocks);
  if (hit) throw conflict(`${clock(hit.start)} is already taken. Choose another time, or swap the two.`);
  return { startsAt: at(p.date, p.start, zone), end };
}
const day = (s: string) => { if (!DATE.test(s)) throw invalid({ date: "Choose a day." }); return s; };
const person = async (c: PoolClient, id: string) => (await c.query<{ n: string }>(`select display_name n from portal.users where id=$1`, [id])).rows[0]?.n ?? "someone";

/** Puts work into the day, one piece or a whole suggestion. */
export async function placeSlots(a: AgencyCtx, input: { requestId: string; date: string; slots: { kind: Kind; id: string; userId: string; start: number; minutes: number }[] }) {
  day(input.date);
  return runAgencyCommand(a, "day.place", input.requestId, input, null, async (c) => {
    const blocks = await dayBlocks(a.tenantId), ids: string[] = [];
    await hold(c, input.date, input.slots.map((s) => s.userId));
    for (const s of input.slots) {
      const { w, ctx } = await workFor(c, a, s.kind, s.id);
      // Anyone may pick up a creative nobody has. A task without an owner is given out by a project manager.
      mayPlan(a, ctx, s.userId, w.owner ?? (s.kind === "creative" ? a.user.id : null));
      if (!w.open) throw conflict(`${w.title} is already finished.`);
      const p = await place(c, a, { ...s, date: input.date, title: w.title, ignore: [] }, blocks), changed = w.owner !== s.userId;
      await giveTo(c, ctx, w, s.userId);
      ids.push((await c.query<{ id: string }>(`insert into portal.work_slots(tenant_id, account_id, work_kind, work_id, user_id, starts_at, minutes, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [a.tenantId, ctx.accountId, s.kind, s.id, s.userId, p.startsAt, s.minutes, a.user.id, now()])).rows[0].id);
      if (changed) await tell(c, a, ctx, w, { date: input.date, start: s.start, end: p.end, userId: s.userId, from: w.owner }, input.requestId, `gave ${w.title} to ${await person(c, s.userId)}`);
    }
    return { ids };
  });
}

async function slotFor(c: PoolClient, a: AgencyCtx, id: string, revision: number) {
  if (!isUuid(id)) throw notFound();
  const s = (await c.query<Slot>(`${SLOTS} and s.id=$2`, [a.tenantId, id])).rows[0], ctx = s && a.accounts.find((x) => x.accountId === s.account_id);
  if (!ctx) throw notFound();
  await lockRevision(c, "portal.work_slots", id, revision);
  return { s, ctx, w: { kind: s.work_kind, id: s.work_id, title: s.title, owner: s.owner_id } satisfies Work };
}

export async function moveSlot(a: AgencyCtx, id: string, input: { requestId: string; expectedRevision: number; date: string; start: number; minutes: number; userId: string }) {
  day(input.date);
  return runAgencyCommand(a, "day.move", input.requestId, { id, ...input }, null, async (c) => {
    const blocks = await dayBlocks(a.tenantId);
    await hold(c, input.date, [input.userId]);
    const { s, ctx, w } = await slotFor(c, a, id, input.expectedRevision);
    mayPlan(a, ctx, s.user_id, input.userId);
    const p = await place(c, a, { ...input, title: s.title, ignore: [id] }, blocks);
    await giveTo(c, ctx, w, input.userId);
    await c.query(`update portal.work_slots set starts_at=$2, minutes=$3, user_id=$4 where id=$1`, [id, p.startsAt, input.minutes, input.userId]);
    if (input.userId !== s.user_id) await tell(c, a, ctx, w, { date: input.date, start: input.start, end: p.end, userId: input.userId, from: s.user_id }, input.requestId, `moved ${w.title} from ${await person(c, s.user_id)} to ${await person(c, input.userId)}`);
    return { id };
  });
}

export async function removeSlot(a: AgencyCtx, id: string, input: { requestId: string; expectedRevision: number }) {
  return runAgencyCommand(a, "day.remove", input.requestId, { id, ...input }, null, async (c) => {
    const { s, ctx } = await slotFor(c, a, id, input.expectedRevision);
    mayPlan(a, ctx, s.user_id);
    await c.query(`update portal.work_slots set removed_at=$2 where id=$1`, [id, now()]);
    return { id };
  });
}

/** Two pieces of work change places, also between people and between clients. Everyone who has a stake in either is told. */
export async function swapSlots(a: AgencyCtx, input: { requestId: string; date: string; first: { id: string; revision: number }; second: { id: string; revision: number } }) {
  day(input.date);
  if (input.first.id === input.second.id) throw invalid({ second: "Choose another piece of work." });
  return runAgencyCommand(a, "day.swap", input.requestId, input, null, async (c) => {
    const blocks = await dayBlocks(a.tenantId), zone = zoneOf(a);
    // Same order every time, so two swaps at once can't wait for each other.
    const rows = (await c.query<{ id: string; user_id: string }>(`select id, user_id from portal.work_slots where id = any($1::uuid[])`, [[input.first.id, input.second.id].filter(isUuid)])).rows;
    await hold(c, input.date, rows.map((r) => r.user_id));
    const [x, y] = [input.first, input.second].sort((m, n) => m.id.localeCompare(n.id)), one = await slotFor(c, a, x.id, x.revision), two = await slotFor(c, a, y.id, y.revision);
    for (const z of [one, two]) { mayPlan(a, z.ctx, z.s.user_id); if (localDate(z.s.starts_at, zone) !== input.date) throw conflict("One of these moved to another day. Look again."); }
    const same = one.s.user_id === two.s.user_id;
    if (!same) for (const [z, to] of [[one, two.s.user_id], [two, one.s.user_id]] as const) mayPlan(a, z.ctx, to);
    const m = (z: typeof one) => ({ start: mins(isoToZoned(z.s.starts_at, zone).slice(11)), minutes: z.s.minutes }), to = trade(m(one), m(two), same, blocks), done = [];
    for (const [z, start, userId] of [[one, to.a, two.s.user_id], [two, to.b, one.s.user_id]] as const) done.push({ z, start, userId, ...(await place(c, a, { date: input.date, userId, start, minutes: z.s.minutes, title: z.s.title, ignore: [one.s.id, two.s.id] }, blocks)) });
    if (same && clashes(done[0].start, one.s.minutes, [{ start: done[1].start, minutes: two.s.minutes }], blocks)) throw conflict("They don't both fit after swapping. Make one shorter first.");
    for (const d of done) {
      await giveTo(c, d.z.ctx, d.z.w, d.userId);
      await c.query(`update portal.work_slots set starts_at=$2, user_id=$3 where id=$1`, [d.z.s.id, d.startsAt, d.userId]);
      await tell(c, a, d.z.ctx, d.z.w, { date: input.date, start: d.start, end: d.end, userId: d.userId, from: d.z.s.user_id }, input.requestId, `swapped ${d.z.s.title} into another place`);
    }
    return { ids: [one.s.id, two.s.id] };
  });
}

/** Only this client's own work is named, because its stakeholders may not work on the other client. */
async function tell(c: PoolClient, a: AgencyCtx, ctx: AccessCtx, w: Work, to: { date: string; start: number; end: number; userId: string; from: string | null }, requestId: string, did: string) {
  const who = await person(c, to.userId), days = new Date(`${to.date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const n = { tenantId: a.tenantId, accountId: ctx.accountId, kind: "work.moved", title: `${a.user.displayName} ${did}`, body: `${w.title} (${ctx.accountName}) is now with ${who}, ${days}, ${clock(to.start)} to ${clock(to.end)}.`, link: `/agency/team?view=day&date=${to.date}`, eventKey: `slot:${w.kind}:${w.id}:${requestId}`, excludeUserId: a.user.id };
  const direct = [to.userId, ...(to.from ? [to.from] : [])], all = await stakeholders(c, ctx, w.kind, w.id);
  // The people whose day changed get an email. The others see it in the app.
  await queueNotice(c, { ...n, userIds: direct });
  await queueNotice(c, { ...n, userIds: all.filter((u) => !direct.includes(u)), email: false });
  await logActivity(c, { tenantId: a.tenantId, accountId: ctx.accountId, projectId: null, actorId: a.user.id, kind: "work.moved", subjectKind: w.kind === "task" ? "task" : "deliverable", subjectId: w.id, summary: `${w.title} is with ${who}`, clientVisible: false });
}

/** The agency's working hours in a day. */
export async function saveBlocks(a: AgencyCtx, input: { requestId: string; blocks: [string, string][] }) {
  requireAdmin(a);
  const ok = readBlocks(input.blocks);
  if (JSON.stringify(ok.map((b) => b.map(clock))) !== JSON.stringify(input.blocks)) throw invalid({ blocks: "Use quarter hours, with each part after the one before." });
  return runAgencyCommand(a, "day.hours", input.requestId, input, `Working hours set to ${input.blocks.map((b) => b.join(" to ")).join(", ")}`, async (c) => {
    await c.query(`insert into portal.agency_settings(tenant_id, day_blocks, updated_by) values ($1,$2,$3) on conflict (tenant_id) do update set day_blocks=excluded.day_blocks`, [a.tenantId, JSON.stringify(input.blocks), a.user.id]);
    return { blocks: input.blocks };
  });
}
