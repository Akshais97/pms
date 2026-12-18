"use client";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Reply } from "lucide-react";
import { api, errMsg, newRequestId } from "@/lib/client/api";
import { useAccount } from "./Shell";
import { When } from "./ui";
import { CommentField, MessageBody } from "./CommentField";

type Msg = { id: string; seq: number; body: string; parent_id: string | null; created_at: string; author: string; author_side: string; author_id: string };

// Unsent drafts survive switching threads within the session (memory only).
const drafts = new Map<string, string>();

/** A conversation: 5 s cursor polling while visible, monotonic read cursor, replies and mentions. */
export function ThreadView({ threadId, compact }: { threadId: string; compact?: boolean }) {
  const acct = useAccount();
  const qc = useQueryClient();
  const [body, setBody] = useState(() => drafts.get(threadId) ?? "");
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [mentions, setMentions] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const rid = useRef(newRequestId());
  const listRef = useRef<HTMLOListElement>(null);
  const key = ["thread", acct.accountId, threadId];
  const q = useQuery({ queryKey: key, queryFn: async () => {
    const endpoint = `/api/portal/clients/${acct.accountId}/threads/${threadId}/messages`;
    const previous = qc.getQueryData<{items:Msg[]}>(key);
    const items = [...(previous?.items ?? [])];
    for (;;) {
      const batch = await api<{ items: Msg[]; resolved:boolean }>(endpoint+"?after="+(items.at(-1)?.seq ?? 0));
      items.push(...batch.items);
      if (batch.items.length<200) return {items,resolved:batch.resolved};
    }
  }, refetchInterval: 5_000 });
  const members = useQuery({ queryKey: ["members", acct.accountId], queryFn: () => api<{ items: { id: string; name: string }[] }>(`/api/portal/clients/${acct.accountId}/members`) });
  const last = q.data?.items.at(-1)?.seq ?? 0;

  useEffect(() => {
    drafts.set(threadId, body);
  }, [threadId, body]);

  useEffect(() => {
    if (!last || document.visibilityState !== "visible") return;
    api(`/api/portal/clients/${acct.accountId}/threads/${threadId}/read`, { method: "PATCH", json: { lastSeq: last } })
      .then(() => qc.invalidateQueries({ queryKey: ["inbox", acct.accountId] }))
      .catch(() => {});
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [last, threadId, acct.accountId, qc]);

  const send = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/threads/${threadId}/messages`, { method: "POST", json: { requestId: rid.current, body, mentions, parentId: replyTo?.id ?? null } }),
    onSuccess: () => {
      rid.current = newRequestId();
      setBody("");
      drafts.delete(threadId);
      setReplyTo(null);
      setMentions([]);
      setError(null);
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ["deliverable",acct.accountId] });
    },
    onError: (e) => setError(errMsg(e)),
  });

  const byId = new Map((q.data?.items ?? []).map((m) => [m.id, m]));
  return (
    <div className="stack" style={{ marginTop: compact ? 8 : 0 }}>
      {q.isError && <div className="alert warn small" role="status">Messages may be out of date. We&apos;ll keep trying.</div>}
      <ol ref={listRef} className="list" style={{ maxHeight: compact ? 260 : 480, overflow: "auto" }} aria-live="polite" aria-relevant="additions">
        {q.data?.items.length === 0 && <li className="small muted">No messages yet.</li>}
        {q.data?.items.map((m) => (
          <li key={m.id} id={`m-${m.id}`}>
            <div className="spread small">
              <span><strong>{m.author}</strong> <span className={`badge ${m.author_side === "client" ? "client" : "agency"}`}>{m.author_side}</span></span>
              <span className="muted"><When at={m.created_at} tz={acct.timezone} /></span>
            </div>
            {m.parent_id && byId.get(m.parent_id) && <div className="small muted" style={{ borderLeft: "2px solid var(--line)", paddingLeft: 8, margin: "4px 0" }}>Replying to {byId.get(m.parent_id)!.author}: {byId.get(m.parent_id)!.body.slice(0, 80)}</div>}
            <div><MessageBody text={m.body} people={members.data?.items ?? []}/></div>
            {!q.data?.resolved && <button className="btn ghost sm" onClick={e=>{setReplyTo(m);e.currentTarget.closest("ol")?.parentElement?.querySelector("textarea")?.focus();}} aria-label={`Reply to ${m.author}`}><Reply size={13} aria-hidden /> Reply</button>}
          </li>
        ))}
      </ol>
      {q.data?.resolved ? <span className="muted small">Resolved. Reopen the comment in Approval Studio to reply.</span> :
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (body.trim() && !send.isPending) send.mutate(); }}>
        {replyTo && <div className="small row">Replying to <strong>{replyTo.author}</strong> <button type="button" className="btn ghost sm" onClick={() => setReplyTo(null)}>Cancel reply</button></div>}
        <CommentField label="Message" body={body} change={setBody} mentions={mentions} tag={setMentions}
          people={members.data?.items.filter(m=>m.id!==acct.user.id) ?? []} disabled={send.isPending} />
        <div className="spread">
          <details>
            <summary className="small">Tag someone{mentions.length ? ` (${mentions.length})` : ""}</summary>
            <div className="radio-row small" style={{ marginTop: 6 }}>
              {members.data?.items.filter((m) => m.id !== acct.user.id).map((m) => (
                <label key={m.id}><input type="checkbox" checked={mentions.includes(m.id)} onChange={(e) => setMentions(e.target.checked ? [...mentions, m.id] : mentions.filter((x) => x !== m.id))} /> {m.name}</label>
              ))}
            </div>
          </details>
          <button className="btn sm primary" disabled={send.isPending || !body.trim()}>{send.isPending ? "Sending…" : "Send"}</button>
        </div>
        {error && <div className="err" role="alert">{error} Your message is still here.</div>}
      </form>}
    </div>
  );
}
