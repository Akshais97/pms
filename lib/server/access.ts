import "server-only";
import { one, q, type Db } from "./db";
import { forbidden, notFound } from "./errors";
import type { SessionUser } from "./auth";

export type Role = "client_contributor" | "client_approver" | "agency_member" | "agency_pm";
export type Capability = "approve_creative" | "approve_commercial" | "client_admin";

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
  isPM: boolean;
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
  const row = await one<{ name: string; timezone: string; role: Role; capabilities: Capability[]; portal_enabled: boolean; campaign_month: string | null; any_approver: boolean | null }>(
    `select a.name, a.timezone, a.settings->>'campaignMonth' campaign_month, m.role, m.capabilities, a.portal_enabled, (a.settings->>'anyApproverCanDecide')::boolean any_approver
       from portal.memberships m
       join portal.accounts a on a.id = m.account_id and a.tenant_id = m.tenant_id
      where m.account_id = $1 and m.user_id = $2 and m.tenant_id = $3 and m.active and m.revoked_at is null`,
    [accountId, user.id, user.tenantId],
    db,
  );
  if (!row) throw notFound();
  const isAgency = row.role === "agency_pm" || row.role === "agency_member";
  // Clients need the account enabled for the portal. Agency staff can prepare a disabled account.
  if (!isAgency && !row.portal_enabled) throw notFound();
  if (isAgency !== (user.side === "agency")) throw notFound();
  return {
    user,
    tenantId: user.tenantId,
    accountId,
    accountName: row.name,
    campaignMonth: row.campaign_month ?? undefined,
    timezone: row.timezone,
    role: row.role,
    capabilities: row.capabilities ?? [],
    isAgency,
    isPM: row.role === "agency_pm",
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
  if (!ctx.isPM) throw forbidden("Only the assigned agency project manager can do this.");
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
