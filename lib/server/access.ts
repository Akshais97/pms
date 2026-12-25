import "server-only";
import { one, q, type Db } from "./db";
import { forbidden, notFound } from "./errors";
import type { SessionUser } from "./auth";
import { agencyPolicy, type AgencyPolicy } from "@/lib/shared/agency";

export type Role = "client_contributor" | "client_approver" | "agency_member" | "agency_pm";
export type Capability = "approve_creative" | "approve_commercial" | "client_admin" | "brand_manager";

export type AccessCtx = {
  user: SessionUser;
  tenantId: string;
  accountId: string;
  accountName: string;
  campaignMonth?: string;
  timezone: string;
  role: Role;
  capabilities: Capability[];
  isAgency: boolean;
  /** Project manager on this account, or an agency admin who is a member of it. */
  isPM: boolean;
  isAdmin: boolean;
  /** Does the internal creative review (brand managers, project managers and admins). */
  canReviewInternally: boolean;
  policy: AgencyPolicy;
  /** Account setting: any client with approve_creative may decide a review, not only the assigned approver. */
  anyApproverDecides: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID.test(s);

/**
 * Resolve the requested account for this user. Tenant, enablement and an active membership are all required.
 * An unknown, foreign or revoked account returns 404 without existence hints. Never falls back to a "first" account.
 */
export async function resolveAccount(user: SessionUser, accountId: string, db?: Db): Promise<AccessCtx> {
  if (!isUuid(accountId)) throw notFound();
  const row = await one<AccessRow>(`${ACCESS_SQL} and m.account_id = $3`, [user.id, user.tenantId, accountId], db);
  if (!row) throw notFound();
  const ctx = toCtx(user, row);
  // Clients need the account enabled for the portal. Agency staff can prepare a disabled account.
  if (!ctx.isAgency && !row.portal_enabled) throw notFound();
  if (ctx.isAgency !== (user.side === "agency")) throw notFound();
  return ctx;
}

type AccessRow = { account_id: string; name: string; timezone: string; role: Role; capabilities: Capability[]; portal_enabled: boolean; campaign_month: string | null; any_approver: boolean | null; admin: boolean; policy: unknown };
const ACCESS_SQL = `select a.id account_id, a.name, a.timezone, a.settings->>'campaignMonth' campaign_month, m.role, m.capabilities, a.portal_enabled,
         (a.settings->>'anyApproverCanDecide')::boolean any_approver, a.settings->'agency' policy, u.agency_admin admin
    from portal.memberships m
    join portal.accounts a on a.id = m.account_id and a.tenant_id = m.tenant_id
    join portal.users u on u.id = m.user_id
   where m.user_id = $1 and m.tenant_id = $2 and m.active and m.revoked_at is null`;

/**
 * Every client account this agency user works on, each with their role there. The agency workspace reads across
 * clients only through this list, so an account without an active membership never appears.
 */
export async function agencyContexts(user: SessionUser, db?: Db): Promise<AccessCtx[]> {
  if (user.side !== "agency") throw notFound();
  const rows = await q<AccessRow>(`${ACCESS_SQL} and m.role like 'agency_%' order by a.name`, [user.id, user.tenantId], db);
  return rows.map((r) => toCtx(user, r));
}

function toCtx(user: SessionUser, row: AccessRow): AccessCtx {
  const isAgency = row.role === "agency_pm" || row.role === "agency_member";
  const isAdmin = isAgency && row.admin === true;
  const isPM = row.role === "agency_pm" || isAdmin;
  return {
    user,
    tenantId: user.tenantId,
    accountId: row.account_id,
    accountName: row.name,
    campaignMonth: row.campaign_month ?? undefined,
    timezone: row.timezone,
    role: row.role,
    capabilities: row.capabilities ?? [],
    isAgency,
    isPM,
    isAdmin,
    canReviewInternally: isAgency && (isPM || (row.capabilities ?? []).includes("brand_manager")),
    policy: agencyPolicy(row.policy),
    anyApproverDecides: row.any_approver === true,
  };
}

export async function listAccountChoices(user: SessionUser) {
  return q<{ id: string; name: string; role: Role; capabilities: Capability[] }>(
    `select a.id, a.name, m.role, m.capabilities
       from portal.memberships m join portal.accounts a on a.id = m.account_id and a.tenant_id = m.tenant_id
      where m.user_id = $1 and m.tenant_id = $2 and m.active and m.revoked_at is null
        and (a.portal_enabled or m.role in ('agency_pm','agency_member'))
      order by a.name`,
    [user.id, user.tenantId],
  );
}

export function canDecideCreative(ctx: AccessCtx) {
  return !ctx.isAgency && (ctx.role === "client_approver" || ctx.capabilities.includes("approve_creative"));
}
export function canDecideCommercial(ctx: AccessCtx) {
  return !ctx.isAgency && ctx.capabilities.includes("approve_commercial");
}
export function requirePM(ctx: AccessCtx) {
  if (!ctx.isPM) throw forbidden("Only the project manager or an admin can do this.");
}
export function requireAgency(ctx: AccessCtx) {
  if (!ctx.isAgency) throw forbidden();
}
export function requireClient(ctx: AccessCtx) {
  if (ctx.isAgency) throw forbidden("Agency accounts can't act on the client's behalf.");
}

/** Project readable by this context: same tenant + account, and published for client users. */
export async function requireProject(ctx: AccessCtx, projectId: string, db?: Db) {
  if (!isUuid(projectId)) throw notFound();
  const p = await one<{ id: string; name: string; published: boolean; pm_user_id: string | null; revision: number; period: string | null }>(
    `select id, name, published, pm_user_id, revision, period from portal.projects where id = $1 and tenant_id = $2 and account_id = $3`,
    [projectId, ctx.tenantId, ctx.accountId],
    db,
  );
  if (!p || (!ctx.isAgency && !p.published)) throw notFound();
  return p;
}

/** SQL fragment: project visibility for the current context. Bind $1=tenant, $2=account, $3=isAgency. */
export const VISIBLE_PROJECT_SQL = `p.tenant_id = $1 and p.account_id = $2 and ($3::boolean or p.published)`;

/**
 * Who sees a conversation. Clients need a published project, plus a shared task, or a version they received, or a pin on
 * one that isn't an internal note. Agency members see every conversation of the account. Bind $1=tenant, $2=account,
 * $3=isAgency; tables t (threads) and p (projects).
 */
export const VISIBLE_THREAD_SQL = `
  t.tenant_id = $1 and t.account_id = $2 and ($3::boolean or (
    p.published and (
      t.anchor_kind = 'project'
      or (t.anchor_kind = 'task' and exists (select 1 from portal.tasks k where k.id = t.anchor_id and k.shared))
      or (t.anchor_kind = 'version' and exists (select 1 from portal.versions v where v.id = t.anchor_id and v.published_at is not null))
      or (t.anchor_kind = 'pin' and exists (select 1 from portal.pins pn join portal.versions v on v.id = pn.version_id where pn.id = t.anchor_id and v.published_at is not null and not pn.internal))
    )))`;

/** Active members of an account (for mentions, reviewer choice, recipients). */
export async function accountMembers(ctx: AccessCtx, db?: Db) {
  return q<{ id: string; display_name: string; email: string; role: Role; capabilities: Capability[]; side: string }>(
    `select u.id, u.display_name, u.email, m.role, m.capabilities, u.side
       from portal.memberships m join portal.users u on u.id = m.user_id and u.tenant_id = m.tenant_id
      where m.account_id = $1 and m.tenant_id = $2 and m.active and m.revoked_at is null and u.active
      order by u.side, u.display_name`,
    [ctx.accountId, ctx.tenantId],
    db,
  );
}
