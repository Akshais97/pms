import "./env";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { sslFor } from "../lib/devdb/migrations";

/**
 * Synthetic pilot fixture (TRD §10): accounts A and B in one tenant, C in a second tenant.
 * Everything is marked synthetic. Dates are TEST INPUTS, not production configuration.
 * `--remove` deletes only these synthetic tenants and their auth users.
 */
const TENANTS = { agency: "Synthetic Agency (portal test)", other: "Other Agency (portal test)" };
const DOMAIN = process.env.PORTAL_TEST_EMAIL_DOMAIN ?? "example.com";
const USERS = [
  { key: "aContributor", email: `portal-test+a-contributor@${DOMAIN}`, name: "Asha (A contributor)", side: "client", tenant: "agency" },
  { key: "aApprover", email: `portal-test+a-approver@${DOMAIN}`, name: "Arjun (A approver)", side: "client", tenant: "agency" },
  { key: "pm", email: `portal-test+pm@${DOMAIN}`, name: "Priya (Agency PM)", side: "agency", tenant: "agency" },
  { key: "staff", email: `portal-test+staff@${DOMAIN}`, name: "Sam (Agency designer)", side: "agency", tenant: "agency" },
  { key: "bClient", email: `portal-test+b-client@${DOMAIN}`, name: "Bela (B approver)", side: "client", tenant: "agency" },
  { key: "cClient", email: `portal-test+c-client@${DOMAIN}`, name: "Chen (C client, other tenant)", side: "client", tenant: "other" },
] as const;

const CAL = { workDays: [1, 2, 3, 4, 5], open: "10:00", close: "18:00", holidays: ["2026-12-25", "2027-01-01"] };
const ist = (s: string) => `${s}+05:30`;

async function main() {
  const remove = process.argv.includes("--remove");
  const sb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL!;
  const db = new Client({ connectionString: url, ssl: sslFor(url), connectionTimeoutMillis: 15000 });
  await db.connect();
  try {
    await wipe(db);
    if (remove) {
      for (const u of USERS) {
        const id = await findAuthUser(sb, u.email);
        if (id) await sb.auth.admin.deleteUser(id);
      }
      console.log("Removed synthetic portal fixture and its auth users.");
      return;
    }
    const envLocal = path.resolve(__dirname, "..", ".env.local");
    const existing = fs.existsSync(envLocal) ? fs.readFileSync(envLocal, "utf8") : "";
    const password = /^PORTAL_TEST_PASSWORD=(.+)$/m.exec(existing)?.[1] ?? `Pt-${randomBytes(12).toString("base64url")}9!`;
    if (!/^PORTAL_TEST_PASSWORD=/m.test(existing)) fs.appendFileSync(envLocal, `${existing && !existing.endsWith("\n") ? "\n" : ""}PORTAL_TEST_PASSWORD=${password}\n`);

    const ids: Record<string, string> = {};
    for (const u of USERS) {
      let id = await findAuthUser(sb, u.email);
      if (id) await sb.auth.admin.updateUserById(id, { password, email_confirm: true });
      else {
        const r = await sb.auth.admin.createUser({ email: u.email, password, email_confirm: true, user_metadata: { synthetic: true, purpose: "client-portal-test" } });
        if (r.error || !r.data.user) throw new Error(`could not create ${u.key}: ${r.error?.message}`);
        id = r.data.user.id;
      }
      ids[u.key] = id;
    }

    await db.query("begin");
    const t1 = (await db.query(`insert into portal.tenants(name) values ($1) returning id`, [TENANTS.agency])).rows[0].id;
    const t2 = (await db.query(`insert into portal.tenants(name) values ($1) returning id`, [TENANTS.other])).rows[0].id;
    const tenantOf = (t: string) => (t === "agency" ? t1 : t2);
    for (const u of USERS) await db.query(`insert into portal.users(id, tenant_id, email, display_name, side, is_synthetic) values ($1,$2,$3,$4,$5,true)`, [ids[u.key], tenantOf(u.tenant), u.email, u.name, u.side]);

    const acct = async (tenant: string, name: string) =>
      (await db.query(`insert into portal.accounts(tenant_id, name, timezone, portal_enabled, settings) values ($1,$2,'Asia/Kolkata',true,$3) returning id`, [tenant, name, JSON.stringify({ calendar: CAL, synthetic: true })])).rows[0].id as string;
    const A = await acct(t1, "Test Client A");
    const B = await acct(t1, "Test Client B");
    const C = await acct(t2, "Test Client C");
    const member = (tenant: string, account: string, user: string, role: string, caps: string[] = []) =>
      db.query(`insert into portal.memberships(tenant_id, account_id, user_id, role, capabilities) values ($1,$2,$3,$4,$5)`, [tenant, account, user, role, caps]);
    await member(t1, A, ids.aContributor, "client_contributor");
    await member(t1, A, ids.aApprover, "client_approver", ["approve_creative", "approve_commercial"]);
    await member(t1, A, ids.pm, "agency_pm");
    await member(t1, A, ids.staff, "agency_member", ["brand_manager"]);
    await member(t1, B, ids.bClient, "client_approver", ["approve_creative"]);
    await member(t1, B, ids.pm, "agency_pm");
    await member(t2, C, ids.cClient, "client_approver", ["approve_creative"]);

    const project = async (tenant: string, account: string, name: string, period: string | null, published: boolean, description = "") =>
      (await db.query(`insert into portal.projects(tenant_id, account_id, name, description, period, series_key, published, pm_user_id) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
        [tenant, account, name, description, period, period ? "monthly-campaign" : null, published, tenant === t1 ? ids.pm : null])).rows[0].id as string;
    const feb = await project(t1, A, "February 2027 campaign", "2027-02", true, "Monthly social, paid and SEO campaign.");
    const web = await project(t1, A, "Website care", null, true, "Ongoing website fixes and banners.");
    await project(t1, A, "Pitch preparation (internal)", null, false);
    const bProj = await project(t1, B, "B spring launch", "2027-03", true);
    await project(t2, C, "C retainer", "2027-02", true);

    const task = async (o: Record<string, unknown>) =>
      (await db.query(
        `insert into portal.tasks(tenant_id, account_id, project_id, title, body, workstream, side, shared, owner_user_id, owner_label, depends_on, duration_minutes, planned_start, original_due, internal_due, internal_notes, required)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) returning id`,
        [o.tenant, o.account, o.project, o.title, o.body ?? "", o.workstream ?? "general", o.side, o.shared ?? true, o.owner ?? null, o.ownerLabel ?? null, o.dependsOn ?? [], o.minutes ?? null, o.plannedStart ?? null, o.due ?? null, o.internalDue ?? null, o.internalNotes ?? null, o.required ?? true],
      )).rows[0].id as string;
    const base = { tenant: t1, account: A, project: feb };
    const briefTask = await task({ ...base, title: "Client brief: February inputs", side: "client", owner: ids.aContributor, ownerLabel: "Test Client A", workstream: "brief", due: ist("2026-12-30T18:00:00") });
    await task({ ...base, title: "Strategy and media plan", side: "agency", ownerLabel: "Agency", workstream: "strategy", dependsOn: [briefTask], minutes: 3 * 480, due: ist("2027-01-05T18:00:00") });
    await task({ ...base, title: "Paid media plan", side: "agency", ownerLabel: "Agency", workstream: "performance", dependsOn: [briefTask], minutes: 3 * 480, due: ist("2027-01-05T18:00:00") });
    await task({ ...base, title: "Organic posts production", side: "agency", ownerLabel: "Agency", workstream: "social", minutes: 10 * 480, plannedStart: ist("2027-01-06T10:00:00"), due: ist("2027-01-19T18:00:00") });
    await task({ ...base, title: "SEO blog topics", side: "agency", ownerLabel: "Agency", workstream: "seo", minutes: 5 * 480, plannedStart: ist("2026-12-21T10:00:00"), due: ist("2026-12-28T18:00:00") });
    await task({ ...base, title: "Internal QA checklist (private)", side: "agency", shared: false, ownerLabel: "Agency", workstream: "qa", minutes: 480, internalDue: ist("2027-01-08T18:00:00"), internalNotes: "PRIVATE: staff utilisation and cost-rate notes", required: false });
    await task({ tenant: t1, account: A, project: web, title: "Homepage banner refresh", side: "agency", ownerLabel: "Agency", workstream: "website", minutes: 2 * 480, plannedStart: ist("2027-01-04T10:00:00"), due: ist("2027-01-06T18:00:00") });
    await task({ tenant: t1, account: B, project: bProj, title: "B launch creative (CONFIDENTIAL to B)", side: "agency", ownerLabel: "Agency", minutes: 480, due: ist("2027-01-10T18:00:00") });

    await db.query(`insert into portal.briefs(tenant_id, account_id, project_id, kind, title, due_at, owner_user_id, created_by) values ($1,$2,$3,'monthly','February 2027 monthly brief',$4,$5,$6)`, [t1, A, feb, ist("2026-12-30T18:00:00"), ids.aContributor, ids.pm]);
    for (const p of [feb, web]) await db.query(`insert into portal.threads(tenant_id, account_id, project_id, anchor_kind, anchor_id, title) values ($1,$2,$3,'project',$3,'Overall')`, [t1, A, p]);
    await db.query(`insert into portal.threads(tenant_id, account_id, project_id, anchor_kind, anchor_id, title) values ($1,$2,$3,'project',$3,'Overall')`, [t1, B, bProj]);
    for (const [cat, n] of [["web_banners", 4], ["posts", 12], ["reels", 4], ["stories", 8]] as const) {
      await db.query(`insert into portal.scope_lines(tenant_id, account_id, period, category, original_units) values ($1,$2,'2027-02',$3,$4)`, [t1, A, cat, n]);
    }
    await db.query("commit");
    console.log("Seeded synthetic fixture.");
    console.log(`Accounts: A=${A} B=${B} C=${C}`);
    console.log("Sign-in emails:", USERS.map((u) => u.email).join(", "));
    console.log("Password: PORTAL_TEST_PASSWORD in portal/.env.local");
  } catch (e) {
    await db.query("rollback").catch(() => {});
    throw e;
  } finally {
    await db.end();
  }
}

async function findAuthUser(sb: SupabaseClient, email: string) {
  for (let page = 1; page < 50; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error("could not list auth users");
    const hit = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (hit) return hit.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

/** Delete only data belonging to the synthetic tenants (portal schema). */
async function wipe(db: Client) {
  const t = (await db.query(`select id from portal.tenants where name = any($1)`, [Object.values(TENANTS)])).rows.map((r) => r.id);
  if (!t.length) return;
  await db.query("begin");
  const accts = `(select id from portal.accounts where tenant_id = any($1::uuid[]))`;
  const stmts = [
    // Break references added by 0006 before deleting rows in dependency order.
    `update portal.projects set source_brief_id = null where tenant_id = any($1::uuid[])`,
    `update portal.deliverables set schedule_version_id = null where tenant_id = any($1::uuid[])`,
    `update portal.meeting_items set task_id = null where account_id in ${accts}`,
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
    `delete from portal.outbox where tenant_id = any($1::uuid[])`,
    `delete from portal.notifications where tenant_id = any($1::uuid[])`,
    `delete from portal.activity where tenant_id = any($1::uuid[])`,
    `delete from portal.read_cursors where thread_id in (select id from portal.threads where tenant_id = any($1::uuid[]))`,
    `delete from portal.deliveries where scope_line_id in (select id from portal.scope_lines where tenant_id = any($1::uuid[]))`,
    `delete from portal.change_requests where scope_line_id in (select id from portal.scope_lines where tenant_id = any($1::uuid[]))`,
    `delete from portal.scope_lines where tenant_id = any($1::uuid[])`,
    `delete from portal.blockers where tenant_id = any($1::uuid[])`,
    `delete from portal.user_prefs where account_id in (select id from portal.accounts where tenant_id = any($1::uuid[]))`, `delete from portal.reminders where tenant_id = any($1::uuid[])`,
    `delete from portal.meeting_items where meeting_id in (select id from portal.meetings where tenant_id = any($1::uuid[]))`, `delete from portal.meetings where tenant_id = any($1::uuid[])`,
    `delete from portal.date_proposals where tenant_id = any($1::uuid[])`, `delete from portal.published_reports where tenant_id = any($1::uuid[])`,
    `delete from portal.decisions where deliverable_id in (select id from portal.deliverables where tenant_id = any($1::uuid[]))`,
    `delete from portal.pins where version_id in (select v.id from portal.versions v join portal.deliverables d on d.id=v.deliverable_id where d.tenant_id = any($1::uuid[]))`,
    `delete from portal.messages where thread_id in (select id from portal.threads where tenant_id = any($1::uuid[]))`,
    `delete from portal.threads where tenant_id = any($1::uuid[])`,
    `delete from portal.version_files where version_id in (select v.id from portal.versions v join portal.deliverables d on d.id=v.deliverable_id where d.tenant_id = any($1::uuid[]))`,
    `delete from portal.versions where deliverable_id in (select id from portal.deliverables where tenant_id = any($1::uuid[]))`,
    `delete from portal.deliverables where tenant_id = any($1::uuid[])`,
    `delete from portal.brief_reviews where brief_id in (select id from portal.briefs where tenant_id = any($1::uuid[]))`,
    `delete from portal.brief_submissions where brief_id in (select id from portal.briefs where tenant_id = any($1::uuid[]))`,
    `delete from portal.briefs where tenant_id = any($1::uuid[])`,
    `delete from portal.social_reports where tenant_id = any($1::uuid[])`,
    `delete from portal.files where tenant_id = any($1::uuid[])`,
    `delete from portal.tasks where tenant_id = any($1::uuid[])`,
    `delete from portal.projects where tenant_id = any($1::uuid[])`,
    `delete from portal.memberships where tenant_id = any($1::uuid[])`,
    `delete from portal.accounts where tenant_id = any($1::uuid[])`,
    `delete from portal.users where tenant_id = any($1::uuid[]) and is_synthetic`,
    `delete from portal.tenants where id = any($1::uuid[])`,
  ];
  for (const s of stmts) await db.query(s, [t]);
  await db.query("commit");
}

main().catch((e) => {
  console.error("seed failed:", e.message);
  process.exit(1);
});
