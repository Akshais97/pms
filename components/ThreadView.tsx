"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, Ellipsis, ListPlus, Reply } from "lucide-react";
import { api, errMsg, newRequestId } from "@/lib/client/api";
import { attachedText } from "@/lib/shared/attachments";
import { useAccount } from "./Shell";
import { STAGE_LABEL, When } from "./ui";
import { CommentField, linkText, MessageBody } from "./CommentField";
import { ComposerTools, dropFiles } from "./comments/Composer";
import { SentFiles, useAttachments, type Attachment } from "./comments/files";
import { copyText, MessageMenu, messageText, type MenuAt } from "./comments/MessageMenu";
import { AssignSheet, ForwardSheet, type Member } from "./comments/MessageSheet";

type Msg = { id: string; seq: number; body: string; parent_id: string | null; created_at: string; author: string; author_side: string; author_id: string; forwarded_author: string | null; attachments: Attachment[] };
type Made = { message_id: string; id: string; title: string; stage: string; owner: string | null };
type Thread = { items: Msg[]; resolved: boolean; tasks: Made[]; link: string; internal: boolean; projectId: string };

// Unsent drafts survive switching threads, a reload and signing in again. They stay in this tab and are kept per person.
const drafts = new Map<string, string>();
const keep = (key: string, text: string | null) => { try { if (text) sessionStorage.setItem(key, text); else sessionStorage.removeItem(key); } catch { /* storage blocked */ } };

/** A conversation: 5 s cursor polling while visible, monotonic read cursor, replies, mentions, files and message actions. */
export function ThreadView({ threadId, compact }: { threadId: string; compact?: boolean }) {
  const acct = useAccount();
  const qc = useQueryClient();
  const target = useSearchParams().get("m");
  const [body, setBody] = useState(() => drafts.get(threadId) ?? ""), draftKey = `pp_draft:${acct.user.id}:${threadId}`, restored = useRef(false);
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [mentions, setMentions] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null), [sheet, setSheet] = useState<{ kind: "assign" | "forward"; m: Msg } | null>(null);
  const [said, setSaid] = useState<{ id: string; text: string; bad?: boolean } | null>(null), [over, setOver] = useState(false);
  /** The newest message when the conversation opened. Later ones slide in. */
  const [opened, setOpened] = useState<number | null>(null);
  const files = useAttachments(acct.accountId);
  const rid = useRef(newRequestId());
  const root = useRef<HTMLDivElement>(null), listRef = useRef<HTMLOListElement>(null), shown = useRef<string | null>(null), press = useRef<number | undefined>(undefined);
  const key = ["thread", acct.accountId, threadId];
  const q = useQuery({ queryKey: key, queryFn: async (): Promise<Thread> => {
    const endpoint = `/api/portal/clients/${acct.accountId}/threads/${threadId}/messages`;
    const previous = qc.getQueryData<Thread>(key);
    const items = [...(previous?.items ?? [])];
    for (;;) {
      const batch = await api<{ items: Msg[]; resolved: boolean; tasks: Made[]; removed: string[]; link: string; internal: boolean; thread: { project_id: string } }>(endpoint+"?after="+(items.at(-1)?.seq ?? 0));
      items.push(...batch.items);
      if (batch.items.length<200) return { items: batch.removed.length ? items.filter((m) => !batch.removed.includes(m.id)) : items, resolved: batch.resolved, tasks: batch.tasks, link: batch.link, internal: batch.internal, projectId: batch.thread.project_id };
    }
  }, refetchInterval: 5_000 });
  const members = useQuery({ queryKey: ["members", acct.accountId], queryFn: () => api<{ items: Member[] }>(`/api/portal/clients/${acct.accountId}/members`) });
  const last = q.data?.items.at(-1)?.seq ?? 0;
  if (opened === null && q.data) setOpened(last);

  useEffect(() => {
    drafts.set(threadId, body);
    if (restored.current) keep(draftKey, body);
  }, [threadId, body, draftKey]);
  useEffect(() => {
    restored.current = true;
    let saved: string | null = null;
    try { saved = sessionStorage.getItem(draftKey); } catch { /* storage blocked */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is read after the first paint so the server's page matches
    if (saved) setBody((b) => b || saved);
  }, [draftKey]);

  useEffect(() => {
    if (!last || document.visibilityState !== "visible") return;
    api(`/api/portal/clients/${acct.accountId}/threads/${threadId}/read`, { method: "PATCH", json: { lastSeq: last } })
      .then(() => qc.invalidateQueries({ queryKey: ["inbox", acct.accountId] }))
      .catch(() => {});
    const list = listRef.current, row = target && shown.current !== target ? document.getElementById(`m-${target}`) : null;
    // A link to one message opens on it. Otherwise, and from then on, the newest is in view.
    if (row && list?.contains(row)) { shown.current = target; list.scrollTo({ top: row.offsetTop - list.offsetTop - 24 }); }
    else list?.scrollTo({ top: list.scrollHeight });
  }, [last, threadId, acct.accountId, qc, target]);

  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), said.bad ? 6000 : 3200);
    return () => clearTimeout(t);
  }, [said]);

  const send = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/threads/${threadId}/messages`, { method: "POST", json: { requestId: rid.current, body, mentions, parentId: replyTo?.id ?? null, ...(files.ids.length ? { attachments: files.ids } : {}) } }),
    onSuccess: () => {
      rid.current = newRequestId();
      setBody("");
      drafts.delete(threadId); keep(draftKey, null);
      setReplyTo(null);
      setMentions([]);
      setError(null);
      if (files.ids.length) void qc.invalidateQueries({ queryKey: ["files", acct.accountId] });
      files.clear();
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ["deliverable",acct.accountId] });
    },
    onError: (e) => setError(errMsg(e)),
  });

  const people = members.data?.items ?? [], resolved = !!q.data?.resolved, ready = (!!body.trim() || files.ids.length > 0) && !files.blocked;
  const byId = new Map((q.data?.items ?? []).map((m) => [m.id, m]));
  const names = (m: Msg) => attachedText(m.attachments.map((f) => f.name));
  const reply = (m: Msg) => { setReplyTo(m); root.current?.querySelector("textarea")?.focus(); };
  const copy = async (m: Msg, what: "text" | "link") => {
    const ok = await copyText(what === "text" ? messageText(m.body) : `${window.location.origin}${q.data!.link}&m=${m.id}`);
    setSaid({ id: m.id, text: ok ? (what === "text" ? "Text copied" : "Link copied") : "Your browser blocked copying. Select the text instead.", bad: !ok });
  };
  const chosen = menu ? byId.get(menu.id) : null;
  const done = (text: string) => { const id = sheet!.m.id; setSheet(null); setSaid({ id, text }); void qc.invalidateQueries({ queryKey: key }); };
  return (
    <div ref={root} className="stack cm" style={{ marginTop: compact ? 8 : 0 }}>
      {q.isError && <div className="alert warn small" role="status">Messages may be out of date. We&apos;ll keep trying.</div>}
      <ol ref={listRef} className="list cm-list" style={{ maxHeight: compact ? 260 : 480, overflow: "auto" }} aria-live="polite" aria-relevant="additions">
        {q.data?.items.length === 0 && <li className="small muted">No messages yet.</li>}
        {q.data?.items.map((m) => (
          <li key={m.id} id={`m-${m.id}`} data-new={opened !== null && m.seq > opened ? "" : undefined} data-marked={target === m.id ? "" : undefined} data-open={menu?.id === m.id ? "" : undefined}
            onContextMenu={(e) => { if ((e.target as HTMLElement).closest("a, audio, video, button") || window.getSelection()?.toString()) return; e.preventDefault(); setMenu({ id: m.id, x: e.clientX, y: e.clientY, from: e.currentTarget.querySelector(".cm-more") }); }}
            onTouchStart={(e) => { if ((e.target as HTMLElement).closest("a, audio, video, button")) return; const t = e.touches[0], from = e.currentTarget.querySelector<HTMLElement>(".cm-more"), x = t.clientX, y = t.clientY; press.current = window.setTimeout(() => setMenu({ id: m.id, x, y, from }), 480); }}
            onTouchMove={() => window.clearTimeout(press.current)} onTouchEnd={() => window.clearTimeout(press.current)} onTouchCancel={() => window.clearTimeout(press.current)}>
            <div className="spread small">
              <span><strong>{m.author}</strong> <span className={`badge ${m.author_side === "client" ? "client" : "agency"}`}>{m.author_side}</span></span>
              <span className="muted"><When at={m.created_at} tz={acct.timezone} /></span>
            </div>
            {m.forwarded_author && <div className="small muted">Forwarded from {m.forwarded_author}</div>}
            {m.parent_id && byId.get(m.parent_id) && <div className="small muted" style={{ borderLeft: "2px solid var(--line)", paddingLeft: 8, margin: "4px 0" }}>Replying to {byId.get(m.parent_id)!.author}: {messageText(byId.get(m.parent_id)!.body).slice(0, 80)}</div>}
            {!(m.attachments.length > 0 && m.body === names(m)) && <div><MessageBody text={m.body} people={people}/></div>}
            <SentFiles accountId={acct.accountId} files={m.attachments} />
            {q.data?.tasks.filter((t) => t.message_id === m.id).map((t) => (
              <Link key={t.id} className="cm-made" href={`/w/${acct.accountId}/projects/${q.data!.projectId}?task=${t.id}`}><CircleCheck size={15} aria-hidden data-done={t.stage === "complete" || undefined} /><span><b>{t.title}</b> {t.owner ?? "Waiting for an owner"}, {(STAGE_LABEL[t.stage] ?? t.stage).toLowerCase()}</span></Link>
            ))}
            <div className="cm-bar">
              {!resolved && <button type="button" onClick={() => reply(m)} title="Reply"><Reply size={15} aria-hidden /><span className="sr-only">Reply to {m.author}</span></button>}
              <button type="button" onClick={() => setSheet({ kind: "assign", m })} title="Make this a task"><ListPlus size={15} aria-hidden /><span className="sr-only">Make {m.author}&apos;s message a task</span></button>
              <button type="button" className="cm-more" aria-haspopup="menu" aria-expanded={menu?.id === m.id} title="More" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ id: m.id, x: r.right - 190, y: r.bottom + 6, from: e.currentTarget }); }}><Ellipsis size={16} aria-hidden /><span className="sr-only">More for {m.author}&apos;s message</span></button>
            </div>
            {said?.id === m.id && <span className="cm-said" role="status" data-bad={said.bad || undefined}>{said.text}</span>}
          </li>
        ))}
      </ol>
      {menu && chosen && <MessageMenu at={menu} close={() => setMenu(null)} run={{ reply: resolved ? undefined : () => reply(chosen), assign: () => setSheet({ kind: "assign", m: chosen }), forward: () => setSheet({ kind: "forward", m: chosen }), text: () => void copy(chosen, "text"), link: () => void copy(chosen, "link") }} />}
      {sheet?.kind === "assign" && <AssignSheet message={sheet.m} members={people} internal={!!q.data?.internal} onClose={() => setSheet(null)} onDone={done} />}
      {sheet?.kind === "forward" && <ForwardSheet message={sheet.m} members={people} internal={!!q.data?.internal} threadId={threadId} onClose={() => setSheet(null)} onDone={done} />}
      {resolved ? <span className="muted small">Resolved. Reopen the comment in Approval Studio to reply.</span> :
      <form className="stack cm-form" data-over={over || undefined} {...dropFiles(files, setOver)} onSubmit={(e) => { e.preventDefault(); if (ready && !send.isPending) send.mutate(); }}>
        {replyTo && <div className="small row">Replying to <strong>{replyTo.author}</strong> <button type="button" className="btn ghost sm" onClick={() => setReplyTo(null)}>Cancel reply</button></div>}
        <CommentField label="Message" body={body} change={setBody} mentions={mentions} tag={setMentions} optional={files.items.length > 0}
          people={people.filter(m=>m.id!==acct.user.id)} disabled={send.isPending} />
        <ComposerTools files={files} disabled={send.isPending} addLink={(label, href) => setBody((b) => `${b}${b && !/\s$/.test(b) ? " " : ""}${linkText(label, href)} `)} />
        <div className="spread">
          <details>
            <summary className="small">Tag someone{mentions.length ? ` (${mentions.length})` : ""}</summary>
            <div className="radio-row small" style={{ marginTop: 6 }}>
              {people.filter((m) => m.id !== acct.user.id).map((m) => (
                <label key={m.id}><input type="checkbox" checked={mentions.includes(m.id)} onChange={(e) => setMentions(e.target.checked ? [...mentions, m.id] : mentions.filter((x) => x !== m.id))} /> {m.name}</label>
              ))}
            </div>
          </details>
          <button className="btn sm primary" disabled={send.isPending || !ready}>{send.isPending ? "Sending…" : "Send"}</button>
        </div>
        {error && <div className="err" role="alert">{error} Your message is still here.</div>}
      </form>}
    </div>
  );
}
