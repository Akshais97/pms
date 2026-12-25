"use client";
import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, BellPlus } from "lucide-react";
import { api, errMsg, newRequestId, ApiClientError } from "@/lib/client/api";
import { useAccount, type InboxData } from "./Shell";
import { Empty, ErrorState, Loading, When } from "./ui";
import { isoToZoned, zonedToIso } from "@/lib/shared/zoned";

/** Pending actions in the user's own order. Move up/down is the keyboard alternative to dragging; the order is saved per person. */
export function ActionQueue({ actions }: { actions: InboxData["actions"] }) {
  const acct = useAccount();
  const qc = useQueryClient();
  const [local, setLocal] = useState<string[] | null>(null);
  const key = (a: InboxData["actions"][number]) => `${a.kind}:${a.id}`;
  const server = actions.map(key);
  const order = local && local.length === server.length && local.every((k) => server.includes(k)) ? local : server;
  const byKey = new Map(actions.map((a) => [key(a), a]));
  const save = useMutation({
    mutationFn: (value: string[]) => api(`/api/portal/clients/${acct.accountId}/prefs`, { method: "PUT", json: { key: "actions.order", value } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["inbox", acct.accountId] }),
  });
  const move = (i: number, d: number) => {
    const next = [...order];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    setLocal(next);
    save.mutate(next);
    requestAnimationFrame(() => document.getElementById(`mv-${next[j]}-${d < 0 ? "up" : "down"}`)?.focus());
  };
  return (
    <>
      <p className="small muted" style={{ marginTop: 0 }}>Put these in the order you want to tackle them. Your order is saved for you only.</p>
      <ol className="list card" aria-label="Pending actions">
        {order.map((k, i) => {
          const a = byKey.get(k)!;
          return (
            <li key={k} className="spread">
              <div className="row" style={{ gap: 4 }}>
                <button id={`mv-${k}-up`} className="btn ghost sm icon" aria-label={`Move “${a.title}” up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} aria-hidden /></button>
                <button id={`mv-${k}-down`} className="btn ghost sm icon" aria-label={`Move “${a.title}” down`} disabled={i === order.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} aria-hidden /></button>
              </div>
              <div style={{ flex: 1 }}><strong>{a.title}</strong>{a.overdue && <span className="badge red" style={{ marginLeft: 8 }}>Overdue</span>}<div className="small muted">{a.project && `${a.project} · `}{a.consequence}{a.dueAt && <> · due <When at={a.dueAt} tz={acct.timezone} /></>}</div></div>
              <Link className="btn sm primary" href={a.link}>{a.nextAction}</Link>
            </li>
          );
        })}
      </ol>
      {save.isError && <div className="err" role="alert">Your order couldn&apos;t be saved. {errMsg(save.error)}</div>}
    </>
  );
}

type Reminder = { id: string; title: string; remind_at: string; link: string; fired_at: string | null; done_at: string | null };

export function RemindersTab() {
  const acct = useAccount();
  const qc = useQueryClient();
  const key = ["reminders", acct.accountId];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ reminders: Reminder[] }>(`/api/portal/clients/${acct.accountId}/reminders`) });
  const [form, setForm] = useState(() => {
    const soon = new Date(Date.now() + 3600000);
    return { title: "", remindAt: isoToZoned(soon, acct.timezone) };
  });
  const [rid, setRid] = useState(newRequestId);
  const add = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/reminders`, { method: "POST", json: { requestId: rid, title: form.title, remindAt: zonedToIso(form.remindAt, acct.timezone) ?? "" } }),
    onSuccess: () => { setRid(newRequestId()); setForm({ ...form, title: "" }); qc.invalidateQueries({ queryKey: key }); },
  });
  const upd = useMutation({
    mutationFn: (v: { id: string; done?: boolean; snoozeMinutes?: number }) => api(`/api/portal/clients/${acct.accountId}/reminders/${v.id}`, { method: "PATCH", json: { requestId: newRequestId(), ...v, id: undefined } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
  const fe = add.error instanceof ApiClientError ? add.error.fieldErrors ?? {} : {};
  const list = q.data?.reminders ?? [];
  return (
    <div className="stack">
      <form className="card row" style={{ alignItems: "end", flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <label className="field" style={{ flex: 1, minWidth: 220 }}><span className="label">Remind me to</span><input className="input" required maxLength={300} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Send the February paid budget to Sakshi" />{fe.title && <span className="err">{fe.title}</span>}</label>
        <label className="field"><span className="label">When ({acct.timezone})</span><input className="input" type="datetime-local" required value={form.remindAt} onChange={(e) => setForm({ ...form, remindAt: e.target.value })} />{fe.remindAt && <span className="err">{fe.remindAt}</span>}</label>
        <button className="btn primary" disabled={add.isPending}><BellPlus size={15} aria-hidden /> Add reminder</button>
        {add.isError && !Object.keys(fe).length && <span className="err" role="alert">{errMsg(add.error)}</span>}
      </form>
      <p className="small muted" style={{ margin: 0 }}>Reminders are private to you. When one is due you get a notification here and an email.</p>
      {q.isLoading && <Loading />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (list.length === 0 ? <Empty>No reminders yet.</Empty> : (
        <ul className="list card">
          {list.map((r) => (
            <li key={r.id} className="spread">
              <div style={{ textDecoration: r.done_at ? "line-through" : undefined }}><strong>{r.title}</strong><div className="small muted"><When at={r.remind_at} tz={acct.timezone} />{r.fired_at && !r.done_at && <span className="badge warn" style={{ marginLeft: 6 }}>Due</span>}</div></div>
              <div className="row">
                {!r.done_at && <button className="btn sm ghost" onClick={() => upd.mutate({ id: r.id, snoozeMinutes: 24 * 60 })}>Snooze a day</button>}
                <button className="btn sm" aria-pressed={!!r.done_at} onClick={() => upd.mutate({ id: r.id, done: !r.done_at })}>{r.done_at ? "Reopen" : "Done"}</button>
              </div>
            </li>
          ))}
        </ul>
      ))}
      {upd.isError && <div className="err" role="alert">{errMsg(upd.error)}</div>}
    </div>
  );
}
