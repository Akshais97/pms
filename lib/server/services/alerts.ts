import "server-only";
import { randomUUID } from "node:crypto";
import { q, tx } from "../db";
import { now } from "../clock";
import { localDate } from "../calendar";
import { accountPMs, queueNotice } from "../notify";
import { ledger } from "./scope";

const HOUR = 3600_000;
/** Each open thing the agency has to finish, with the date its own team works to. $1 limits the accounts. */
const OPEN = `
  select 'task' kind, k.id, k.tenant_id, k.account_id, k.title, coalesce(k.internal_due, k.agreed_due, k.original_due) due, k.owner_user_id owner_id
    from portal.tasks k where k.side='agency' and k.stage not in ('complete','cancelled') and not exists (select 1 from portal.deliverables d where d.task_id=k.id and d.archived_at is null)
  union all
  select 'creative', d.id, d.tenant_id, d.account_id, d.title, coalesce(d.revision_due_at, d.internal_due, k.internal_due, k.agreed_due, k.original_due), d.owner_user_id
    from portal.deliverables d left join portal.tasks k on k.id=d.task_id
   where d.archived_at is null and coalesce(k.stage,'') <> 'cancelled'
     and not exists (select 1 from portal.versions v where v.deliverable_id=d.id and v.status in ('in_review','approved') and v.seq=(select max(seq) from portal.versions x where x.deliverable_id=d.id))
  union all
  select 'brief', b.id, b.tenant_id, b.account_id, 'Review the brief: '||b.title, b.review_due_at, b.assignee_user_id from portal.briefs b where b.closed_at is null and b.status='submitted'`;
type Soon = { kind: string; id: string; tenant_id: string; account_id: string; title: string; due: Date; owner: string | null; account: string; timezone: string };

/**
 * Emails everyone on the agency side of a client 6 hours before something is due and again at 2 hours. Things that
 * reach the same mark together share one email. An item first seen inside 2 hours gets only the second one.
 */
export async function warnDeadlines(opts: { accountIds?: string[] } = {}) {
  const t = now();
  const due = await q<Soon>(
    `select o.*, u.display_name "owner", a.name account, a.timezone from (${OPEN}) o join portal.accounts a on a.id=o.account_id left join portal.users u on u.id=o.owner_id
      where o.due > $1 and o.due <= $2 and ($3::uuid[] is null or o.account_id = any($3::uuid[])) order by o.due, o.title`, [t, new Date(+t + 6 * HOUR), opts.accountIds ?? null]);
  const groups = new Map<string, Soon[]>();
  for (const d of due) {
    const k = `${d.account_id}:${+d.due - +t <= 2 * HOUR ? 2 : 6}`;
    groups.set(k, [...(groups.get(k) ?? []), d]);
  }
  let warned = 0;
  for (const [k, items] of groups) {
    const step = k.endsWith(":2") ? 2 : 6, { tenant_id: tenantId, account_id: accountId, account, timezone } = items[0];
    await tx(async (c) => {
      const batch = randomUUID(), fresh: Soon[] = [];
      for (const i of items) if ((await c.query(
        `insert into portal.sent_alerts(key, tenant_id, account_id, batch, subject_kind, subject_id, due_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (key) do nothing`,
        [`soon:${i.kind}:${i.id}:${i.due.toISOString()}:${step}`, tenantId, accountId, batch, i.kind, i.id, i.due])).rowCount) fresh.push(i);
      if (!fresh.length) return;
      const team = (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and tenant_id=$2 and role like 'agency_%' and active and revoked_at is null`, [accountId, tenantId])).rows.map((r) => r.user_id);
      const at = (d: Date) => d.toLocaleString("en-GB", { timeZone: timezone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
      await queueNotice(c, {
        tenantId, accountId, userIds: team, kind: "deadline.soon", eventKey: `soon:${batch}`, link: `/agency/today?client=${accountId}`,
        title: fresh.length === 1 ? `Due in under ${step} hours: ${fresh[0].title} (${account})` : `${fresh.length} things due in under ${step} hours for ${account}`,
        body: fresh.map((i) => `${at(i.due)}: ${i.title} (${i.owner ?? "nobody yet"})`).join("\n"),
      });
      warned += fresh.length;
    });
  }
  return { warned };
}

/** False once everything one of these emails is about has been finished or moved. */
export async function stillDue(batch: string) {
  return (await q(`select 1 from portal.sent_alerts s join (${OPEN}) o on o.kind=s.subject_kind and o.id=s.subject_id and o.due=s.due_at where s.batch=$1 limit 1`, [batch])).length > 0;
}

export const BURN_AT = 80;
/**
 * The first category in a month to reach 80% of its units sends one email to the client's project managers. Others
 * that follow in the same month appear in the app only.
 */
export async function watchScope(opts: { accountIds?: string[] } = {}) {
  const t = now();
  const lines = await q<{ id: string; tenant_id: string; account_id: string; account: string; timezone: string; period: string; category: string; original_units: number; approved: number; delivered: number }>(
    `select sl.id, sl.tenant_id, sl.account_id, a.name account, a.timezone, sl.period, sl.category, sl.original_units,
            coalesce((select sum(units) from portal.change_requests cr where cr.scope_line_id=sl.id and cr.status='approved'),0)::int approved,
            (select count(*)::int from portal.deliveries dv where dv.scope_line_id=sl.id) delivered
       from portal.scope_lines sl join portal.accounts a on a.id=sl.account_id where sl.period >= $1 and ($2::uuid[] is null or sl.account_id = any($2::uuid[])) order by sl.account_id, sl.period, sl.category`,
    [localDate(new Date(+t - 86400_000), "UTC").slice(0, 7), opts.accountIds ?? null]);
  const months = new Map<string, typeof lines>();
  for (const l of lines) {
    const { authorised: allowance } = ledger(l.original_units, l.approved, l.delivered);
    // A month that is over in the client's own time zone needs no early warning.
    if (l.period < localDate(t, l.timezone).slice(0, 7) || allowance <= 0 || l.delivered * 100 < allowance * BURN_AT) continue;
    const k = `${l.account_id}:${l.period}`;
    months.set(k, [...(months.get(k) ?? []), l]);
  }
  let alerted = 0;
  for (const [k, hit] of months) {
    const { tenant_id: tenantId, account_id: accountId, account, period } = hit[0];
    await tx(async (c) => {
      const batch = randomUUID();
      const claim = async (key: string, id: string | null) => !!(await c.query(
        `insert into portal.sent_alerts(key, tenant_id, account_id, batch, subject_kind, subject_id) values ($1,$2,$3,$4,'scope',$5) on conflict (key) do nothing`, [key, tenantId, accountId, batch, id])).rowCount;
      const fresh: typeof hit = [];
      for (const l of hit) if (await claim(`burn:${l.id}`, l.id)) fresh.push(l);
      if (!fresh.length) return;
      const email = await claim(`burn:${k}`, null), month = new Date(`${period}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
      const line = (l: (typeof hit)[number]) => { const s = ledger(l.original_units, l.approved, l.delivered); return `${l.category[0].toUpperCase()}${l.category.slice(1)}: ${l.delivered} of ${s.authorised} delivered (${Math.floor((l.delivered * 100) / s.authorised)}%)`; };
      await queueNotice(c, {
        tenantId, accountId, userIds: await accountPMs(c, accountId, tenantId), kind: "scope.burn", email, eventKey: `burn:${batch}`, link: `/agency/commercial?client=${accountId}&period=${period}`,
        title: `${account}: ${fresh.length === 1 ? fresh[0].category : `${fresh.length} kinds of work`} at ${BURN_AT}% of ${month}'s scope`, body: `${fresh.map(line).join("\n")}\n\nAnything past the agreed amount needs an approved extra.`,
      });
      alerted += fresh.length;
    });
  }
  return { alerted };
}
