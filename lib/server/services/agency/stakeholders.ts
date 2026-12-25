import "server-only";
import type { PoolClient } from "pg";
import type { AccessCtx } from "../../access";

/** Everyone on the agency side with a stake in a piece of work: project and brand managers, its owner, its reviewer and whoever has it in their day. */
export async function stakeholders(c: PoolClient, ctx: AccessCtx, kind: "task" | "creative", id: string) {
  const r = await c.query<{ u: string }>(
    `select m.user_id u from portal.memberships m where m.account_id=$1 and m.active and m.revoked_at is null and m.role like 'agency_%' and (m.role='agency_pm' or 'brand_manager' = any(m.capabilities))
     union select user_id from portal.work_slots where work_kind=$2 and work_id=$3 and account_id=$1 and removed_at is null
     union select owner_user_id from portal.tasks where $2='task' and id=$3 and account_id=$1 and owner_user_id is not null
     union select owner_user_id from portal.deliverables where $2='creative' and id=$3 and account_id=$1 and owner_user_id is not null
     union select ir.reviewer_user_id from portal.internal_reviews ir join portal.versions v on v.id=ir.version_id where $2='creative' and v.deliverable_id=$3 and ir.reviewer_user_id is not null`, [ctx.accountId, kind, id]);
  return r.rows.map((x) => x.u);
}
