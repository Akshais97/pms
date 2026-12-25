import "server-only";
import { one, q } from "../../db";
import { now } from "../../clock";
import { conflict, forbidden, invalid, notFound } from "../../errors";
import { requireAgency, requirePM, isUuid, type AccessCtx } from "../../access";
import type { AgencyCtx } from "../../agency";
import { runCommand } from "../../commands";
import { localDate } from "../../calendar";
import { listDelays } from "./delays";
import { peopleByClient } from "./common";

type Facts = { id: string; status: string; contract_end: string | null; period: string | null; client_delays: number; agency_delays: number; disputes: number; late_briefs: number; to_review: number; late_reviews: number; with_client: number; unassigned: number; authorised: number; delivered: number; over: number; next_due: Date | null; next_title: string | null; projects: number };
export type Health = { level: "good" | "watch" | "risk"; reasons: string[] };

/** Health is only ever the sum of facts listed beside it, so nobody has to trust a score. */
function health(f: Facts, today: string): Health {
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const risk = [
    ...(f.agency_delays ? [n(f.agency_delays, "delay on our side", "delays on our side")] : []),
    ...(f.late_reviews ? [n(f.late_reviews, "brief review overdue", "brief reviews overdue")] : []),
    ...(f.disputes ? [n(f.disputes, "delay questioned by the client", "delays questioned by the client")] : []),
    ...(f.contract_end && f.contract_end < today ? ["Contract has ended"] : []),
  ];
  const days = f.contract_end ? Math.round((Date.parse(f.contract_end) - Date.parse(today)) / 86400_000) : null;
  const watch = [
    ...(f.client_delays ? [n(f.client_delays, "delay on the client’s side", "delays on the client’s side")] : []),
    ...(f.over ? [n(f.over, "unit over contract", "units over contract")] : []),
    ...(days !== null && days >= 0 && days <= 30 ? [`Contract ends in ${days === 0 ? "less than a day" : n(days, "day", "days")}`] : []),
    ...(f.unassigned ? [n(f.unassigned, "task due this week has no owner", "tasks due this week have no owner")] : []),
  ];
  return { level: risk.length ? "risk" : watch.length ? "watch" : "good", reasons: [...risk, ...watch] };
}

async function facts(ids: string[]) {
  const t = now();
  return q<Facts>(
    `select a.id, coalesce(cp.status, 'active') status, cp.contract_end::text, cur.period,
            (select count(*)::int from portal.blockers b where b.account_id=a.id and b.side='client' and b.resolved_at is null and b.voided_at is null) client_delays,
            (select count(*)::int from portal.blockers b where b.account_id=a.id and b.side='agency' and b.resolved_at is null and b.voided_at is null and b.episode_key not like 'intake:%') agency_delays,
            (select count(*)::int from portal.blockers b where b.account_id=a.id and b.disputed_at is not null and b.dispute_closed_at is null and b.voided_at is null) disputes,
            (select count(*)::int from portal.briefs b where b.account_id=a.id and b.closed_at is null and b.status in ('draft','shared_partial') and b.due_at < $2) late_briefs,
            (select count(*)::int from portal.briefs b where b.account_id=a.id and b.closed_at is null and b.status='submitted') to_review,
            (select count(*)::int from portal.briefs b where b.account_id=a.id and b.closed_at is null and b.status='submitted' and b.review_due_at < $2) late_reviews,
            (select count(*)::int from portal.versions v join portal.deliverables d on d.id=v.deliverable_id where d.account_id=a.id and v.status='in_review') with_client,
            (select count(*)::int from portal.tasks k where k.account_id=a.id and k.side='agency' and k.owner_user_id is null and k.stage not in ('complete','cancelled') and coalesce(k.internal_due, k.agreed_due, k.original_due) < $2::timestamptz + interval '7 days') unassigned,
            coalesce(cur.authorised,0) authorised, coalesce(cur.delivered,0) delivered, coalesce(cur.over,0) "over", nx.due next_due, nx.title next_title,
            (select count(*)::int from portal.projects p where p.account_id=a.id and exists (select 1 from portal.tasks k where k.project_id=p.id and k.stage not in ('complete','cancelled'))) projects
       from portal.accounts a left join portal.client_profiles cp on cp.account_id=a.id
       left join lateral (select l.period, sum(l.auth)::int authorised, sum(l.done)::int delivered, sum(greatest(l.done - l.auth, 0))::int "over" from (
           select sl.period, sl.original_units + coalesce((select sum(units) from portal.change_requests cr where cr.scope_line_id=sl.id and cr.status='approved'),0) auth, (select count(*) from portal.deliveries dv where dv.scope_line_id=sl.id) done
             from portal.scope_lines sl where sl.account_id=a.id and sl.period = to_char($2::timestamptz at time zone a.timezone, 'YYYY-MM')) l group by l.period) cur on true
       left join lateral (select coalesce(k.agreed_due, k.original_due) due, k.title from portal.tasks k where k.account_id=a.id and k.stage not in ('complete','cancelled') and coalesce(k.agreed_due, k.original_due) >= $2 order by 1 limit 1) nx on true
      where a.id = any($1::uuid[]) order by a.name`, [ids, t]);
}

export async function clientsView(a: AgencyCtx) {
  const [rows, people] = await Promise.all([facts(a.ids), peopleByClient(a.ids)]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return {
    asOf: now().toISOString(), isAdmin: a.isAdmin,
    clients: a.accounts.map((x) => {
      const f = byId.get(x.accountId)!;
      return { ...f, id: x.accountId, name: x.accountName, timezone: x.timezone, isPM: x.isPM, health: health(f, localDate(now(), x.timezone)), team: people[x.accountId] };
    }),
  };
}

/** Everything the agency keeps about one client. None of this is reachable from the client portal. */
export async function clientDetail(ctx: AccessCtx) {
  requireAgency(ctx);
  const [f] = await facts([ctx.accountId]);
  const [profile, contacts, notes, delays, projects, users, people] = await Promise.all([
    one<{ status: string; contract_start: string | null; contract_end: string | null; retainer_minor: string | null; currency: string | null; terms: string; revision: number; updated_at: Date; updated_by: string | null }>(
      `select p.status, p.contract_start::text, p.contract_end::text, p.retainer_minor, p.currency, p.terms, p.revision, p.updated_at, u.display_name updated_by from portal.client_profiles p left join portal.users u on u.id=p.updated_by where p.account_id=$1`, [ctx.accountId]),
    q<{ id: string; name: string; role_title: string; email: string; phone: string; note: string; is_primary: boolean }>(`select id, name, role_title, email, phone, note, is_primary from portal.client_contacts where account_id=$1 and archived_at is null order by is_primary desc, name`, [ctx.accountId]),
    q<{ id: string; body: string; pinned: boolean; created_at: Date; created_by: string; author: string }>(`select n.id, n.body, n.pinned, n.created_at, n.created_by, u.display_name author from portal.client_notes n join portal.users u on u.id=n.created_by where n.account_id=$1 and n.archived_at is null order by n.pinned desc, n.created_at desc limit 200`, [ctx.accountId]),
    listDelays([ctx.accountId]),
    q<{ id: string; name: string; period: string | null; published: boolean; done: number; total: number }>(
      `select p.id, p.name, p.period, p.published, count(k.id) filter (where k.stage='complete')::int "done", count(k.id) filter (where k.stage <> 'cancelled')::int total from portal.projects p left join portal.tasks k on k.project_id=p.id and k.required where p.account_id=$1 group by p.id order by p.period desc nulls last, p.name limit 40`, [ctx.accountId]),
    q<{ id: string; name: string; email: string; role: string; capabilities: string[] }>(`select u.id, u.display_name "name", u.email, m.role, m.capabilities from portal.memberships m join portal.users u on u.id=m.user_id where m.account_id=$1 and m.active and m.revoked_at is null and m.role like 'client_%' order by u.display_name`, [ctx.accountId]),
    peopleByClient([ctx.accountId]),
  ]);
  const { retainer_minor, currency, ...rest } = profile ?? { status: "active", contract_start: null, contract_end: null, retainer_minor: null, currency: null, terms: "", revision: 0, updated_at: null, updated_by: null };
  return { asOf: now().toISOString(), id: ctx.accountId, name: ctx.accountName, timezone: ctx.timezone, isPM: ctx.isPM, me: ctx.user.id,
    // The retainer is for project managers and admins.
    profile: { ...rest, retainerMinor: ctx.isPM && retainer_minor !== null ? Number(retainer_minor) : null, currency: ctx.isPM ? currency : null },
    facts: f, health: health(f, localDate(now(), ctx.timezone)), contacts, notes, delays, projects, users, team: people[ctx.accountId] };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export async function saveProfile(ctx: AccessCtx, input: { requestId: string; expectedRevision: number; status: "onboarding" | "active" | "paused" | "ended"; contractStart: string | null; contractEnd: string | null; retainerMinor: number | null; currency: string | null; terms: string }) {
  requirePM(ctx);
  for (const k of ["contractStart", "contractEnd"] as const) if (input[k] && !DAY.test(input[k]!)) throw invalid({ [k]: "Choose a date." });
  if (input.contractStart && input.contractEnd && input.contractEnd < input.contractStart) throw invalid({ contractEnd: "The contract must end after it starts." });
  if (input.retainerMinor !== null && !input.currency) throw invalid({ currency: "Choose the currency." });
  return runCommand(ctx, "client.profile", input.requestId, input, async (c) => {
    const cur = (await c.query<{ revision: number }>(`select revision from portal.client_profiles where account_id=$1 for update`, [ctx.accountId])).rows[0];
    if ((cur?.revision ?? 0) !== input.expectedRevision) throw conflict("Someone else changed this contract. Reload to see the latest.");
    const v = [ctx.accountId, ctx.tenantId, input.status, input.contractStart, input.contractEnd, input.retainerMinor, input.retainerMinor === null ? null : input.currency, input.terms.trim(), ctx.user.id, now()];
    const r = await c.query<{ revision: number }>(
      `insert into portal.client_profiles(account_id, tenant_id, status, contract_start, contract_end, retainer_minor, currency, terms, updated_by, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       on conflict (account_id) do update set status=excluded.status, contract_start=excluded.contract_start, contract_end=excluded.contract_end, retainer_minor=excluded.retainer_minor, currency=excluded.currency, terms=excluded.terms, updated_by=excluded.updated_by, updated_at=excluded.updated_at, revision=portal.client_profiles.revision+1 returning revision`, v);
    return { revision: r.rows[0].revision };
  });
}

export async function saveContact(ctx: AccessCtx, input: { requestId: string; id?: string; name: string; roleTitle: string; email: string; phone: string; note: string; primary: boolean }) {
  requireAgency(ctx);
  if (!input.name.trim()) throw invalid({ name: "Enter their name." });
  if (input.email.trim() && !/^\S+@\S+\.\S+$/.test(input.email.trim())) throw invalid({ email: "Enter a valid email address." });
  return runCommand(ctx, "client.contact", input.requestId, input, async (c) => {
    if (input.primary) await c.query(`update portal.client_contacts set is_primary=false where account_id=$1`, [ctx.accountId]);
    const v = [ctx.accountId, input.name.trim(), input.roleTitle.trim(), input.email.trim(), input.phone.trim(), input.note.trim(), input.primary];
    if (input.id) {
      const r = await c.query(`update portal.client_contacts set name=$2, role_title=$3, email=$4, phone=$5, note=$6, is_primary=$7 where account_id=$1 and id=$8 and archived_at is null`, [...v, input.id]);
      if (!r.rowCount) throw notFound();
      return { id: input.id };
    }
    const r = await c.query<{ id: string }>(`insert into portal.client_contacts(account_id, name, role_title, email, phone, note, is_primary, tenant_id, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [...v, ctx.tenantId, ctx.user.id]);
    return { id: r.rows[0].id };
  });
}
export async function removeContact(ctx: AccessCtx, input: { requestId: string; id: string }) {
  requireAgency(ctx);
  return runCommand(ctx, "client.contact_remove", input.requestId, input, async (c) => {
    const r = await c.query(`update portal.client_contacts set archived_at=$3, is_primary=false where id=$1 and account_id=$2 and archived_at is null`, [input.id, ctx.accountId, now()]);
    if (!r.rowCount) throw notFound();
    return { id: input.id };
  });
}

export async function addNote(ctx: AccessCtx, input: { requestId: string; body: string }) {
  requireAgency(ctx);
  const text = input.body.trim();
  if (!text || text.length > 5000) throw invalid({ body: text ? "Keep notes under 5,000 characters." : "Write a note first." });
  return runCommand(ctx, "client.note", input.requestId, input, async (c) => ({ id: (await c.query<{ id: string }>(`insert into portal.client_notes(tenant_id, account_id, body, created_by, created_at) values ($1,$2,$3,$4,$5) returning id`, [ctx.tenantId, ctx.accountId, text, ctx.user.id, now()])).rows[0].id }));
}
export async function changeNote(ctx: AccessCtx, input: { requestId: string; id: string; pinned?: boolean; remove?: boolean }) {
  requireAgency(ctx);
  if (!isUuid(input.id)) throw notFound();
  const n = await one<{ created_by: string }>(`select created_by from portal.client_notes where id=$1 and account_id=$2 and archived_at is null`, [input.id, ctx.accountId]);
  if (!n) throw notFound();
  if (input.remove && n.created_by !== ctx.user.id && !ctx.isPM) throw forbidden("Only the author or a project manager can remove this note.");
  return runCommand(ctx, "client.note_change", input.requestId, input, async (c) => {
    await c.query(`update portal.client_notes set pinned=coalesce($2,pinned), archived_at=case when $3 then $4::timestamptz else archived_at end where id=$1`, [input.id, input.pinned ?? null, !!input.remove, now()]);
    return { id: input.id };
  });
}
