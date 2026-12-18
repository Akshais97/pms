import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import fs from "node:fs/promises";
import path from "node:path";
import { pool, q, tx } from "../db";
import { now } from "../clock";
import { FIELD_LABELS } from "@/lib/shared/brief";

/* ------------------------------------------------------------------ leases */

/** Run one logical instance of a job across processes using a DB lease. */
export async function withLease<T>(job: string, ttlMs: number, fn: () => Promise<T>): Promise<T | null> {
  const t = now();
  const r = await pool().query(
    `insert into portal.job_runs(job, lease_until, last_started_at) values ($1, $2, $3)
     on conflict (job) do update set lease_until = excluded.lease_until, last_started_at = excluded.last_started_at
       where portal.job_runs.lease_until is null or portal.job_runs.lease_until < $3 returning job`,
    [job, new Date(t.getTime() + ttlMs), t],
  );
  if (!r.rowCount) return null;
  try {
    return await fn();
  } finally {
    await pool().query(`update portal.job_runs set lease_until = null, last_finished_at = $2 where job = $1`, [job, now()]);
  }
}

/* ------------------------------------------------------------------ sweep */

/**
 * Overdue-input detection (TRD §5). At the first run after an unmet due instant, open one blocker per episode
 * (brief + due revision) and queue notices to the client owner and PMs. Replays are no-ops via the unique episode key.
 */
export async function sweepOverdue(opts: { accountIds?: string[] } = {}) {
  const t = now();
  const opened: string[] = [];
  const briefs = await q<{ id: string; tenant_id: string; account_id: string; project_id: string; title: string; due_at: Date; owner_user_id: string | null; status: string; missing: string[] | null }>(
    `select b.id, b.tenant_id, b.account_id, b.project_id, b.title, b.due_at, b.owner_user_id, b.status,
            (select s.missing from portal.brief_submissions s where s.brief_id = b.id order by seq desc limit 1) missing
       from portal.briefs b join portal.accounts a on a.id = b.account_id
      where b.due_at <= $1 and b.status in ('draft','shared_partial','clarification_requested') and ($2::uuid[] is null or b.account_id = any($2::uuid[]))`,
    [t, opts.accountIds ?? null],
  );
  for (const b of briefs) {
    const key = `brief:${b.id}:due:${b.due_at.toISOString()}`;
    await tx(async (c) => {
      const missing = b.missing?.length ? b.missing.map((m) => FIELD_LABELS[m] ?? m).join(", ") : "all inputs";
      const ins = await c.query<{ id: string }>(
        `insert into portal.blockers(tenant_id, account_id, project_id, brief_id, episode_key, side, cause, next_action, due_at, opened_at)
         values ($1,$2,$3,$4,$5,'client',$6,$7,$8,$9) on conflict (episode_key) do nothing returning id`,
        [b.tenant_id, b.account_id, b.project_id, b.id, key, `Brief inputs overdue: ${missing}`, "Submit the missing inputs", b.due_at, t],
      );
      if (!ins.rowCount) return;
      opened.push(ins.rows[0].id);
      const recipients = (await c.query<{ user_id: string }>(
        `select user_id from portal.memberships where account_id=$1 and tenant_id=$2 and active and revoked_at is null and (role='agency_pm' or user_id = $3 or ($3::uuid is null and role like 'client_%'))`,
        [b.account_id, b.tenant_id, b.owner_user_id],
      )).rows.map((r) => r.user_id);
      const { queueNotice, logActivity } = await import("../notify");
      await logActivity(c, { tenantId: b.tenant_id, accountId: b.account_id, projectId: b.project_id, actorId: null, kind: "blocker.opened", subjectKind: "blocker", subjectId: ins.rows[0].id, summary: `Waiting on brief inputs: ${b.title}` });
      await queueNotice(c, {
        tenantId: b.tenant_id, accountId: b.account_id, userIds: recipients, kind: "blocker.opened",
        title: `Overdue: ${b.title}`,
        body: `The brief was due ${b.due_at.toUTCString()}. Missing: ${missing}. Dependent work waits until it arrives. The original deadline stays on record.`,
        link: `/w/${b.account_id}/briefs/${b.id}`, eventKey: `blocker:${ins.rows[0].id}:opened`,
      });
    });
  }
  // Overdue client reviews.
  const reviews = await q<{ id: string; tenant_id: string; account_id: string; project_id: string; deliverable_id: string; title: string; seq: number; review_due_at: Date; reviewer_user_id: string }>(
    `select v.id, d.tenant_id, d.account_id, d.project_id, d.id deliverable_id, d.title, v.seq, v.review_due_at, v.reviewer_user_id
       from portal.versions v join portal.deliverables d on d.id = v.deliverable_id
      where v.status='in_review' and v.review_due_at <= $1 and ($2::uuid[] is null or d.account_id = any($2::uuid[]))`,
    [t, opts.accountIds ?? null],
  );
  for (const v of reviews) {
    await tx(async (c) => {
      const ins = await c.query<{ id: string }>(
        `insert into portal.blockers(tenant_id, account_id, project_id, episode_key, side, cause, next_action, due_at, opened_at)
         values ($1,$2,$3,$4,'client',$5,'Approve or request changes',$6,$7) on conflict (episode_key) do nothing returning id`,
        [v.tenant_id, v.account_id, v.project_id, `review:${v.id}:due:${v.review_due_at.toISOString()}`, `Review of V${v.seq} is overdue: ${v.title}`, v.review_due_at, t],
      );
      if (!ins.rowCount) return;
      opened.push(ins.rows[0].id);
      const { queueNotice, accountPMs } = await import("../notify");
      await queueNotice(c, {
        tenantId: v.tenant_id, accountId: v.account_id, userIds: [v.reviewer_user_id, ...(await accountPMs(c, v.account_id, v.tenant_id))], kind: "blocker.opened",
        title: `Review overdue: ${v.title} V${v.seq}`, body: `The review was due ${v.review_due_at.toUTCString()}. The next production step is waiting.`,
        link: `/w/${v.account_id}/approvals/${v.deliverable_id}?version=${v.id}`, eventKey: `review:${v.id}:blocker:${ins.rows[0].id}`,
      });
    });
  }
  return { opened: opened.length };
}

/* ------------------------------------------------------------------ mail */

export class TransientMailError extends Error {}
export class UnknownOutcomeError extends Error {}
export type MailTransport = { name: string; send(m: { to: string; subject: string; text: string; idempotencyKey: string }): Promise<{ ref: string }> };

/** Default transport: a local mail sink (JSONL under .data). Live providers are opt-in only. */
export const sinkTransport: MailTransport = {
  name: "sink",
  async send(m) {
    const dir = path.resolve(/*turbopackIgnore: true*/ process.env.PORTAL_MAIL_SINK_DIR ?? path.join(process.cwd(), ".data"));
    await fs.mkdir(dir, { recursive: true });
    await fs.appendFile(path.join(dir, "mail-sink.jsonl"), JSON.stringify({ at: now().toISOString(), to: m.to, subject: m.subject, text: m.text, key: m.idempotencyKey }) + "\n");
    return { ref: `sink:${m.idempotencyKey}` };
  },
};

/**
 * SMTP (Gmail by default). Configure SMTP_USER (the Gmail address) and SMTP_PASS (a Google App Password,
 * which needs 2-Step Verification on that account). Host/port default to smtp.gmail.com:465 over TLS.
 */
let smtp: Transporter | null = null;
function smtpClient(): Transporter {
  smtp ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port: Number(process.env.SMTP_PORT || 465),
    secure: (process.env.SMTP_SECURE ?? (Number(process.env.SMTP_PORT || 465) === 465 ? "true" : "false")) === "true",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    pool: true,
    maxConnections: 2,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return smtp;
}

export const smtpTransport: MailTransport = {
  name: "smtp",
  async send(m) {
    const product = process.env.PORTAL_PRODUCT_NAME ?? "Client portal";
    const from = process.env.SMTP_FROM || `${product} <${process.env.SMTP_USER}>`;
    try {
      const info = await smtpClient().sendMail({ from, to: m.to, subject: m.subject, text: m.text, messageId: `<${m.idempotencyKey.replace(/[^A-Za-z0-9.:_-]/g, "-")}@portal>` });
      if (info.rejected?.length) throw new Error("rejected");
      return { ref: info.messageId ?? "smtp" };
    } catch (e) {
      const err = e as { code?: string; responseCode?: number; message?: string };
      // Connection problems never reached the server: safe to retry.
      if (["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ECONNRESET"].includes(err.code ?? "")) throw new TransientMailError(err.code ?? "network");
      // 4xx SMTP replies are temporary by definition.
      if (err.responseCode && err.responseCode >= 400 && err.responseCode < 500) throw new TransientMailError(`smtp_${err.responseCode}`);
      // Lost the connection after DATA: the message may have gone out. Reconcile instead of resending.
      if (err.code === "EMESSAGE" || err.code === "EENVELOPE") throw new Error(err.code);
      if (err.message === "rejected" || err.responseCode) throw new Error(`smtp_${err.responseCode ?? "rejected"}`);
      throw new UnknownOutcomeError("smtp_unknown");
    }
  },
};

export function smtpConfigured() {
  return !!(process.env.SMTP_USER && process.env.SMTP_PASS);
}

/** SMTP when configured (PORTAL_MAIL_TRANSPORT=smtp or simply SMTP_USER + SMTP_PASS set); otherwise the local sink. */
export function activeTransport(): MailTransport {
  const wanted = process.env.PORTAL_MAIL_TRANSPORT ?? (smtpConfigured() ? "smtp" : "sink");
  return wanted === "smtp" && smtpConfigured() && process.env.NODE_ENV !== "test" ? smtpTransport : sinkTransport;
}

const MAX_ATTEMPTS = 5;

/** Lease, recheck, send, record. Retries transient failures with backoff. Never resends an unknown outcome blindly. */
export async function dispatchOutbox(transport: MailTransport = activeTransport(), limit = 25, accountId?: string) {
  const t = now();
  const claimed = await q<{ id: string; account_id: string; tenant_id: string; user_id: string; to_email: string; subject: string; body: string; dedupe_key: string; attempts: number }>(
    `update portal.outbox o set status='sending', lease_until = $2, attempts = o.attempts + 1
      where o.id in (select id from portal.outbox where status='pending' and next_attempt_at <= $1 and (lease_until is null or lease_until < $1)
                      and ($4::uuid is null or account_id=$4)
                      order by next_attempt_at limit $3 for update skip locked)
      returning o.id, o.account_id, o.tenant_id, o.user_id, o.to_email, o.subject, o.body, o.dedupe_key, o.attempts`,
    [t, new Date(t.getTime() + 60_000), limit, accountId ?? null],
  );
  const result = { sent: 0, retried: 0, failed: 0, cancelled: 0, unknown: 0 };
  for (const m of claimed) {
    // Recheck membership and that the event is still current (no stale "still missing" mail).
    const still = await q(
      `select 1 from portal.memberships where account_id=$1 and user_id=$2 and active and revoked_at is null`, [m.account_id, m.user_id]);
    let stale = !still.length;
    const blockerId = /^blocker:([0-9a-f-]{36}):/.exec(m.dedupe_key)?.[1];
    if (!stale && blockerId) stale = !(await q(`select 1 from portal.blockers where id=$1 and resolved_at is null`, [blockerId])).length;
    if (stale) {
      await q(`update portal.outbox set status='cancelled', lease_until=null where id=$1`, [m.id]);
      result.cancelled++;
      continue;
    }
    try {
      const r = await transport.send({ to: m.to_email, subject: m.subject, text: m.body, idempotencyKey: m.id });
      await q(`update portal.outbox set status='sent', sent_at=$2, provider_ref=$3, lease_until=null, last_error_category=null where id=$1`, [m.id, now(), r.ref]);
      result.sent++;
    } catch (e) {
      if (e instanceof UnknownOutcomeError) {
        await q(`update portal.outbox set status='unknown', lease_until=null, last_error_category='unknown_outcome' where id=$1`, [m.id]);
        result.unknown++;
      } else if (e instanceof TransientMailError && m.attempts < MAX_ATTEMPTS) {
        const backoff = Math.min(60, 2 ** m.attempts) * 60_000;
        await q(`update portal.outbox set status='pending', lease_until=null, next_attempt_at=$2, last_error_category='transient' where id=$1`, [m.id, new Date(now().getTime() + backoff)]);
        result.retried++;
      } else {
        await q(`update portal.outbox set status='failed', lease_until=null, last_error_category=$2 where id=$1`, [m.id, e instanceof TransientMailError ? "retries_exhausted" : "rejected"]);
        result.failed++;
        // Alert PMs in-app about a failed dispatch (in-app only, so no mail loop).
        await tx(async (c) => {
          const { queueNotice, accountPMs } = await import("../notify");
          await queueNotice(c, { tenantId: m.tenant_id, accountId: m.account_id, userIds: await accountPMs(c, m.account_id, m.tenant_id), kind: "notice.failed", title: `Email not delivered: ${m.subject}`, body: `To ${m.to_email}. Contact them directly.`, link: `/w/${m.account_id}/agency?notice=${m.id}`, eventKey: `outbox:${m.id}:failed`, email: false });
        });
      }
    }
  }
  // Release stale 'sending' leases from crashed workers as unknown, never as resend.
  await q(`update portal.outbox set status='unknown', last_error_category='lease_expired'
    where status='sending' and lease_until < $1 and ($2::uuid is null or account_id=$2)`, [t,accountId??null]);
  return result;
}

/**
 * Hosted deployments have no local disk for the mail sink. Without SMTP settings there, emails stay queued
 * (status 'pending') and go out once SMTP_USER and SMTP_PASS are added: nothing is lost or written to a sink.
 */
export const mailOnHold = () => !!process.env.VERCEL && !smtpConfigured();

export async function runAllJobs() {
  const sweep = await withLease("sweep", 5 * 60_000, () => sweepOverdue());
  const { fireReminders } = await import("./collab");
  const reminders = await withLease("reminders", 5 * 60_000, () => fireReminders());
  const mail = mailOnHold() ? { held: true } : await withLease("mail", 5 * 60_000, () => dispatchOutbox());
  return { sweep, reminders, mail };
}

let lastKick = 0;
/** On serverless hosts there is no long-running timer: run due jobs after requests, at most once a minute per instance. */
export function kickJobs() {
  if (!process.env.VERCEL || process.env.PORTAL_JOBS_ON_REQUEST === "0") return null;
  if (Date.now() - lastKick < 60_000) return null;
  lastKick = Date.now();
  return () => runAllJobs().then(() => undefined, () => undefined);
}
