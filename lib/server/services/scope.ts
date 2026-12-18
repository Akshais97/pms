import "server-only";
import { one, q } from "../db";
import { now } from "../clock";
import { ApiError, conflict, forbidden, invalid, notFound } from "../errors";
import { canDecideCommercial, isUuid, requireClient, requirePM, type AccessCtx } from "../access";
import { runCommand } from "../commands";
import { accountPMs, logActivity, queueNotice } from "../notify";

/** Ledger arithmetic (TRD §7). Pure, so it is unit-tested directly. */
export function ledger(original: number, approvedExtras: number, delivered: number) {
  return {
    original,
    approvedExtras,
    delivered,
    authorised: original + approvedExtras,
    remaining: Math.max(0, original + approvedExtras - delivered),
    originalCovered: Math.min(delivered, original),
    originalOverflow: Math.max(0, delivered - original),
    unauthorised: Math.max(0, delivered - original - approvedExtras),
    fulfilment: original > 0 ? Math.min(delivered, original) / original : null,
  };
}

export async function getScope(ctx: AccessCtx, period?: string) {
  if (period && !/^\d{4}-\d{2}$/.test(period)) throw invalid({ period: "Choose a month." });
  const lines = await q<{ id: string; period: string; category: string; original_units: number; approved: number; delivered: number }>(
    `select sl.id, sl.period, sl.category, sl.original_units,
            coalesce((select sum(units) from portal.change_requests cr where cr.scope_line_id = sl.id and cr.status='approved'),0)::int approved,
            (select count(*)::int from portal.deliveries dv where dv.scope_line_id = sl.id) delivered
       from portal.scope_lines sl where sl.tenant_id=$1 and sl.account_id=$2 and ($3::text is null or sl.period=$3) order by sl.period desc, sl.category`,
    [ctx.tenantId, ctx.accountId, period ?? null],
  );
  const changes = await q(
    `select cr.id, cr.scope_line_id, sl.category, sl.period, cr.units, cr.reason, cr.status, cr.quote_revision, cr.cost_minor, cr.currency, cr.schedule_impact, cr.decided_at, cr.revision, cr.created_at
       from portal.change_requests cr join portal.scope_lines sl on sl.id=cr.scope_line_id where sl.tenant_id=$1 and sl.account_id=$2 and ($3::text is null or sl.period=$3) order by cr.created_at desc`,
    [ctx.tenantId, ctx.accountId, period ?? null],
  );
  // Commercial terms shown to clients only once quoted.
  const safeChanges = changes.map((c) => (ctx.isAgency || c.status !== "requested" ? c : { ...c, cost_minor: null, currency: null }));
  return {
    asOf: now().toISOString(),
    canDecideCommercial: canDecideCommercial(ctx),
    lines: lines.map((l) => ({ id: l.id, period: l.period, category: l.category, ...ledger(l.original_units, l.approved, l.delivered) })),
    changes: safeChanges,
  };
}

async function line(ctx: AccessCtx, id: string) {
  if (!isUuid(id)) throw notFound();
  const l = await one<{ id: string; category: string; period: string }>(`select id, category, period from portal.scope_lines where id=$1 and tenant_id=$2 and account_id=$3`, [id, ctx.tenantId, ctx.accountId]);
  if (!l) throw notFound();
  return l;
}

export async function requestChange(ctx: AccessCtx, input: { requestId: string; scopeLineId: string; units: number; reason: string }) {
  requireClient(ctx);
  const l = await line(ctx, input.scopeLineId);
  if (!Number.isInteger(input.units) || input.units < 1 || input.units > 500) throw invalid({ units: "Enter a whole number of units." });
  if (!input.reason.trim()) throw invalid({ reason: "Say what you need." });
  return runCommand(ctx, "change.request", input.requestId, input, async (c) => {
    const r = await c.query<{ id: string }>(`insert into portal.change_requests(scope_line_id, units, reason, requested_by) values ($1,$2,$3,$4) returning id`, [l.id, input.units, input.reason, ctx.user.id]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: null, actorId: ctx.user.id, kind: "change.requested", subjectKind: "change", subjectId: r.rows[0].id, summary: `Requested ${input.units} extra ${l.category} (${l.period})` });
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: await accountPMs(c, ctx.accountId, ctx.tenantId), kind: "change.requested", title: `Extra work requested: ${input.units} ${l.category}`, body: input.reason, link: `/w/${ctx.accountId}/scope?change=${r.rows[0].id}`, eventKey: `change:${r.rows[0].id}:requested` });
    return { id: r.rows[0].id, status: "requested" };
  });
}

export async function quoteChange(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; costMinor: number; currency: string; scheduleImpact: string }) {
  requirePM(ctx);
  if (!isUuid(id)) throw notFound();
  if (!Number.isInteger(input.costMinor) || input.costMinor < 0) throw invalid({ costMinor: "Enter the price." });
  if (!/^[A-Z]{3}$/.test(input.currency)) throw invalid({ currency: "Use a 3-letter currency code." });
  return runCommand(ctx, "change.quote", input.requestId, { id, ...input }, async (c) => {
    const cr = await c.query<{ status: string; revision: number; scope_line_id: string; units: number }>(
      `select cr.status, cr.revision, cr.scope_line_id, cr.units from portal.change_requests cr join portal.scope_lines sl on sl.id=cr.scope_line_id where cr.id=$1 and sl.account_id=$2 for update of cr`, [id, ctx.accountId]);
    const r = cr.rows[0];
    if (!r) throw notFound();
    if (r.revision !== input.expectedRevision) throw conflict("This request changed. Reload and try again.");
    if (!["requested", "quoted"].includes(r.status)) throw conflict("This request has already been decided.");
    await c.query(`update portal.change_requests set status='quoted', quote_revision=quote_revision+1, cost_minor=$2, currency=$3, schedule_impact=$4, revision=revision+1 where id=$1`, [id, input.costMinor, input.currency, input.scheduleImpact]);
    const approvers = (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and active and 'approve_commercial' = any(capabilities)`, [ctx.accountId])).rows.map((x) => x.user_id);
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: approvers, kind: "change.quoted", title: `Quote ready: ${r.units} extra units`, body: `${(input.costMinor / 100).toFixed(2)} ${input.currency}. ${input.scheduleImpact}`, link: `/w/${ctx.accountId}/scope?change=${id}`, eventKey: `change:${id}:quote:${r.revision}` });
    return { id, status: "quoted", revision: r.revision + 1 };
  });
}

/** Commercial decision on the exact quote revision. Separate grant from creative approval. Approval adds allowance once. */
export async function decideQuote(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; outcome: "approved" | "declined" }) {
  if (!canDecideCommercial(ctx)) throw forbidden("Approving extra cost needs a commercial approval grant on this account.");
  if (!isUuid(id)) throw notFound();
  return runCommand(ctx, "change.decide", input.requestId, { id, ...input }, async (c) => {
    const cr = await c.query<{ status: string; revision: number; units: number; category: string }>(
      `select cr.status, cr.revision, cr.units, sl.category from portal.change_requests cr join portal.scope_lines sl on sl.id=cr.scope_line_id where cr.id=$1 and sl.account_id=$2 for update of cr`, [id, ctx.accountId]);
    const r = cr.rows[0];
    if (!r) throw notFound();
    if (r.status !== "quoted") throw conflict(r.status === "requested" ? "This request hasn't been quoted yet." : "This quote has already been decided.");
    if (r.revision !== input.expectedRevision) throw conflict("The quote changed since you opened it. Review the new quote.");
    await c.query(`update portal.change_requests set status=$2, decided_by=$3, decided_at=$4, revision=revision+1 where id=$1`, [id, input.outcome, ctx.user.id, now()]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: null, actorId: ctx.user.id, kind: `change.${input.outcome}`, subjectKind: "change", subjectId: id, summary: `Quote ${input.outcome} for ${r.units} extra ${r.category}` });
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: await accountPMs(c, ctx.accountId, ctx.tenantId), kind: `change.${input.outcome}`, title: `Quote ${input.outcome}: ${r.units} ${r.category}`, body: `By ${ctx.user.displayName}.`, link: `/w/${ctx.accountId}/scope?change=${id}`, eventKey: `change:${id}:decided` });
    return { id, status: input.outcome, revision: r.revision + 1 };
  });
}

/** Idempotent delivery record: one per deliverable and line. Requires an approved deliverable. */
export async function recordDelivery(ctx: AccessCtx, deliverableId: string, input: { requestId: string; scopeLineId: string }) {
  requirePM(ctx);
  const l = await line(ctx, input.scopeLineId);
  if (!isUuid(deliverableId)) throw notFound();
  return runCommand(ctx, "delivery.record", input.requestId, { deliverableId, ...input }, async (c) => {
    const d = await c.query<{ released_version_id: string | null }>(`select released_version_id from portal.deliverables where id=$1 and account_id=$2`, [deliverableId, ctx.accountId]);
    if (!d.rows[0]) throw notFound();
    if (!d.rows[0].released_version_id) throw new ApiError(409, "not_approved", "Only approved deliverables can be recorded as delivered.");
    const r = await c.query(`insert into portal.deliveries(scope_line_id, deliverable_id, recorded_by) values ($1,$2,$3) on conflict (scope_line_id, deliverable_id) do nothing returning id`, [l.id, deliverableId, ctx.user.id]);
    return { deliverableId, scopeLineId: l.id, recorded: (r.rowCount ?? 0) > 0 };
  });
}
