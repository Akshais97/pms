import "server-only";
import type { PoolClient } from "pg";
import { one, q } from "../db";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { isUuid, type AccessCtx } from "../access";
import { runCommand } from "../commands";
import { accountPMs, queueNotice } from "../notify";
import { plainText } from "@/lib/shared/rich-text";
import { addTask, parseInstant } from "./planning";
import { clientCanSee, pinState, postMessageTx, threadLink, visibleThread } from "./threads";

type Source = { id: string; thread_id: string; body: string; attachments: string[]; author: string };

/** A message in a conversation this person can open. */
async function messageFor(ctx: AccessCtx, id: string, c?: PoolClient) {
  if (!isUuid(id)) throw notFound();
  const m = await one<Source>(`select m.id, m.thread_id, m.body, m.attachments, u.display_name author from portal.messages m join portal.users u on u.id=m.author_id where m.id=$1 and m.removed_at is null`, [id], c);
  if (!m) throw notFound();
  const thread = await visibleThread(ctx, m.thread_id, c);
  return { ...m, thread };
}

export type AssignInput = { requestId: string; title: string; note?: string; side: "client" | "agency"; ownerUserId?: string | null; due?: string | null; shared?: boolean };

/**
 * Turns a message into a task in the same project.
 * - A project manager gives it to anyone on the account.
 * - Other agency staff give it to a colleague. It stays private to the agency.
 * - A client gives it to someone on their own side, or sends it to the agency, whose project manager picks the owner and
 *   the date. The date the client asked for is written into the request; it isn't a commitment.
 */
export async function assignFromMessage(ctx: AccessCtx, messageId: string, input: AssignInput) {
  const m = await messageFor(ctx, messageId);
  const title = input.title.trim();
  if (!title) throw invalid({ title: "Name the task." });
  if (title.length > 200) throw invalid({ title: "Keep the name under 200 characters." });
  const due = parseInstant(input.due, "due");
  const open = await clientCanSee(ctx, m.thread_id);
  const request = !ctx.isAgency && input.side === "agency";
  if (request && input.ownerUserId) throw invalid({ ownerUserId: "Your agency chooses who does it." });
  if (!request && !input.ownerUserId) throw invalid({ ownerUserId: "Choose who does it." });
  if (ctx.isAgency && !ctx.isPM && input.side !== "agency") throw forbidden("Only a project manager can give a client a task.");
  // A client task they can't see would never be done, so it is always shared. A note the client can't read never is.
  const shared = !ctx.isAgency || input.side === "client" ? true : ctx.isPM ? !!input.shared : false;
  if (shared && !open) throw invalid({ side: "Only the agency can see this comment, so the task has to stay with the agency." });
  return runCommand(ctx, "message.assign", input.requestId, { messageId, ...input }, async (c) => {
    const quote = `${m.author} wrote: ${plainText(m.body)}`;
    const wanted = request && due ? `Asked for by ${new Intl.DateTimeFormat("en-GB", { timeZone: ctx.timezone, weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(due)}.` : "";
    const body = [input.note?.trim(), wanted, quote].filter(Boolean).join("\n\n").slice(0, 5000);
    const t = await addTask(c, ctx, m.thread.project_id, { title, body, side: input.side, shared, ownerUserId: input.ownerUserId ?? null, workstream: "general", required: false }, { start: null, due: request || !shared ? null : due, internal: !shared ? due : null }, m.id);
    if (request) await queueNotice(c, {
      tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: await accountPMs(c, ctx.accountId, ctx.tenantId), excludeUserId: ctx.user.id, kind: "work.requested",
      title: `${ctx.user.displayName} asked for: ${title}`, body: `From a comment in ${m.thread.title}. Choose who does it and when.`, link: `/agency/today?item=task:${t.id}`, eventKey: `task:${t.id}:requested`,
    });
    return { ...t, title, shared };
  });
}

/** Passes a message on: a notice to people on the account, or a copy in another conversation there. */
export async function forwardMessage(ctx: AccessCtx, messageId: string, input: { requestId: string; userIds: string[]; threadId?: string | null; note?: string }) {
  const m = await messageFor(ctx, messageId);
  const people = [...new Set(input.userIds)].filter((id) => id !== ctx.user.id), note = input.note?.trim() ?? "";
  if (!people.length && !input.threadId) throw invalid({ to: "Choose who to send it to." });
  if (!people.every(isUuid)) throw invalid({ to: "Choose people on this account." });
  if (note.length > 1000) throw invalid({ note: "Keep the note under 1,000 characters." });
  const open = await clientCanSee(ctx, m.thread_id);
  if (people.length) {
    const found = await q<{ role: string }>(`select role from portal.memberships where tenant_id=$1 and account_id=$2 and user_id = any($3::uuid[]) and active and revoked_at is null`, [ctx.tenantId, ctx.accountId, people]);
    if (found.length !== people.length) throw invalid({ to: "Choose people on this account." });
    if (!open && found.some((r) => r.role.startsWith("client_"))) throw invalid({ to: "Only the agency can see this comment. Send it to agency colleagues." });
  }
  const target = input.threadId ? await visibleThread(ctx, input.threadId) : null;
  if (target?.id === m.thread_id) throw invalid({ to: "It's already in this conversation. Choose another one." });
  if (target && !open && (await clientCanSee(ctx, target.id))) throw invalid({ to: "The client can read that conversation, and this comment is only for the agency." });
  return runCommand(ctx, "message.forward", input.requestId, { messageId, ...input }, async (c) => {
    let copy: string | null = null;
    if (target) {
      const pin = await pinState(ctx, target.id, c);
      if (pin?.resolved) throw conflict("That comment is resolved. Reopen it in Approval Studio first.");
      const text = note ? `${note}\n\n${m.body}` : m.body;
      if (text.length > 5000) throw invalid({ note: "The note and the message together are too long. Shorten the note." });
      copy = (await postMessageTx(c, ctx, target.id, { body: text, mentions: [], parentId: null, attachments: m.attachments, forwardedFrom: m.id }, threadLink(ctx, target.id, pin))).id;
    }
    const words = plainText(m.body), quote = `${m.author}: “${words.length > 280 ? words.slice(0, 279) + "…" : words}”`;
    await queueNotice(c, {
      tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: people, kind: "forward", title: `${ctx.user.displayName} sent you a message`,
      body: note ? `${note}\n\n${quote}` : quote, link: `${threadLink(ctx, m.thread_id, await pinState(ctx, m.thread_id, c))}&m=${m.id}`, eventKey: `message:${m.id}:forward:${input.requestId}`,
    });
    return { people: people.length, messageId: copy };
  });
}
