"use client";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errMsg, newRequestId } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { Empty, Success, When } from "@/components/ui";

type Line = { id: string; period: string; category: string; original: number; delivered: number; remaining: number; revision: number };
type Book = { counted: { scope_line_id: string; deliverable_id: string; title: string; category: string; seq: number | null; recorded_at: string; recorded_by: string | null }[]; candidates: { id: string; title: string; category: string; seq: number }[] };
const label = (c: string) => c.replace(/_/g, " ");

/** PM only: monthly commitments per category and the deliveries counted against them. */
export function ScopeAdmin({ lines, period }: { lines: Line[]; period: string }) {
  const acct = useAccount();
  const qc = useQueryClient();
  const base = `/api/portal/clients/${acct.accountId}`;
  const book = useQuery({ queryKey: ["scope-book", acct.accountId, period], queryFn: () => api<Book>(`${base}/scope/deliveries${period ? `?period=${period}` : ""}`) });
  const [form, setForm] = useState({ period: period || "", category: "", units: "" });
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [pick, setPick] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const rid = useRef(newRequestId());
  const done = (text: string) => {
    rid.current = newRequestId();
    setMsg({ ok: true, text });
    qc.invalidateQueries({ queryKey: ["scope", acct.accountId] });
    qc.invalidateQueries({ queryKey: ["scope-book", acct.accountId] });
    void qc.invalidateQueries({ queryKey: ["agency"] }); // the agency workspace shows the same lines
  };
  const fail = (e: unknown) => setMsg({ ok: false, text: errMsg(e) });
  const save = useMutation({
    mutationFn: (v: { period: string; category: string; originalUnits: number; expectedRevision?: number }) => api(`${base}/scope/lines`, { method: "POST", json: { requestId: rid.current, ...v } }),
    onSuccess: (_r, v) => { done(`Saved ${v.period} ${label(v.category)}: ${v.originalUnits} units.`); setEdit({}); setForm({ ...form, category: "", units: "" }); },
    onError: fail,
  });
  const record = useMutation({
    mutationFn: (v: { lineId: string; deliverableId: string; remove?: boolean }) => api(`${base}/deliverables/${v.deliverableId}/delivery`, { method: v.remove ? "DELETE" : "POST", json: { requestId: rid.current, scopeLineId: v.lineId } }),
    onSuccess: (_r, v) => { done(v.remove ? "Delivery removed." : "Delivery recorded."); setPick({ ...pick, [v.lineId]: "" }); },
    onError: fail,
  });
  return (
    <section className="card stack" aria-labelledby="scope-admin">
      <h2 id="scope-admin" style={{ margin: 0 }}>Maintain scope <span className="small muted">(agency)</span></h2>
      {msg && (msg.ok ? <Success>{msg.text}</Success> : <div className="alert error" role="alert">{msg.text}</div>)}
      <form className="row" style={{ alignItems: "end", flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); setMsg(null); save.mutate({ period: form.period, category: form.category, originalUnits: Number(form.units) }); }}>
        <label className="field"><span className="label">Month</span><input className="input" type="month" required value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} /></label>
        <label className="field"><span className="label">Category</span><input className="input" required maxLength={40} placeholder="posts" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></label>
        <label className="field" style={{ width: 120 }}><span className="label">Contracted units</span><input className="input" type="number" min={0} max={10000} required value={form.units} onChange={(e) => setForm({ ...form, units: e.target.value })} /></label>
        <button className="btn primary" disabled={save.isPending}>Add line</button>
      </form>
      {lines.length === 0 && <Empty>No scope lines for this period yet.</Empty>}
      <ul className="list">
        {lines.map((l) => {
          const counted = book.data?.counted.filter((c) => c.scope_line_id === l.id) ?? [];
          const options = book.data?.candidates ?? [];
          return (
            <li key={l.id} className="stack" style={{ gap: 8 }}>
              <div className="spread">
                <strong>{l.period} · {label(l.category)}</strong>
                <form className="row" onSubmit={(e) => { e.preventDefault(); setMsg(null); save.mutate({ period: l.period, category: l.category, originalUnits: Number(edit[l.id]), expectedRevision: l.revision }); }}>
                  <label className="sr-only" htmlFor={`u-${l.id}`}>Contracted units for {l.period} {label(l.category)}</label>
                  <input id={`u-${l.id}`} className="input" type="number" min={0} max={10000} style={{ width: 100 }} value={edit[l.id] ?? String(l.original)} onChange={(e) => setEdit({ ...edit, [l.id]: e.target.value })} />
                  <button className="btn sm" disabled={save.isPending || edit[l.id] === undefined || edit[l.id] === String(l.original)}>Update</button>
                </form>
              </div>
              <div className="small muted">{l.delivered} delivered of {l.original} contracted · {l.remaining} remaining</div>
              {counted.length > 0 && <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{counted.map((c) => <li key={c.deliverable_id}>{c.title}{c.seq ? ` (V${c.seq})` : ""} · recorded <When at={c.recorded_at} tz={acct.timezone} dateOnly /> by {c.recorded_by ?? "—"} <button className="btn sm ghost" disabled={record.isPending} onClick={() => { setMsg(null); record.mutate({ lineId: l.id, deliverableId: c.deliverable_id, remove: true }); }}>Remove</button></li>)}</ul>}
              <form className="row" onSubmit={(e) => { e.preventDefault(); setMsg(null); if (pick[l.id]) record.mutate({ lineId: l.id, deliverableId: pick[l.id] }); }}>
                <label className="sr-only" htmlFor={`d-${l.id}`}>Approved deliverable to count</label>
                <select id={`d-${l.id}`} className="input" value={pick[l.id] ?? ""} onChange={(e) => setPick({ ...pick, [l.id]: e.target.value })}>
                  <option value="">{options.length ? "Choose an approved deliverable" : "No approved deliverables waiting"}</option>
                  {options.map((d) => <option key={d.id} value={d.id}>{d.title} (V{d.seq}, {label(d.category)})</option>)}
                </select>
                <button className="btn sm" disabled={!pick[l.id] || record.isPending}>Record delivery</button>
              </form>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
