import "server-only";
import { one, q } from "../db";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { isUuid, requireAgency, requirePM, type AccessCtx, type Capability, type Role } from "../access";
import { runCommand } from "../commands";
import { logActivity, queueNotice } from "../notify";
import { supabaseAdmin } from "../auth";
import { sendResetLink } from "../passwords";

/** Sharing state the agency controls: which projects and tasks the client can see. */
export async function sharingState(ctx: AccessCtx) {
  requireAgency(ctx);
  const projects = await q<{ id: string; name: string; published: boolean; period: string | null; revision: number }>(
    `select id, name, published, period, revision from portal.projects where tenant_id=$1 and account_id=$2 order by period desc nulls last, name`,
    [ctx.tenantId, ctx.accountId],
  );
  const tasks = await q<{ id: string; project_id: string; title: string; shared: boolean; side: string }>(
    `select id, project_id, title, shared, side from portal.tasks where tenant_id=$1 and account_id=$2 order by coalesce(agreed_due, original_due) nulls last, title`,
    [ctx.tenantId, ctx.accountId],
  );
  const members = await q<{ id: string; display_name: string; email: string; side: string; role: Role; capabilities: Capability[]; active: boolean; revoked_at: Date | null }>(
    `select u.id, u.display_name, u.email, u.side, m.role, m.capabilities, m.active, m.revoked_at from portal.memberships m join portal.users u on u.id=m.user_id where m.account_id=$1 and m.tenant_id=$2 order by u.side, u.display_name`,
    [ctx.accountId, ctx.tenantId],
  );
  return { projects, tasks, members, canManage: ctx.isPM };
}

export async function setProjectPublished(ctx: AccessCtx, projectId: string, input: { requestId: string; published: boolean }) {
  requirePM(ctx);
  if (!isUuid(projectId)) throw notFound();
  const p = await one<{ id: string; name: string; published: boolean }>(`select id, name, published from portal.projects where id=$1 and tenant_id=$2 and account_id=$3`, [projectId, ctx.tenantId, ctx.accountId]);
  if (!p) throw notFound();
  return runCommand(ctx, "project.share", input.requestId, { projectId, ...input }, async (c) => {
    await c.query(`update portal.projects set published=$2 where id=$1`, [projectId, input.published]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId, actorId: ctx.user.id, kind: input.published ? "project.shared" : "project.unshared", subjectKind: "project", subjectId: projectId, summary: `${p.name} ${input.published ? "shared with the client" : "hidden from the client"}`, clientVisible: input.published });
    // A brief prepared while the project was private reaches the client now, once.
    if (input.published && !p.published) {
      const { noticeBriefRequested } = await import("./planning");
      const waiting = await c.query<{ id: string; title: string; due_at: Date | null }>(`select id, title, due_at from portal.briefs where project_id=$1 and kind='monthly' and status='draft' and closed_at is null`, [projectId]);
      for (const b of waiting.rows) await noticeBriefRequested(c, ctx, { id: b.id, title: b.title, dueAt: b.due_at });
    }
    return { id: projectId, published: input.published };
  });
}

export async function setTaskShared(ctx: AccessCtx, taskId: string, input: { requestId: string; shared: boolean }) {
  requirePM(ctx);
  if (!isUuid(taskId)) throw notFound();
  const t = await one<{ id: string; title: string; project_id: string }>(`select id, title, project_id from portal.tasks where id=$1 and tenant_id=$2 and account_id=$3`, [taskId, ctx.tenantId, ctx.accountId]);
  if (!t) throw notFound();
  return runCommand(ctx, "task.share", input.requestId, { taskId, ...input }, async (c) => {
    // A task's existing private history stays private: only the task itself becomes visible.
    await c.query(`update portal.tasks set shared=$2 where id=$1`, [taskId, input.shared]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: t.project_id, actorId: ctx.user.id, kind: input.shared ? "task.shared" : "task.unshared", subjectKind: "task", subjectId: taskId, summary: `“${t.title}” ${input.shared ? "shared with the client" : "made private"}`, clientVisible: false });
    return { id: taskId, shared: input.shared };
  });
}

const CLIENT_ROLES: Role[] = ["client_contributor", "client_approver"];
const AGENCY_ROLES: Role[] = ["agency_member", "agency_pm"];

/**
 * Add a person to this account and email them a link to set their own password.
 * The agency PM can add anyone; a client admin can add client users to their own account.
 */
export async function inviteMember(ctx: AccessCtx, input: { requestId: string; email: string; name: string; role: Role; capabilities: Capability[]; origin: string }) {
  const clientAdmin = !ctx.isAgency && ctx.capabilities.includes("client_admin");
  if (!ctx.isPM && !clientAdmin) throw forbidden("Only the agency PM or a client admin can add people.");
  if (clientAdmin && !CLIENT_ROLES.includes(input.role)) throw forbidden("Client admins can add client users only.");
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw invalid({ email: "Enter a valid email address." });
  if (!name) throw invalid({ name: "Enter their name." });
  const side = AGENCY_ROLES.includes(input.role) ? "agency" : "client";
  const caps = side === "client" ? input.capabilities.filter((c) => ["approve_creative", "approve_commercial", "client_admin"].includes(c)) : input.role === "agency_member" ? input.capabilities.filter((c) => c === "brand_manager") : [];

  const existing = await one<{ id: string; side: string; tenant_id: string }>(`select id, side, tenant_id from portal.users where lower(email)=$1`, [email]);
  if (existing && existing.tenant_id !== ctx.tenantId) throw conflict("That email belongs to another organisation's portal. Use a different address.");
  if (existing && existing.side !== side) throw conflict(`That person is already set up as ${existing.side === "agency" ? "agency staff" : "a client user"}.`);
  let userId = existing?.id;
  // A client admin adds new people. Changing what an existing person may do, or bringing back someone who
  // was removed, stays with the agency.
  if (clientAdmin && userId && (await one(`select 1 from portal.memberships where account_id=$1 and user_id=$2`, [ctx.accountId, userId]))) throw conflict("That person is already on this account, or was removed from it. Ask your agency to change their access.");
  if (!userId) {
    const sb = supabaseAdmin();
    const created = await sb.auth.admin.createUser({ email, email_confirm: true, user_metadata: { display_name: name } });
    if (created.data.user) userId = created.data.user.id;
    else {
      // Already has a sign-in elsewhere in this project: find its id without touching the password.
      const link = await sb.auth.admin.generateLink({ type: "magiclink", email });
      userId = link.data.user?.id;
    }
    if (!userId) throw conflict("We couldn't create a sign-in for that email. Check the address and try again.");
  }
  const result = await runCommand(ctx, "member.invite", input.requestId, { ...input, origin: undefined }, async (c) => {
    await c.query(`insert into portal.users(id, tenant_id, email, display_name, side, is_synthetic) values ($1,$2,$3,$4,$5,false) on conflict (id) do update set active=true`, [userId, ctx.tenantId, email, name, side]);
    const m = await c.query(
      `insert into portal.memberships(tenant_id, account_id, user_id, role, capabilities) values ($1,$2,$3,$4,$5)
       on conflict (account_id, user_id) do update set role=excluded.role, capabilities=excluded.capabilities, active=true, revoked_at=null returning id`,
      [ctx.tenantId, ctx.accountId, userId, input.role, caps],
    );
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: null, actorId: ctx.user.id, kind: "member.added", subjectKind: "membership", subjectId: m.rows[0].id, summary: `${ctx.user.displayName} added ${name}`, clientVisible: side === "client" });
    await queueNotice(c, {
      tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [userId!], kind: "member.added",
      title: `You've been added to ${ctx.accountName}`,
      body: `${ctx.user.displayName} added you to the ${ctx.accountName} workspace.\n\nA separate email will arrive with a link to set your password. If it has expired, open the portal, choose “Log in”, then “Forgot your password?”.`,
      link: "/?login=1", eventKey: `member:${m.rows[0].id}:invited:${input.requestId}`,
    });
    return { userId: userId!, invited: true };
  });
  // The set-password email itself comes from Supabase Auth, the same reset the ERP uses.
  await sendResetLink(email, input.origin);
  return result;
}

export async function revokeMember(ctx: AccessCtx, userId: string, input: { requestId: string }) {
  requirePM(ctx);
  if (!isUuid(userId)) throw notFound();
  if (userId === ctx.user.id) throw invalid({ userId: "You can't remove yourself." });
  const m = await one<{ id: string; display_name: string }>(`select m.id, u.display_name from portal.memberships m join portal.users u on u.id=m.user_id where m.account_id=$1 and m.user_id=$2 and m.tenant_id=$3 and m.active`, [ctx.accountId, userId, ctx.tenantId]);
  if (!m) throw notFound();
  return runCommand(ctx, "member.revoke", input.requestId, { userId }, async (c) => {
    // Access ends on their next request: every request re-resolves the membership.
    await c.query(`update portal.memberships set active=false, revoked_at=now() where id=$1`, [m.id]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: null, actorId: ctx.user.id, kind: "member.removed", subjectKind: "membership", subjectId: m.id, summary: `${ctx.user.displayName} removed ${m.display_name}`, clientVisible: false });
    return { userId };
  });
}
