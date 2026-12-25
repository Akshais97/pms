import "server-only";
import { one, q } from "../../db";
import { ApiError, conflict, forbidden, invalid, notFound } from "../../errors";
import { isUuid } from "../../access";
import { requireAdmin, runAgencyCommand, type AgencyCtx } from "../../agency";
import { agencyPolicy, type AgencyPolicy } from "@/lib/shared/agency";
import { DEFAULT_RULES, readRules, RULE_LIMITS, type CampaignRules } from "@/lib/shared/campaign-plan";

export type ClientSetup = { workDays: number[]; open: string; close: string; holidays: string[]; anyApproverCanDecide: boolean; portalEnabled: boolean } & AgencyPolicy;
type Settings = { calendar?: { workDays?: number[]; open?: string; close?: string; holidays?: string[] }; anyApproverCanDecide?: boolean; agency?: unknown } & Record<string, unknown>;

/** Setup of every client an admin manages, or of the clients a project manager runs. Never the clients' work. */
export async function adminView(a: AgencyCtx) {
  const mine = a.accounts.filter((x) => x.isPM).map((x) => x.accountId);
  const canClaim = !a.isAdmin && !!a.accounts.some((x) => x.role === "agency_pm") && !(await one(`select 1 from portal.users where tenant_id=$1 and agency_admin and active`, [a.tenantId]));
  if (!a.isAdmin && !mine.length) throw forbidden("Only a project manager or an admin can open Admin.");
  const [clients, members, staff, settings, log] = await Promise.all([
    q<{ id: string; name: string; timezone: string; portal_enabled: boolean; settings: Settings; revision: number; status: string }>(
      `select a.id, a.name, a.timezone, a.portal_enabled, a.settings, a.revision, coalesce(p.status,'active') status from portal.accounts a left join portal.client_profiles p on p.account_id=a.id where a.tenant_id=$1 and ($2 or a.id = any($3::uuid[])) order by a.name`, [a.tenantId, a.isAdmin, mine]),
    q<{ account_id: string; user_id: string; name: string; email: string; side: string; role: string; capabilities: string[]; active: boolean }>(
      `select m.account_id, u.id user_id, u.display_name "name", u.email, u.side, m.role, m.capabilities, (m.active and m.revoked_at is null) active from portal.memberships m join portal.users u on u.id=m.user_id where m.tenant_id=$1 and ($2 or m.account_id = any($3::uuid[])) order by u.side, u.display_name`, [a.tenantId, a.isAdmin, mine]),
    q<{ id: string; name: string; email: string; title: string | null; admin: boolean; weekly: number | null }>(`select id, display_name "name", email, job_title title, agency_admin "admin", weekly_minutes weekly from portal.users where tenant_id=$1 and side='agency' and active order by display_name`, [a.tenantId]),
    one<{ campaign_rules: unknown; revision: number }>(`select campaign_rules, revision from portal.agency_settings where tenant_id=$1`, [a.tenantId]),
    q<{ id: string; summary: string; created_at: Date; by: string }>(`select l.id, l.summary, l.created_at, u.display_name "by" from portal.agency_log l join portal.users u on u.id=l.actor_id where l.tenant_id=$1 and $2 order by l.created_at desc limit 30`, [a.tenantId, a.isAdmin]),
  ]);
  return {
    isAdmin: a.isAdmin, canClaim, me: a.user.id,
    clients: clients.map(({ settings: s, ...c }) => ({ ...c, member: a.ids.includes(c.id), setup: { workDays: s.calendar?.workDays ?? [], open: s.calendar?.open ?? "", close: s.calendar?.close ?? "", holidays: s.calendar?.holidays ?? [], anyApproverCanDecide: s.anyApproverCanDecide === true, portalEnabled: c.portal_enabled, ...agencyPolicy(s.agency) } as ClientSetup, people: members.filter((m) => m.account_id === c.id) })),
    staff, template: { rules: readRules(settings?.campaign_rules), defaults: DEFAULT_RULES, limits: RULE_LIMITS, revision: settings?.revision ?? 0 }, log,
  };
}

/** The first admin. Open to a project manager, and only while the agency has no admin at all. */
export async function claimAdmin(a: AgencyCtx, input: { requestId: string }) {
  if (!a.accounts.some((x) => x.role === "agency_pm")) throw forbidden("Only a project manager can become the first admin.");
  return runAgencyCommand(a, "admin.claim", input.requestId, {}, `${a.user.displayName} became the first admin`, async (c) => {
    await c.query(`select id from portal.tenants where id=$1 for update`, [a.tenantId]);
    if ((await c.query(`select 1 from portal.users where tenant_id=$1 and agency_admin and active`, [a.tenantId])).rowCount) throw conflict("The agency already has an admin. Ask them to add you.");
    await c.query(`update portal.users set agency_admin=true where id=$1`, [a.user.id]);
    return { ok: true };
  });
}

export async function setAdmin(a: AgencyCtx, userId: string, input: { requestId: string; admin: boolean }) {
  requireAdmin(a);
  const u = isUuid(userId) ? await one<{ name: string }>(`select display_name "name" from portal.users where id=$1 and tenant_id=$2 and side='agency' and active`, [userId, a.tenantId]) : null;
  if (!u) throw notFound();
  return runAgencyCommand(a, "admin.set", input.requestId, { userId, ...input }, `${u.name} ${input.admin ? "is now an admin" : "is no longer an admin"}`, async (c) => {
    await c.query(`select id from portal.tenants where id=$1 for update`, [a.tenantId]);
    if (!input.admin && (await c.query<{ n: number }>(`select count(*)::int n from portal.users where tenant_id=$1 and agency_admin and active and id <> $2`, [a.tenantId, userId])).rows[0].n === 0) throw conflict("Keep at least one admin. Make someone else an admin first.");
    await c.query(`update portal.users set agency_admin=$2 where id=$1`, [userId, input.admin]);
    return { ok: true };
  });
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
function checkSetup(s: ClientSetup, timezone: string) {
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); } catch { throw invalid({ timezone: "Choose a time zone from the list." }); }
  const days = [...new Set(s.workDays)].sort();
  if (!days.length || days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) throw invalid({ workDays: "Choose at least one working day." });
  if (!TIME.test(s.open) || !TIME.test(s.close) || s.close <= s.open) throw invalid({ close: "Closing time must be after opening time." });
  if (s.holidays.some((d) => !DAY.test(d) || Number.isNaN(Date.parse(d)))) throw invalid({ holidays: "Check the holiday dates." });
  if (agencyPolicy({ briefReviewMinutes: s.briefReviewMinutes }).briefReviewMinutes !== s.briefReviewMinutes) throw invalid({ briefReviewMinutes: "Choose between 30 minutes and 80 working hours." });
  return { calendar: { workDays: days, open: s.open, close: s.close, holidays: [...new Set(s.holidays)].sort() }, anyApproverCanDecide: s.anyApproverCanDecide, agency: { briefReviewMinutes: s.briefReviewMinutes, internalReview: s.internalReview } };
}

export async function createClientAccount(a: AgencyCtx, input: { requestId: string; name: string; timezone: string; setup: ClientSetup; pmUserId: string }) {
  requireAdmin(a);
  const name = input.name.trim();
  if (!name) throw invalid({ name: "Name the client." });
  const settings = checkSetup(input.setup, input.timezone);
  const pm = isUuid(input.pmUserId) ? await one<{ id: string }>(`select id from portal.users where id=$1 and tenant_id=$2 and side='agency' and active`, [input.pmUserId, a.tenantId]) : null;
  if (!pm) throw invalid({ pmUserId: "Choose a project manager from the agency." });
  return runAgencyCommand(a, "client.create", input.requestId, input, `Client added: ${name}`, async (c) => {
    if ((await c.query(`select 1 from portal.accounts where tenant_id=$1 and lower(name)=lower($2)`, [a.tenantId, name])).rowCount) throw conflict("There is already a client with this name.");
    const r = await c.query<{ id: string }>(`insert into portal.accounts(tenant_id, name, timezone, portal_enabled, settings) values ($1,$2,$3,$4,$5) returning id`, [a.tenantId, name, input.timezone, input.setup.portalEnabled, JSON.stringify(settings)]);
    const id = r.rows[0].id;
    await c.query(`insert into portal.memberships(tenant_id, account_id, user_id, role) values ($1,$2,$3,'agency_pm')`, [a.tenantId, id, pm.id]);
    if (pm.id !== a.user.id) await c.query(`insert into portal.memberships(tenant_id, account_id, user_id, role) values ($1,$2,$3,'agency_member')`, [a.tenantId, id, a.user.id]);
    await c.query(`insert into portal.client_profiles(account_id, tenant_id, status, updated_by) values ($1,$2,'onboarding',$3)`, [id, a.tenantId, a.user.id]);
    return { id };
  });
}

/** Admins change any client; a project manager changes the clients they run. */
async function managed(a: AgencyCtx, accountId: string) {
  if (!isUuid(accountId)) throw notFound();
  const c = await one<{ id: string; name: string; settings: Settings; revision: number }>(`select id, name, settings, revision from portal.accounts where id=$1 and tenant_id=$2`, [accountId, a.tenantId]);
  if (!c || !(a.isAdmin || a.accounts.some((x) => x.accountId === accountId && x.isPM))) throw notFound();
  return c;
}

export async function saveClientSetup(a: AgencyCtx, accountId: string, input: { requestId: string; expectedRevision: number; name: string; timezone: string; setup: ClientSetup }) {
  const cur = await managed(a, accountId);
  if (!input.name.trim()) throw invalid({ name: "Name the client." });
  const next = checkSetup(input.setup, input.timezone);
  return runAgencyCommand(a, "client.setup", input.requestId, { accountId, ...input }, `Setup changed for ${cur.name}`, async (c) => {
    const row = (await c.query<{ revision: number; settings: Settings }>(`select revision, settings from portal.accounts where id=$1 for update`, [accountId])).rows[0];
    if (row.revision !== input.expectedRevision) throw conflict("Someone else changed this client's setup. Reload to see the latest.");
    await c.query(`update portal.accounts set name=$2, timezone=$3, portal_enabled=$4, settings=$5, revision=revision+1 where id=$1`, [accountId, input.name.trim(), input.timezone, input.setup.portalEnabled, JSON.stringify({ ...row.settings, ...next })]);
    return { id: accountId, revision: row.revision + 1 };
  });
}

const ROLES = ["client_contributor", "client_approver", "agency_member", "agency_pm"];
/** Change what a person may do on a client, add an existing colleague, or end their access. */
export async function saveMembership(a: AgencyCtx, accountId: string, input: { requestId: string; userId: string; role: string; capabilities: string[]; active: boolean }) {
  const acct = await managed(a, accountId);
  const u = isUuid(input.userId) ? await one<{ id: string; name: string; side: string }>(`select id, display_name "name", side from portal.users where id=$1 and tenant_id=$2 and active`, [input.userId, a.tenantId]) : null;
  if (!u) throw notFound();
  if (!ROLES.includes(input.role) || !input.role.startsWith(u.side)) throw invalid({ role: "Choose a role that fits this person." });
  const allowed = u.side === "client" ? ["approve_creative", "approve_commercial", "client_admin"] : input.role === "agency_member" ? ["brand_manager"] : [];
  const caps = input.capabilities.filter((x) => allowed.includes(x));
  return runAgencyCommand(a, "member.save", input.requestId, { accountId, ...input }, `${u.name}: ${input.active ? input.role.replace(/_/g, " ") : "removed"} on ${acct.name}`, async (c) => {
    await c.query(`select id from portal.accounts where id=$1 for update`, [accountId]);
    const was = (await c.query<{ role: string; active: boolean }>(`select role, (active and revoked_at is null) active from portal.memberships where account_id=$1 and user_id=$2`, [accountId, u.id])).rows[0];
    if (!was && u.side === "client") throw new ApiError(409, "invite_first", "Invite this person to the client first.");
    const losesPm = was?.active && was.role === "agency_pm" && (!input.active || input.role !== "agency_pm");
    if (losesPm && (await c.query(`select 1 from portal.memberships where account_id=$1 and role='agency_pm' and active and revoked_at is null and user_id <> $2`, [accountId, u.id])).rowCount === 0) throw conflict("Every client needs a project manager. Add another one first.");
    await c.query(`insert into portal.memberships(tenant_id, account_id, user_id, role, capabilities, active, revoked_at) values ($1,$2,$3,$4,$5,$6,case when $6 then null else now() end)
        on conflict (account_id, user_id) do update set role=excluded.role, capabilities=excluded.capabilities, active=excluded.active, revoked_at=excluded.revoked_at`, [a.tenantId, accountId, u.id, input.role, caps, input.active]);
    return { userId: u.id, active: input.active };
  });
}

/** The monthly campaign template. New campaigns use it; campaigns already created keep their dates. */
export async function saveTemplate(a: AgencyCtx, input: { requestId: string; expectedRevision: number; rules: CampaignRules }) {
  requireAdmin(a);
  const rules = readRules(input.rules);
  for (const k of Object.keys(DEFAULT_RULES) as (keyof CampaignRules)[]) if (rules[k] !== input.rules[k]) throw invalid({ [k]: `Choose a number from ${RULE_LIMITS[k][0]} to ${RULE_LIMITS[k][1]}.` });
  return runAgencyCommand(a, "template.save", input.requestId, input, "Monthly campaign template changed", async (c) => {
    await c.query(`select id from portal.tenants where id=$1 for update`, [a.tenantId]);
    const cur = (await c.query<{ revision: number }>(`select revision from portal.agency_settings where tenant_id=$1`, [a.tenantId])).rows[0];
    if ((cur?.revision ?? 0) !== input.expectedRevision) throw conflict("Someone else changed the template. Reload to see the latest.");
    const r = await c.query<{ revision: number }>(`insert into portal.agency_settings(tenant_id, campaign_rules, updated_by) values ($1,$2,$3) on conflict (tenant_id) do update set campaign_rules=excluded.campaign_rules, updated_by=excluded.updated_by, updated_at=now(), revision=portal.agency_settings.revision+1 returning revision`, [a.tenantId, JSON.stringify(rules), a.user.id]);
    return { revision: r.rows[0].revision };
  });
}
