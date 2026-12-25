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
  const lines = await q<{ id: string; period: string; category: string; original_units: number; approved: number; delivered: number; revision: number }>(
    `select sl.id, sl.period, sl.category, sl.original_units, sl.revision,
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
    lines: lines.map((l) => ({ id: l.id, period: l.period, category: l.category, revision: l.revision, ...ledger(l.original_units, l.approved, l.delivered) })),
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
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: await accountPMs(c, ctx.accountId, ctx.tenantId), kind: "change.requested", title: `Extra work requested: ${input.units} ${l.category}`, body: input.reason, link: `/agency/commercial?client=${ctx.accountId}&change=${r.rows[0].id}`, eventKey: `change:${r.rows[0].id}:requested` });
    return { id: r.rows[0].id, status: "requested" };
  });
}

export async function quoteChange(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; costMinor: number; currency: string; scheduleImpact: string; estimatedMinutes?: number | null }) {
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
    await c.query(`update portal.change_requests set status='quoted', quote_revision=quote_revision+1, cost_minor=$2, currency=$3, schedule_impact=$4, estimated_minutes=$5, revision=revision+1 where id=$1`, [id, input.costMinor, input.currency, input.scheduleImpact, input.estimatedMinutes ?? null]);
    // Every price sent to the client stays on record, with the time it was based on (agency only).
    await c.query(`insert into portal.change_quotes(change_id, seq, units, cost_minor, currency, schedule_impact, estimated_minutes, quoted_by, quoted_at)
      select id, quote_revision, units, cost_minor, currency, coalesce(schedule_impact, ''), estimated_minutes, $2, $3 from portal.change_requests where id=$1`, [id, ctx.user.id, now()]);
    const approvers = (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and active and 'approve_commercial' = any(capabilities)`, [ctx.accountId])).rows.map((x) => x.user_id);
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: approvers, kind: "change.quoted", title: `Quote ready: ${r.units} extra units`, body: `${(input.costMinor / 100).toFixed(2)} ${input.currency}. ${input.scheduleImpact}`, link: `/w/${ctx.accountId}/scope?change=${id}`, eventKey: `change:${id}:quote:${r.revision}` });
    return { id, status: "quoted", revision: r.revision + 1 };
  });
}

/** Commercial decision on the exact quote revision. Separate grant from creative approval. Approval adds allowance once. */
export async function decideQuote(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; outcome: "approved" | "declined"; note?: string }) {
  if (!canDecideCommercial(ctx)) throw forbidden("Approving extra cost needs a commercial approval grant on this account.");
  if (!isUuid(id)) throw notFound();
  return runCommand(ctx, "change.decide", input.requestId, { id, ...input }, async (c) => {
    const cr = await c.query<{ status: string; revision: number; units: number; category: string }>(
      `select cr.status, cr.revision, cr.units, sl.category from portal.change_requests cr join portal.scope_lines sl on sl.id=cr.scope_line_id where cr.id=$1 and sl.account_id=$2 for update of cr`, [id, ctx.accountId]);
    const r = cr.rows[0];
    if (!r) throw notFound();
    if (r.status !== "quoted") throw conflict(r.status === "requested" ? "This request hasn't been quoted yet." : "This quote has already been decided.");
    if (r.revision !== input.expectedRevision) throw conflict("The quote changed since you opened it. Review the new quote.");
    await c.query(`update portal.change_requests set status=$2, decided_by=$3, decided_at=$4, decision_note=$5, revision=revision+1 where id=$1`, [id, input.outcome, ctx.user.id, now(), input.note?.trim() || null]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: null, actorId: ctx.user.id, kind: `change.${input.outcome}`, subjectKind: "change", subjectId: id, summary: `Quote ${input.outcome} for ${r.units} extra ${r.category}` });
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: await accountPMs(c, ctx.accountId, ctx.tenantId), kind: `change.${input.outcome}`, title: `Quote ${input.outcome}: ${r.units} ${r.category}`, body: `By ${ctx.user.displayName}.${input.outcome === "approved" ? " Create the work so it reaches the team." : ""}${input.note?.trim() ? ` “${input.note.trim()}”` : ""}`, link: `/agency/commercial?client=${ctx.accountId}&change=${id}`, eventKey: `change:${id}:decided` });
    return { id, status: input.outcome, revision: r.revision + 1 };
  });
}

/** Idempotent delivery record: one per deliverable and line. Requires an approved deliverable. */
/**
 * Record an approved deliverable against a scope line. A deliverable counts once in the whole ledger:
 * a retry, a second click or a later revision of the same deliverable never adds a second unit.
 */
export async function recordDelivery(ctx: AccessCtx, deliverableId: string, input: { requestId: string; scopeLineId: string; note?: string }) {
  requirePM(ctx);
  const l = await line(ctx, input.scopeLineId);
  if (!isUuid(deliverableId)) throw notFound();
  return runCommand(ctx, "delivery.record", input.requestId, { deliverableId, ...input }, async (c) => {
    const d = await c.query<{ released_version_id: string | null; title: string; project_id: string }>(`select released_version_id, title, project_id from portal.deliverables where id=$1 and account_id=$2 and tenant_id=$3 for update`, [deliverableId, ctx.accountId, ctx.tenantId]);
    if (!d.rows[0]) throw notFound();
    if (!d.rows[0].released_version_id) throw new ApiError(409, "not_approved", "Only approved deliverables can be recorded as delivered.");
    const other = await c.query<{ period: string; category: string }>(`select sl.period, sl.category from portal.deliveries dv join portal.scope_lines sl on sl.id=dv.scope_line_id where dv.deliverable_id=$1 and dv.scope_line_id <> $2`, [deliverableId, l.id]);
    if (other.rows[0]) throw conflict(`This deliverable is already counted under ${other.rows[0].period} ${other.rows[0].category.replace(/_/g, " ")}. Remove it there first.`);
    const r = await c.query(`insert into portal.deliveries(scope_line_id, deliverable_id, recorded_by, version_id, note) values ($1,$2,$3,$4,$5) on conflict (scope_line_id, deliverable_id) do nothing returning id`,
      [l.id, deliverableId, ctx.user.id, d.rows[0].released_version_id, input.note?.trim() ?? ""]);
    if (r.rowCount) await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: d.rows[0].project_id, actorId: ctx.user.id, kind: "delivery.recorded", subjectKind: "deliverable", subjectId: deliverableId, summary: `Delivered against ${l.period} ${l.category.replace(/_/g, " ")}: ${d.rows[0].title}` });
    return { deliverableId, scopeLineId: l.id, recorded: (r.rowCount ?? 0) > 0 };
  });
}

/** Undo a delivery recorded in error. The activity log keeps the history. */
export async function removeDelivery(ctx: AccessCtx, deliverableId: string, input: { requestId: string; scopeLineId: string }) {
  requirePM(ctx);
  const l = await line(ctx, input.scopeLineId);
  if (!isUuid(deliverableId)) throw notFound();
  return runCommand(ctx, "delivery.remove", input.requestId, { deliverableId, ...input }, async (c) => {
    const r = await c.query<{ title: string; project_id: string }>(
      `delete from portal.deliveries dv using portal.deliverables d where dv.scope_line_id=$1 and dv.deliverable_id=$2 and d.id=dv.deliverable_id and d.account_id=$3 returning d.title, d.project_id`,
      [l.id, deliverableId, ctx.accountId]);
    if (!r.rows[0]) throw notFound();
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: r.rows[0].project_id, actorId: ctx.user.id, kind: "delivery.removed", subjectKind: "deliverable", subjectId: deliverableId, summary: `Delivery removed from ${l.period} ${l.category.replace(/_/g, " ")}: ${r.rows[0].title}` });
    return { deliverableId, scopeLineId: l.id, removed: true };
  });
}

const CATEGORY = /^[a-z0-9][a-z0-9_ -]{0,39}$/i;

/** Agency maintains the monthly commitment per category. Zero is a valid commitment (nothing contracted). */
export async function saveScopeLine(ctx: AccessCtx, input: { requestId: string; period: string; category: string; originalUnits: number; expectedRevision?: number }) {
  requirePM(ctx);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.period)) throw invalid({ period: "Choose a month." });
  const category = input.category.trim().toLowerCase().replace(/\s+/g, "_");
  if (!CATEGORY.test(category)) throw invalid({ category: "Use a short category name such as posts or reels." });
  if (!Number.isInteger(input.originalUnits) || input.originalUnits < 0 || input.originalUnits > 10000) throw invalid({ originalUnits: "Enter a whole number of units (0 or more)." });
  return runCommand(ctx, "scope.save", input.requestId, { ...input, category }, async (c) => {
    const existing = await c.query<{ id: string; original_units: number; revision: number }>(`select id, original_units, revision from portal.scope_lines where account_id=$1 and period=$2 and category=$3 for update`, [ctx.accountId, input.period, category]);
    const at = now();
    if (existing.rows[0]) {
      const e = existing.rows[0];
      if (input.expectedRevision === undefined) throw conflict(`${input.period} ${category.replace(/_/g, " ")} already exists. Edit that line instead.`, { scopeLineId: e.id });
      if (input.expectedRevision !== e.revision) throw conflict("This line was changed by someone else. Reload to see the latest version.");
      await c.query(`update portal.scope_lines set original_units=$2, revision=revision+1, updated_by=$3, updated_at=$4 where id=$1`, [e.id, input.originalUnits, ctx.user.id, at]);
      await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: null, actorId: ctx.user.id, kind: "scope.updated", subjectKind: "scope_line", subjectId: e.id, summary: `Scope for ${input.period} ${category.replace(/_/g, " ")}: ${e.original_units} → ${input.originalUnits} units` });
      return { id: e.id, revision: e.revision + 1 };
    }
    const r = await c.query<{ id: string; revision: number }>(`insert into portal.scope_lines(tenant_id, account_id, period, category, original_units, updated_by, updated_at) values ($1,$2,$3,$4,$5,$6,$7) returning id, revision`,
      [ctx.tenantId, ctx.accountId, input.period, category, input.originalUnits, ctx.user.id, at]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: null, actorId: ctx.user.id, kind: "scope.created", subjectKind: "scope_line", subjectId: r.rows[0].id, summary: `Scope for ${input.period} ${category.replace(/_/g, " ")}: ${input.originalUnits} units` });
    return { id: r.rows[0].id, revision: r.rows[0].revision };
  });
}

/** Agency view: what each line counts, and approved deliverables not yet counted anywhere. */
export async function deliveryBook(ctx: AccessCtx, period?: string) {
  requirePM(ctx);
  const [counted, candidates] = await Promise.all([
    q(`select dv.scope_line_id, dv.deliverable_id, d.title, d.category, v.seq, dv.recorded_at, u.display_name recorded_by, dv.note
         from portal.deliveries dv join portal.scope_lines sl on sl.id=dv.scope_line_id join portal.deliverables d on d.id=dv.deliverable_id
         left join portal.versions v on v.id = dv.version_id left join portal.users u on u.id=dv.recorded_by
        where sl.account_id=$1 and sl.tenant_id=$2 and ($3::text is null or sl.period=$3) order by dv.recorded_at`, [ctx.accountId, ctx.tenantId, period ?? null]),
    q(`select d.id, d.title, d.category, v.seq, (select max(x.decided_at) from portal.decisions x where x.version_id = v.id) approved_at from portal.deliverables d join portal.versions v on v.id=d.released_version_id
        where d.account_id=$1 and d.tenant_id=$2 and not exists (select 1 from portal.deliveries dv where dv.deliverable_id=d.id) order by approved_at desc nulls last limit 200`, [ctx.accountId, ctx.tenantId]),
  ]);
  return { counted, candidates };
}
