import "server-only";
import type { PoolClient } from "pg";
import { q } from "../db";
import { now } from "../clock";
import { conflict, forbidden, invalid } from "../errors";
import type { AccessCtx } from "../access";
import { lockRevision, runCommand } from "../commands";
import { logActivity, queueNotice } from "../notify";
import { meetingFor, meetingTime as fmt } from "./collab";

/** What an invited person said about the current time. `waiting` also covers an answer given for an earlier time. */
export type Answer = "organiser" | "accepted" | "declined" | "suggested" | "waiting";
export type Guest = { id: string; name: string; answer: Answer; suggestedAt: string | null; note: string };
export type Invitation = { revision: number; kind: "meeting" | "event"; startsAt: string; previousStartsAt: string | null; durationMinutes: number; location: string; status: string; canEdit: boolean; mine: Answer | null; guests: Guest[] };
type Row = { id: string; kind: string; starts_at: Date; previous_starts_at: Date | null; duration_minutes: number; location: string; status: string; attendee_ids: string[]; created_by: string; revision: number };

/** Everyone invited to each of these meetings and what they answered. */
export async function invitations(ctx: AccessCtx, rows: Row[]): Promise<Map<string, Invitation>> {
  if (!rows.length) return new Map();
  const ids = rows.map((r) => r.id), people = [...new Set(rows.flatMap((r) => [r.created_by, ...r.attendee_ids]))];
  const [names, said] = await Promise.all([
    q<{ id: string; name: string }>(`select id, display_name name from portal.users where id = any($1::uuid[]) and tenant_id = $2`, [people, ctx.tenantId]),
    q<{ meeting_id: string; user_id: string; answer: "accepted" | "declined" | "suggested"; suggested_at: Date | null; note: string; for_starts_at: Date }>(`select meeting_id, user_id, answer, suggested_at, note, for_starts_at from portal.meeting_responses where meeting_id = any($1::uuid[])`, [ids]),
  ]);
  const name = new Map(names.map((n) => [n.id, n.name]));
  return new Map(rows.map((r) => {
    const guests = r.attendee_ids.map((id): Guest => {
      const a = said.find((x) => x.meeting_id === r.id && x.user_id === id && +x.for_starts_at === +r.starts_at);
      return { id, name: name.get(id) ?? "Former member", answer: id === r.created_by ? "organiser" : a?.answer ?? "waiting", suggestedAt: a?.suggested_at?.toISOString() ?? null, note: a?.note ?? "" };
    });
    return [r.id, { revision: r.revision, kind: r.kind === "event" ? "event" : "meeting", startsAt: r.starts_at.toISOString(), previousStartsAt: r.previous_starts_at?.toISOString() ?? null, durationMinutes: r.duration_minutes, location: r.location, status: r.status,
      canEdit: r.created_by === ctx.user.id || ctx.isPM, mine: guests.find((g) => g.id === ctx.user.id)?.answer ?? null, guests }];
  }));
}

const link = (ctx: AccessCtx, id: string) => `/w/${ctx.accountId}/meetings#m-${id}`;
const noun = (kind: string) => (kind === "event" ? "event" : "meeting");
const later = (at: Date, field: string) => { if (at.getTime() < now().getTime() - 5 * 60_000) throw invalid({ [field]: "Choose a time in the future." }); return at; };
const when = (v: string, field: string) => { const d = new Date(v); if (Number.isNaN(+d)) throw invalid({ [field]: "Choose a valid date and time." }); return d; };

/** Accept, decline, or suggest another time. The answer counts for the time the person was looking at. */
export async function answerInvitation(ctx: AccessCtx, id: string, input: { requestId: string; answer: "accepted" | "declined" | "suggested"; forStartsAt: string; suggestedAt?: string | null; note?: string }) {
  const m = await meetingFor(ctx, id);
  if (!m.attendee_ids.includes(ctx.user.id)) throw forbidden("Only people who were invited can answer.");
  if (m.created_by === ctx.user.id) throw invalid({ answer: "You organised this. Change the time instead." });
  const suggested = input.answer === "suggested" ? later(when(input.suggestedAt ?? "", "suggestedAt"), "suggestedAt") : null;
  const note = input.note?.trim() ?? "";
  if (note.length > 500) throw invalid({ note: "Keep the note under 500 characters." });
  return runCommand(ctx, "meeting.answer", input.requestId, { id, ...input }, async (c) => {
    // Locks against a move at the same moment, so nobody accepts a time they never saw.
    const row = (await c.query<{ starts_at: Date; status: string }>(`select starts_at, status from portal.meetings where id=$1 for update`, [id])).rows[0];
    if (row.status !== "scheduled") throw conflict(row.status === "cancelled" ? "This was cancelled." : "This has already taken place.");
    if (+row.starts_at !== +when(input.forStartsAt, "forStartsAt")) throw conflict(`The time changed to ${fmt(row.starts_at, ctx.timezone)}. Answer again for the new time.`);
    if (suggested && +suggested === +row.starts_at) throw invalid({ suggestedAt: "That is the time it already has. Accept it, or choose another." });
    await c.query(
      `insert into portal.meeting_responses(meeting_id, user_id, answer, suggested_at, note, for_starts_at, responded_at) values ($1,$2,$3,$4,$5,$6,$7)
       on conflict (meeting_id, user_id) do update set answer=excluded.answer, suggested_at=excluded.suggested_at, note=excluded.note, for_starts_at=excluded.for_starts_at, responded_at=excluded.responded_at`,
      [id, ctx.user.id, input.answer, suggested, note, row.starts_at, now()]);
    const verb = { accepted: "accepted", declined: "declined", suggested: "suggested another time for" }[input.answer];
    await queueNotice(c, {
      tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [m.created_by], kind: `meeting.${input.answer}`, title: `${ctx.user.displayName} ${verb} “${m.title}”`,
      body: [suggested ? `They suggest ${fmt(suggested, ctx.timezone)} instead of ${fmt(row.starts_at, ctx.timezone)}.` : `For ${fmt(row.starts_at, ctx.timezone)}.`, note && `“${note}”`].filter(Boolean).join("\n\n"),
      // A yes needs nothing from the organiser, so it stays in the app.
      link: link(ctx, id), eventKey: `meeting:${id}:answer:${ctx.user.id}:${input.requestId}`, email: input.answer !== "accepted",
    });
    return { id, answer: input.answer };
  });
}

/** Moves a meeting. People who suggested exactly this time have said yes to it; everyone else is asked again. */
export async function moveMeeting(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; startsAt: string; durationMinutes?: number }) {
  const m = await meetingFor(ctx, id);
  if (m.created_by !== ctx.user.id && !ctx.isPM) throw forbidden("Only the organiser or the agency PM can change this meeting.");
  if (m.status !== "scheduled") throw conflict("Only an upcoming meeting can be moved.");
  const to = later(when(input.startsAt, "startsAt"), "startsAt");
  return runCommand(ctx, "meeting.move", input.requestId, { id, ...input }, async (c) => {
    const revision = await lockRevision(c, "portal.meetings", id, input.expectedRevision);
    const from = (await c.query<{ starts_at: Date }>(`select starts_at from portal.meetings where id=$1`, [id])).rows[0].starts_at;
    if (+from === +to) throw invalid({ startsAt: "That is the time it already has." });
    await moveTx(c, ctx, { ...m, id }, from, to, input.durationMinutes ?? null, `${revision}`);
    return { id, revision, startsAt: to.toISOString(), previousStartsAt: from.toISOString() };
  });
}

async function moveTx(c: PoolClient, ctx: AccessCtx, m: { id: string; title: string; kind: string; created_by: string; project_id: string | null; attendee_ids: string[] }, from: Date, to: Date, minutes: number | null, step: string) {
  await c.query(`update portal.meetings set previous_starts_at=starts_at, starts_at=$2, duration_minutes=coalesce($3::int, duration_minutes) where id=$1`, [m.id, to, minutes]);
  await c.query(`update portal.meeting_responses set answer='accepted', suggested_at=null, for_starts_at=$2, responded_at=$3 where meeting_id=$1 and answer='suggested' and suggested_at=$2`, [m.id, to, now()]);
  const agreed = (await c.query<{ user_id: string }>(`select user_id from portal.meeting_responses where meeting_id=$1 and for_starts_at=$2 and answer='accepted'`, [m.id, to])).rows.map((r) => r.user_id);
  const told = { tenantId: ctx.tenantId, accountId: ctx.accountId, excludeUserId: ctx.user.id, kind: "meeting.moved", title: `New time: ${m.title}`, link: link(ctx, m.id) };
  const body = `${ctx.user.displayName} moved this ${noun(m.kind)} from ${fmt(from, ctx.timezone)} to ${fmt(to, ctx.timezone)}.`;
  await queueNotice(c, { ...told, userIds: m.attendee_ids.filter((u) => agreed.includes(u)), body, eventKey: `meeting:${m.id}:moved:${step}:known` });
  await queueNotice(c, { ...told, userIds: m.attendee_ids.filter((u) => !agreed.includes(u)), body: `${body} Please say whether you can make it.`, eventKey: `meeting:${m.id}:moved:${step}` });
  await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: m.project_id, actorId: ctx.user.id, kind: "meeting.moved", subjectKind: "meeting", subjectId: m.id, summary: `“${m.title}” moved to ${fmt(to, ctx.timezone)}` });
}

/** Invitations this person hasn't answered, soonest first. */
export async function openInvitations(accountIds: string[], userId: string) {
  return q<{ id: string; account_id: string; title: string; starts_at: Date; organiser: string; kind: string }>(
    `select m.id, m.account_id, m.title, m.starts_at, u.display_name organiser, m.kind from portal.meetings m join portal.users u on u.id=m.created_by left join portal.projects p on p.id=m.project_id
      where m.account_id = any($1::uuid[]) and $2::uuid = any(m.attendee_ids) and m.created_by <> $2 and m.status='scheduled' and m.starts_at > $3
        and (m.project_id is null or p.published or exists (select 1 from portal.users x where x.id=$2 and x.side='agency'))
        and not exists (select 1 from portal.meeting_responses r where r.meeting_id=m.id and r.user_id=$2 and r.for_starts_at=m.starts_at) order by m.starts_at limit 50`,
    [accountIds, userId, now()]);
}
