import "server-only";
import type { PoolClient } from "pg";
import { agencyContexts, type AccessCtx } from "./access";
import type { SessionUser } from "./auth";
import { payloadHash } from "./commands";
import { one, tx } from "./db";
import { ApiError, forbidden, invalid, notFound } from "./errors";

/** The signed-in agency person and every client they work on. */
export type AgencyCtx = { user: SessionUser; tenantId: string; isAdmin: boolean; accounts: AccessCtx[]; ids: string[] };

export async function agencyCtx(user: SessionUser): Promise<AgencyCtx> {
  if (user.side !== "agency") throw notFound();
  const [accounts, me] = await Promise.all([
    agencyContexts(user),
    one<{ agency_admin: boolean }>(`select agency_admin from portal.users where id=$1 and active`, [user.id]),
  ]);
  return { user, tenantId: user.tenantId, isAdmin: me?.agency_admin === true, accounts, ids: accounts.map((a) => a.accountId) };
}

/** One of the caller's own clients, or 404. */
export function accountOf(a: AgencyCtx, id: string | null | undefined): AccessCtx {
  const hit = a.accounts.find((x) => x.accountId === id);
  if (!hit) throw notFound();
  return hit;
}
/** Narrow a cross-client list to one client when the page asks for it. */
export const scopeIds = (a: AgencyCtx, clientId?: string | null) => (clientId ? [accountOf(a, clientId).accountId] : a.ids);

export function requireAdmin(a: AgencyCtx) {
  if (!a.isAdmin) throw forbidden("Only an agency admin can do this.");
}
export const isManager = (a: AgencyCtx) => a.isAdmin || a.accounts.some((x) => x.isPM);

const REQ_ID = /^[A-Za-z0-9_-]{8,80}$/;
/** runCommand for changes that belong to the agency rather than to one client account. Same replay rules. */
export async function runAgencyCommand<T extends Record<string, unknown>>(a: AgencyCtx, command: string, requestId: string, payload: unknown, summary: string | null, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  if (!REQ_ID.test(requestId)) throw invalid({ requestId: "A request ID is required." });
  const hash = payloadHash(payload);
  const stored = () => one<{ payload_hash: string; result: T }>(`select payload_hash, result from portal.agency_receipts where actor_id=$1 and command=$2 and request_id=$3`, [a.user.id, command, requestId]);
  const replay = (r: { payload_hash: string; result: T }) => {
    if (r.payload_hash !== hash) throw new ApiError(409, "request_reused", "This request was already used for different details. Reload and try again.");
    return { ...r.result, replayed: true };
  };
  const hit = await stored();
  if (hit) return replay(hit);
  try {
    return await tx(async (c) => {
      const result = await fn(c);
      await c.query(`insert into portal.agency_receipts(actor_id, command, request_id, payload_hash, result) values ($1,$2,$3,$4,$5)`, [a.user.id, command, requestId, hash, JSON.stringify(result)]);
      if (summary) await c.query(`insert into portal.agency_log(tenant_id, actor_id, kind, summary) values ($1,$2,$3,$4)`, [a.tenantId, a.user.id, command, summary]);
      return result;
    });
  } catch (e) {
    if ((e as { constraint?: string }).constraint === "agency_receipts_pkey") {
      const won = await stored();
      if (won) return replay(won);
    }
    throw e;
  }
}
