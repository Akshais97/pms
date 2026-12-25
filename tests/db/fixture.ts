import { randomUUID } from "node:crypto";
import zlib from "node:zlib";
import { pool, q } from "@/lib/server/db";
import { resolveAccount, type AccessCtx } from "@/lib/server/access";
import type { SessionUser } from "@/lib/server/auth";
import { setFakeNow } from "@/lib/server/clock";
import { completeUpload, createUpload, putUploadContent } from "@/lib/server/services/files";

export const ist = (s: string) => new Date(`${s}+05:30`);
export const rid = () => `t-${randomUUID()}`;
const CAL = { workDays: [1, 2, 3, 4, 5], open: "10:00", close: "18:00", holidays: ["2026-12-25", "2027-01-01"] };

/** An isolated synthetic world: tenant 1 with accounts A, B; tenant 2 with C. The brand review step is off here and tested in agency.test.ts. */
export async function makeWorld() {
  setFakeNow(ist("2026-12-18T12:00:00"));
  const tag = `DBTEST ${randomUUID().slice(0, 8)}`;
  const t1 = (await q(`insert into portal.tenants(name) values ($1) returning id`, [`${tag} t1`]))[0].id as string;
  const t2 = (await q(`insert into portal.tenants(name) values ($1) returning id`, [`${tag} t2`]))[0].id as string;
  const users: Record<string, SessionUser> = {};
  const mkUser = async (key: string, tenant: string, side: "client" | "agency") => {
    const id = randomUUID();
    await q(`insert into portal.users(id, tenant_id, email, display_name, side, is_synthetic) values ($1,$2,$3,$4,$5,true)`, [id, tenant, `${key}-${id.slice(0, 6)}@example.com`, key, side]);
    users[key] = { id, tenantId: tenant, email: `${key}@example.com`, displayName: key, side };
  };
  for (const [k, t, s] of [["aContrib", t1, "client"], ["aApprover", t1, "client"], ["aApprover2", t1, "client"], ["pm", t1, "agency"], ["staff", t1, "agency"], ["bClient", t1, "client"], ["cClient", t2, "client"]] as const) await mkUser(k, t, s);
  const acct = async (tenant: string, name: string) => (await q(`insert into portal.accounts(tenant_id, name, timezone, portal_enabled, settings) values ($1,$2,'Asia/Kolkata',true,$3) returning id`, [tenant, `${tag} ${name}`, JSON.stringify({ calendar: CAL, agency: { internalReview: false } })]))[0].id as string;
  const A = await acct(t1, "A"), B = await acct(t1, "B"), C = await acct(t2, "C");
  const mem = (t: string, a: string, u: string, role: string, caps: string[] = []) => q(`insert into portal.memberships(tenant_id, account_id, user_id, role, capabilities) values ($1,$2,$3,$4,$5)`, [t, a, users[u].id, role, caps]);
  await mem(t1, A, "aContrib", "client_contributor");
  await mem(t1, A, "aApprover", "client_approver", ["approve_creative", "approve_commercial"]);
  await mem(t1, A, "aApprover2", "client_approver", ["approve_creative"]);
  await mem(t1, A, "pm", "agency_pm");
  await mem(t1, A, "staff", "agency_member");
  await mem(t1, B, "bClient", "client_approver", ["approve_creative"]);
  await mem(t1, B, "pm", "agency_pm");
  await mem(t2, C, "cClient", "client_approver");
  const proj = async (t: string, a: string, name: string, published = true) => (await q(`insert into portal.projects(tenant_id, account_id, name, published, period) values ($1,$2,$3,$4,'2027-01') returning id`, [t, a, name, published]))[0].id as string;
  const pA = await proj(t1, A, "A Jan campaign"), pA2 = await proj(t1, A, "A Website"), pAHidden = await proj(t1, A, "A unpublished", false), pB = await proj(t1, B, "B project"), pC = await proj(t2, C, "C project");
  const task = (t: string, a: string, p: string, title: string, shared: boolean, extra: Record<string, unknown> = {}) =>
    q(`insert into portal.tasks(tenant_id, account_id, project_id, title, side, shared, internal_notes, internal_due, duration_minutes, depends_on, original_due) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [t, a, p, title, extra.side ?? "agency", shared, extra.notes ?? null, extra.internalDue ?? null, extra.minutes ?? 480, extra.dependsOn ?? [], extra.due ?? null]).then((r) => r[0].id as string);
  await task(t1, A, pA, "Shared A task", true);
  await task(t1, A, pA, "Private QA task", false, { notes: "SECRET cost rate 4200/hr", internalDue: ist("2027-01-08T18:00:00") });
  await task(t1, B, pB, "B secret task", true);
  const ctx = (u: string, a: string) => resolveAccount(users[u], a);
  return { tag, t1, t2, A, B, C, pA, pA2, pAHidden, pB, pC, users, ctx };
}

export async function dropWorld(w: { t1: string; t2: string }) {
  setFakeNow(null);
  const t = [w.t1, w.t2];
  const accts = `(select id from portal.accounts where tenant_id = any($1::uuid[]))`;
  for (const s of [
    // Break references added by 0006 before deleting rows in dependency order.
    `update portal.projects set source_brief_id = null where tenant_id = any($1::uuid[])`,
    `update portal.deliverables set schedule_version_id = null where tenant_id = any($1::uuid[])`,
    `update portal.meeting_items set task_id = null where account_id in ${accts}`,
    // Tables and references from 0008.
    `delete from portal.meeting_responses where meeting_id in (select id from portal.meetings where tenant_id = any($1::uuid[]))`,
    `delete from portal.sent_alerts where tenant_id = any($1::uuid[])`, `delete from portal.work_slots where tenant_id = any($1::uuid[])`,
    `delete from portal.operator_steps where run_id in (select id from portal.operator_runs where tenant_id = any($1::uuid[]))`, `delete from portal.operator_runs where tenant_id = any($1::uuid[])`,
    `update portal.tasks set source_message_id = null where tenant_id = any($1::uuid[])`,
    `update portal.messages set forwarded_from = null where thread_id in (select id from portal.threads where tenant_id = any($1::uuid[]))`,
    // Tables from 0007, before the rows they point at.
    `delete from portal.blocker_corrections where blocker_id in (select id from portal.blockers where tenant_id = any($1::uuid[]))`,
    `update portal.tasks set change_request_id = null where tenant_id = any($1::uuid[])`,
    `delete from portal.change_quotes where change_id in (select cr.id from portal.change_requests cr join portal.scope_lines sl on sl.id=cr.scope_line_id where sl.tenant_id = any($1::uuid[]))`,
    `delete from portal.date_changes where tenant_id = any($1::uuid[])`,
    `delete from portal.internal_reviews where version_id in (select v.id from portal.versions v join portal.deliverables d on d.id=v.deliverable_id where d.tenant_id = any($1::uuid[]))`,
    `delete from portal.report_drafts where tenant_id = any($1::uuid[])`,
    `delete from portal.client_notes where tenant_id = any($1::uuid[])`,
    `delete from portal.client_contacts where tenant_id = any($1::uuid[])`,
    `delete from portal.client_profiles where tenant_id = any($1::uuid[])`,
    `delete from portal.absences where tenant_id = any($1::uuid[])`,
    `delete from portal.agency_settings where tenant_id = any($1::uuid[])`,
    `delete from portal.agency_log where tenant_id = any($1::uuid[])`,
    `delete from portal.agency_receipts where actor_id in (select id from portal.users where tenant_id = any($1::uuid[]))`,
    `delete from portal.qa_runs where tenant_id = any($1::uuid[])`,
    `delete from portal.report_metrics where tenant_id = any($1::uuid[])`,
    `update portal.social_reports set replaces_id = null where tenant_id = any($1::uuid[])`,
    `delete from portal.command_receipts where account_id in ${accts}`,
    `delete from portal.outbox where tenant_id = any($1::uuid[])`, `delete from portal.notifications where tenant_id = any($1::uuid[])`, `delete from portal.activity where tenant_id = any($1::uuid[])`,
    `delete from portal.read_cursors where thread_id in (select id from portal.threads where tenant_id = any($1::uuid[]))`,
    `delete from portal.deliveries where scope_line_id in (select id from portal.scope_lines where tenant_id = any($1::uuid[]))`,
    `delete from portal.change_requests where scope_line_id in (select id from portal.scope_lines where tenant_id = any($1::uuid[]))`,
    `delete from portal.scope_lines where tenant_id = any($1::uuid[])`, `delete from portal.blockers where tenant_id = any($1::uuid[])`,
    `delete from portal.user_prefs where account_id in (select id from portal.accounts where tenant_id = any($1::uuid[]))`, `delete from portal.reminders where tenant_id = any($1::uuid[])`,
    `delete from portal.meeting_items where meeting_id in (select id from portal.meetings where tenant_id = any($1::uuid[]))`, `delete from portal.meetings where tenant_id = any($1::uuid[])`,
    `delete from portal.date_proposals where tenant_id = any($1::uuid[])`, `delete from portal.published_reports where tenant_id = any($1::uuid[])`,
    `delete from portal.decisions where deliverable_id in (select id from portal.deliverables where tenant_id = any($1::uuid[]))`,
    `delete from portal.pins where version_id in (select v.id from portal.versions v join portal.deliverables d on d.id=v.deliverable_id where d.tenant_id = any($1::uuid[]))`,
    `delete from portal.messages where thread_id in (select id from portal.threads where tenant_id = any($1::uuid[]))`, `delete from portal.threads where tenant_id = any($1::uuid[])`,
    `delete from portal.version_files where version_id in (select v.id from portal.versions v join portal.deliverables d on d.id=v.deliverable_id where d.tenant_id = any($1::uuid[]))`,
    `delete from portal.versions where deliverable_id in (select id from portal.deliverables where tenant_id = any($1::uuid[]))`, `delete from portal.deliverables where tenant_id = any($1::uuid[])`,
    `delete from portal.brief_reviews where brief_id in (select id from portal.briefs where tenant_id = any($1::uuid[]))`,
    `delete from portal.brief_submissions where brief_id in (select id from portal.briefs where tenant_id = any($1::uuid[]))`, `delete from portal.briefs where tenant_id = any($1::uuid[])`,
    `delete from portal.social_reports where tenant_id = any($1::uuid[])`,
    `delete from portal.files where tenant_id = any($1::uuid[])`, `delete from portal.tasks where tenant_id = any($1::uuid[])`, `delete from portal.projects where tenant_id = any($1::uuid[])`,
    `delete from portal.memberships where tenant_id = any($1::uuid[])`, `delete from portal.accounts where tenant_id = any($1::uuid[])`, `delete from portal.users where tenant_id = any($1::uuid[])`, `delete from portal.tenants where id = any($1::uuid[])`,
  ]) await q(s, [t]);
}

export async function closePool() {
  await pool().end();
  globalThis.__portalPool = undefined;
}

/** A tiny valid PNG (w x h, solid colour). */
export function png(w = 4, h = 4, rgb: [number, number, number] = [35, 95, 75]): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())])));
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

export async function uploadClean(ctx: AccessCtx, purpose: "brief" | "version", bytes = png()) {
  const u = await createUpload(ctx, { filename: "slide.png", mime: "image/png", bytes: bytes.byteLength, purpose });
  await putUploadContent(ctx, u.id, bytes);
  await completeUpload(ctx, u.id);
  return u.id;
}
