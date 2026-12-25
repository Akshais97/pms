import "server-only";
import { one, q } from "../../db";
import { notFound } from "../../errors";
import { isUuid, type AccessCtx } from "../../access";
import { accountOf, type AgencyCtx } from "../../agency";

/** Find which client a record belongs to and return the caller's access there. 404 when it isn't one of theirs. */
const OWNER = {
  brief: `select account_id from portal.briefs where id=$1`,
  creative: `select account_id from portal.deliverables where id=$1`,
  version: `select d.account_id from portal.versions v join portal.deliverables d on d.id=v.deliverable_id where v.id=$1`,
  task: `select account_id from portal.tasks where id=$1`,
  delay: `select account_id from portal.blockers where id=$1`,
  change: `select sl.account_id from portal.change_requests cr join portal.scope_lines sl on sl.id=cr.scope_line_id where cr.id=$1`,
  proposal: `select account_id from portal.date_proposals where id=$1`,
  draft: `select account_id from portal.report_drafts where id=$1`,
  notice: `select account_id from portal.outbox where id=$1`,
} as const;
export async function ctxFor(a: AgencyCtx, kind: keyof typeof OWNER, id: string): Promise<AccessCtx> {
  if (!isUuid(id)) throw notFound();
  return accountOf(a, (await one<{ account_id: string }>(OWNER[kind], [id]))?.account_id);
}

export type Person = { id: string; name: string; title: string | null; role: string; isPM: boolean; reviews: boolean };
/** Agency people who work on each of these clients. */
export async function peopleByClient(ids: string[]) {
  const rows = await q<{ account_id: string; id: string; name: string; title: string | null; role: string; caps: string[]; admin: boolean }>(
    `select m.account_id, u.id, u.display_name "name", u.job_title title, m.role, m.capabilities caps, u.agency_admin "admin" from portal.memberships m join portal.users u on u.id=m.user_id
      where m.account_id = any($1::uuid[]) and m.active and m.revoked_at is null and u.active and m.role like 'agency_%' order by u.display_name`, [ids]);
  const out: Record<string, Person[]> = Object.fromEntries(ids.map((id) => [id, []]));
  for (const r of rows) {
    const isPM = r.role === "agency_pm" || r.admin;
    out[r.account_id].push({ id: r.id, name: r.name, title: r.title, role: r.role, isPM, reviews: isPM || r.caps.includes("brand_manager") });
  }
  return out;
}
export const clientList = (a: AgencyCtx) => a.accounts.map((x) => ({ id: x.accountId, name: x.accountName, timezone: x.timezone, isPM: x.isPM }));
