import "server-only";
import type { PoolClient } from "pg";

export type Notice = {
  tenantId: string;
  accountId: string;
  userIds: string[];
  kind: string;
  title: string;
  body: string;
  link: string; // local path only
  /** Stable per event; recipient and channel are appended. */
  eventKey: string;
  email?: boolean;
  excludeUserId?: string;
};

/**
 * Queue in-app notifications and email outbox rows inside the caller's transaction.
 * Deduplicated per event, recipient and channel. Recipients must be active members of the account.
 */
export async function queueNotice(c: PoolClient, n: Notice) {
  if (!n.link.startsWith("/")) throw new Error("notice link must be a local path");
  const ids = [...new Set(n.userIds.filter((u) => u && u !== n.excludeUserId))];
  if (!ids.length) return;
  const recipients = await c.query<{ id: string; email: string }>(
    `select u.id, u.email from portal.users u join portal.memberships m on m.user_id = u.id and m.tenant_id = u.tenant_id
      where u.id = any($1::uuid[]) and m.account_id = $2 and m.tenant_id = $3 and m.active and m.revoked_at is null and u.active`,
    [ids, n.accountId, n.tenantId],
  );
  for (const r of recipients.rows) {
    await c.query(
      `insert into portal.notifications(tenant_id, account_id, user_id, kind, title, body, link, dedupe_key)
       values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (dedupe_key) do nothing`,
      [n.tenantId, n.accountId, r.id, n.kind, n.title, n.body, n.link, `${n.eventKey}:${r.id}:app`],
    );
    if (n.email !== false) {
      const origin = process.env.PORTAL_ORIGIN ?? "http://localhost:3001";
      await c.query(
        `insert into portal.outbox(tenant_id, account_id, user_id, to_email, subject, body, dedupe_key)
         values ($1,$2,$3,$4,$5,$6,$7) on conflict (dedupe_key) do nothing`,
        [n.tenantId, n.accountId, r.id, r.email, n.title, `${n.body}\n\nOpen: ${origin}${n.link}`, `${n.eventKey}:${r.id}:email`],
      );
    }
  }
}

export async function logActivity(
  c: PoolClient,
  a: { tenantId: string; accountId: string; projectId: string | null; actorId: string | null; kind: string; subjectKind: string; subjectId: string; summary: string; clientVisible?: boolean },
) {
  await c.query(
    `insert into portal.activity(tenant_id, account_id, project_id, actor_id, kind, subject_kind, subject_id, summary, client_visible)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [a.tenantId, a.accountId, a.projectId, a.actorId, a.kind, a.subjectKind, a.subjectId, a.summary, a.clientVisible ?? true],
  );
}

/** Account PMs (recipients for agency-side notices). */
export async function accountPMs(c: PoolClient, accountId: string, tenantId: string) {
  const r = await c.query<{ user_id: string }>(
    `select user_id from portal.memberships where account_id=$1 and tenant_id=$2 and role='agency_pm' and active and revoked_at is null`,
    [accountId, tenantId],
  );
  return r.rows.map((x) => x.user_id);
}
