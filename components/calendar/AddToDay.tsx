"use client";
import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { api, ApiClientError, errMsg, newRequestId } from "@/lib/client/api";
import { zonedToIso } from "@/lib/shared/zoned";
import "./calendar.css";

export type CalendarClient = { id: string; name: string; timezone: string };
type Person = { id: string; name: string; side: string };

/** Puts a meeting or a date to remember on one day and asks people to it. */
export function AddToDay({ day, clients, start, me, asAgency, onClose, onDone }: { day: string; clients: CalendarClient[]; start?: string; me: string; asAgency: boolean; onClose: () => void; onDone: () => void }) {
  const [client, setClient] = useState(start ?? (clients.length === 1 ? clients[0].id : ""));
  const [f, setF] = useState({ kind: "meeting" as "meeting" | "event", title: "", time: "11:00", minutes: 30, where: "", about: "", who: [] as string[] });
  const rid = useRef(newRequestId());
  const at = clients.find((c) => c.id === client);
  const people = useQuery({ queryKey: ["members", client], enabled: !!client, queryFn: () => api<{ items: Person[] }>(`/api/portal/clients/${client}/members`) });
  const save = useMutation({
    mutationFn: () => api(`/api/portal/clients/${client}/meetings`, { method: "POST", json: { requestId: rid.current, kind: f.kind, title: f.title, startsAt: zonedToIso(`${day}T${f.time}`, at!.timezone) ?? "", durationMinutes: f.minutes, location: f.where, agenda: f.about, projectId: null, attendeeIds: f.who } }),
    onSuccess: onDone,
    onError: (e) => { if (e instanceof ApiClientError && e.status < 500) rid.current = newRequestId(); },
  });
  const fe = save.error instanceof ApiClientError ? save.error.fieldErrors ?? {} : {}, others = (people.data?.items ?? []).filter((p) => p.id !== me);
  return (
    <form className="ci-add" onSubmit={(e) => { e.preventDefault(); if (!save.isPending) save.mutate(); }} aria-label="Add to this day">
      <div className="ci-kind" role="radiogroup" aria-label="What to add">
        {(["meeting", "event"] as const).map((k) => <button key={k} type="button" role="radio" aria-checked={f.kind === k} onClick={() => setF({ ...f, kind: k })}>{k === "meeting" ? "Meeting" : "Date to remember"}</button>)}
      </div>
      {clients.length > 1 && <label className="field"><span className="label">Client</span><select className="input" required value={client} onChange={(e) => { setClient(e.target.value); setF({ ...f, who: [] }); }}><option value="">Choose a client</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <label className="field"><span className="label">Name</span><input className="input" required autoFocus maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />{fe.title && <span className="err">{fe.title}</span>}</label>
      <div className="ci-pair">
        <label className="field"><span className="label">Time</span><input className="input" type="time" required value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></label>
        {f.kind === "meeting" && <label className="field"><span className="label">Length</span><select className="input" value={f.minutes} onChange={(e) => setF({ ...f, minutes: Number(e.target.value) })}>{[15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m} min</option>)}</select></label>}
      </div>
      {fe.startsAt && <span className="err">{fe.startsAt}</span>}
      {client && (
        <div className="field"><span className="label">Ask people</span>
          <div className="ci-people" role="group" aria-label="Ask people">
            {others.map((p) => { const on = f.who.includes(p.id); return <button key={p.id} type="button" aria-pressed={on} data-who={p.side} onClick={() => setF({ ...f, who: on ? f.who.filter((x) => x !== p.id) : [...f.who, p.id] })}>{on && <Check size={14} aria-hidden />}{p.name}</button>; })}
            {people.isLoading && <span className="hint">Loading people…</span>}
          </div>
          {fe.attendeeIds && <span className="err">{fe.attendeeIds}</span>}
        </div>
      )}
      {f.kind === "meeting" && <label className="field"><span className="label">Where (optional)</span><input className="input" maxLength={300} placeholder="Meeting link or place" value={f.where} onChange={(e) => setF({ ...f, where: e.target.value })} /></label>}
      <label className="field"><span className="label">{f.kind === "meeting" ? "Agenda (optional)" : "Details (optional)"}</span><textarea className="input" rows={2} maxLength={4000} value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} /></label>
      {asAgency && at && <p className="hint">Everyone at {at.name} can see this.</p>}
      {save.error && !Object.keys(fe).length && <p className="err" role="alert">{errMsg(save.error)}</p>}
      <div className="ci-own"><button className="btn sm primary" disabled={save.isPending || !client || !f.title.trim()}>{save.isPending ? "Adding…" : f.who.length ? `Add and ask ${f.who.length}` : "Add"}</button><button type="button" className="btn sm ghost" onClick={onClose}>Cancel</button></div>
    </form>
  );
}
