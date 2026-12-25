"use client";
// Assign and Forward open on the message they belong to, as a small sheet over the conversation. On a phone it rises
// from the bottom. Closing it returns to the message.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, MessagesSquare, X } from "lucide-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, ApiClientError, errMsg, newRequestId } from "@/lib/client/api";
import { plainText } from "@/lib/shared/rich-text";
import { zonedToIso } from "@/lib/shared/zoned";
import { useAccount } from "@/components/Shell";

export type Member = { id: string; name: string; role: string };
export type SheetMessage = { id: string; body: string; author: string };
const clientSide = (m: Member) => m.role.startsWith("client_");

function Sheet({ title, message, onClose, children }: { title: string; message: SheetMessage; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => {
    const el = ref.current!, from = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    return () => { if (el.open) el.close(); from?.focus?.({ preventScroll: true }); };
  }, []);
  const words = plainText(message.body);
  return (
    <dialog ref={ref} className="cm-sheet" aria-labelledby={id} onCancel={(e) => { if (e.target === ref.current) { e.preventDefault(); onClose(); } }}
      onKeyDown={(e) => { if (e.key === "Escape") e.stopPropagation(); }} onPointerDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <div>
        <header><h2 id={id}>{title}</h2><button type="button" className="cm-x" aria-label="Close" onClick={onClose}><X size={18} aria-hidden /></button></header>
        <blockquote><b>{message.author}</b> {words.length > 220 ? `${words.slice(0, 219)}…` : words}</blockquote>
        {children}
      </div>
    </dialog>
  );
}

/** People as faces you press. One, or several. */
function People({ people, picked, toggle, single, label }: { people: Member[]; picked: string[]; toggle: (id: string) => void; single?: boolean; label: string }) {
  return (
    <div className="cm-people" role={single ? "radiogroup" : "group"} aria-label={label}>
      {people.map((p) => {
        const on = picked.includes(p.id);
        return (
          <button key={p.id} type="button" role={single ? "radio" : undefined} aria-checked={single ? on : undefined} aria-pressed={single ? undefined : on} onClick={() => toggle(p.id)} data-side={clientSide(p) ? "client" : "agency"}>
            <span aria-hidden>{on ? <Check size={14} /> : p.name.replace(/\(.*/, "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}</span>{p.name}
          </button>
        );
      })}
    </div>
  );
}

export function AssignSheet({ message, members, internal, onClose, onDone }: { message: SheetMessage; members: Member[]; internal: boolean; onClose: () => void; onDone: (text: string) => void }) {
  const acct = useAccount(), first = plainText(message.body).split("\n")[0].trim();
  const [f, setF] = useState({ title: first.length > 90 ? `${first.slice(0, 89)}…` : first, note: "", side: (acct.isAgency ? "agency" : "client") as "agency" | "client", owner: "", day: "", time: "18:00", shared: !internal });
  const rid = useRef(newRequestId());
  const canPickSide = !internal && (acct.isPM || !acct.isAgency), request = !acct.isAgency && f.side === "agency", list = members.filter((m) => clientSide(m) === (f.side === "client"));
  const save = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/messages/${message.id}/task`, { method: "POST", json: {
      requestId: rid.current, title: f.title, note: f.note || undefined, side: f.side, ownerUserId: request ? null : f.owner || null, due: f.day ? zonedToIso(`${f.day}T${f.time || "18:00"}`, acct.timezone) : null,
      ...(acct.isPM && f.side === "agency" ? { shared: f.shared } : {}) } }),
    onSuccess: () => { const who = members.find((m) => m.id === f.owner)?.name; onDone(request ? "Sent to the agency. They'll choose who does it." : who === acct.user.displayName ? "Added to your tasks." : `Given to ${who}.`); },
    // The next try is a new request once something was changed.
    onError: (e) => { if (e instanceof ApiClientError && e.status < 500) rid.current = newRequestId(); },
  });
  const fe = save.error instanceof ApiClientError ? save.error.fieldErrors ?? {} : {};
  return (
    <Sheet title="Make this a task" message={message} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!save.isPending) save.mutate(); }}>
        <label className="field"><span className="label">Task</span><input className="input" required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus />{fe.title && <span className="err">{fe.title}</span>}</label>
        {canPickSide && (
          <div className="cm-seg" role="radiogroup" aria-label="Who should do it">
            {(acct.isAgency ? [["agency", "Agency"], ["client", acct.accountName]] as const : [["client", "My team"], ["agency", "The agency"]] as const).map(([id, text]) => (
              <button key={id} type="button" role="radio" aria-checked={f.side === id} onClick={() => setF({ ...f, side: id, owner: "" })}>{text}</button>
            ))}
          </div>
        )}
        {request ? <p className="hint">Your agency gets this as a request and chooses who does it.</p> : (
          <div className="field"><span className="label">Give it to</span>
            {list.length ? <People single people={list} picked={f.owner ? [f.owner] : []} toggle={(id) => setF({ ...f, owner: id })} label="Give it to" /> : <p className="hint">Nobody on this side has access yet.</p>}
            {fe.ownerUserId && <span className="err">{fe.ownerUserId}</span>}
          </div>
        )}
        <div className="cm-when">
          <label className="field"><span className="label">{request ? "Needed by (optional)" : "Due (optional)"}</span><input className="input" type="date" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} /></label>
          {f.day && !request && <label className="field"><span className="label">Time</span><input className="input" type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></label>}
        </div>
        <label className="field"><span className="label">Anything to add? (optional)</span><textarea className="input" rows={2} maxLength={2000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        {acct.isPM && f.side === "agency" && !internal && <label className="cm-check"><input type="checkbox" checked={f.shared} onChange={(e) => setF({ ...f, shared: e.target.checked })} /> Let {acct.accountName} see this task</label>}
        {acct.isAgency && (internal || !acct.isPM) && <p className="hint">This task stays inside the agency.</p>}
        {save.error && !Object.keys(fe).length && <p className="alert error small" role="alert">{errMsg(save.error)}</p>}
        <footer><button className="btn primary" disabled={save.isPending || !f.title.trim() || (!request && !f.owner)}>{save.isPending ? "Saving…" : request ? "Send to the agency" : "Give task"}</button></footer>
      </form>
    </Sheet>
  );
}

type Chat = { id: string; title: string; project_name: string };
export function ForwardSheet({ message, members, internal, threadId, onClose, onDone }: { message: SheetMessage; members: Member[]; internal: boolean; threadId: string; onClose: () => void; onDone: (text: string) => void }) {
  const acct = useAccount();
  const [term, setTerm] = useState(""), [to, setTo] = useState<string[]>([]), [chat, setChat] = useState(""), [note, setNote] = useState("");
  const rid = useRef(newRequestId());
  const inbox = useQuery({ queryKey: ["inbox", acct.accountId], queryFn: () => api<{ threads: Chat[] }>(`/api/portal/clients/${acct.accountId}/inbox`) });
  const has = (s: string) => s.toLowerCase().includes(term.trim().toLowerCase());
  const people = members.filter((m) => m.id !== acct.user.id && (!internal || !clientSide(m)) && (has(m.name) || to.includes(m.id)));
  const chats = (inbox.data?.threads ?? []).filter((t) => t.id !== threadId && (t.id === chat || has(`${t.title} ${t.project_name}`))).slice(0, term ? 8 : 4);
  const send = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/messages/${message.id}/forward`, { method: "POST", json: { requestId: rid.current, userIds: to, threadId: chat || null, note: note || undefined } }),
    onSuccess: () => { const names = to.map((id) => members.find((m) => m.id === id)?.name).filter(Boolean), t = chats.find((c) => c.id === chat); onDone(`Sent to ${[...names, ...(t ? [t.title] : [])].join(", ")}.`); },
    onError: (e) => { if (e instanceof ApiClientError && e.status < 500) rid.current = newRequestId(); },
  });
  return (
    <Sheet title="Forward" message={message} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!send.isPending && (to.length || chat)) send.mutate(); }}>
        <label className="field"><span className="label">Find a person or conversation</span><input className="input" type="search" autoFocus value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} /></label>
        <div className="cm-to">
          {people.length > 0 && <People people={people} picked={to} toggle={(id) => setTo(to.includes(id) ? to.filter((x) => x !== id) : [...to, id])} label="People" />}
          {chats.length > 0 && <div className="cm-chats" role="group" aria-label="Conversations">{chats.map((t) => (
            <button key={t.id} type="button" aria-pressed={chat === t.id} onClick={() => setChat(chat === t.id ? "" : t.id)}>{chat === t.id ? <Check size={16} aria-hidden /> : <MessagesSquare size={16} aria-hidden />}<span><b>{t.title}</b><small>{t.project_name}</small></span></button>
          ))}</div>}
          {!people.length && !chats.length && <p className="hint">{inbox.isLoading ? "Loading…" : "Nobody and nothing by that name on this account."}</p>}
        </div>
        <label className="field"><span className="label">Add a note (optional)</span><textarea className="input" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        {internal && <p className="hint">Only the agency can see this comment, so it can go to agency colleagues only.</p>}
        {send.error && <p className="alert error small" role="alert">{send.error instanceof ApiClientError ? Object.values(send.error.fieldErrors ?? {})[0] ?? errMsg(send.error) : errMsg(send.error)}</p>}
        <footer><button className="btn primary" disabled={send.isPending || (!to.length && !chat)}>{send.isPending ? "Sending…" : "Send"}</button></footer>
      </form>
    </Sheet>
  );
}
