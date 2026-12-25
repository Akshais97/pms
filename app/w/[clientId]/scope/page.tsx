"use client";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errMsg, newRequestId } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { ScopeSummary } from "@/components/scope/ScopeSummary";
import { ScopeAdmin } from "@/components/scope/ScopeAdmin";
import { Empty, ErrorState, Loading, PageHead, Success, When } from "@/components/ui";

type Line = { id: string; revision: number; period: string; category: string; original: number; approvedExtras: number; authorised: number; delivered: number; remaining: number; unauthorised: number; originalOverflow: number; fulfilment: number | null };
type Change = { id: string; scope_line_id: string; category: string; period: string; units: number; reason: string; status: string; cost_minor: number | null; currency: string | null; schedule_impact: string | null; revision: number; created_at: string };
type Quote = { cost: string; currency: string; impact: string };

export default function ScopePage() {
  const acct = useAccount();
  const sp = useSearchParams();
  const qc = useQueryClient();
  const period = sp.get("period") ?? "";
  const q = useQuery({ queryKey: ["scope", acct.accountId, period], queryFn: () => api<{ lines: Line[]; changes: Change[]; canDecideCommercial: boolean }>(`/api/portal/clients/${acct.accountId}/scope${period ? `?period=${period}` : ""}`) });
  const [req, setReq] = useState({ scopeLineId: "", units: 1, reason: "" });
  const [quote, setQuote] = useState<Record<string, Quote>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const rid = useRef(newRequestId());
  const done = (text: string) => {
    rid.current = newRequestId();
    setMsg({ ok: true, text });
    qc.invalidateQueries({ queryKey: ["scope", acct.accountId] });
    qc.invalidateQueries({ queryKey: ["inbox", acct.accountId] });
  };
  const fail = (e: unknown) => setMsg({ ok: false, text: errMsg(e) });
  const request = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/changes`, { method: "POST", json: { requestId: rid.current, ...req } }),
    onSuccess: () => { done("Request sent. Your agency will price it."); setReq({ ...req, reason: "" }); },
    onError: fail,
  });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const decide = useMutation({
    mutationFn: (v: { c: Change; outcome: "approved" | "declined" }) => api(`/api/portal/clients/${acct.accountId}/changes/${v.c.id}/decision`, { method: "POST", json: { requestId: rid.current, expectedRevision: v.c.revision, outcome: v.outcome, note: notes[v.c.id]?.trim() || undefined } }),
    onSuccess: () => done("Decision recorded."),
    onError: fail,
  });
  const sendQuote = useMutation({
    mutationFn: (c: Change) => {
      const x = quote[c.id];
      return api(`/api/portal/clients/${acct.accountId}/changes/${c.id}/quotes`, { method: "POST", json: { requestId: rid.current, expectedRevision: c.revision, costMinor: Math.round(Number(x?.cost ?? 0) * 100), currency: (x?.currency || "INR").toUpperCase(), scheduleImpact: x?.impact ?? "" } });
    },
    onSuccess: () => done("Quote sent."),
    onError: fail,
  });
  const label = (c: string) => c.replace(/_/g, " ");
  const setQ = (id: string, patch: Partial<Quote>) => setQuote({ ...quote, [id]: { ...(quote[id] ?? { cost: "", currency: "INR", impact: "" }), ...patch } });

  const records = (q.data?.lines ?? []).map(line => ({ ...line, category: label(line.category), pending: q.data?.changes.filter(c => c.scope_line_id === line.id && c.status === "quoted").reduce((sum, c) => sum + c.units, 0) }));

  return (
    <>
      <PageHead eyebrow="Projects" title="Scope of Work Check" />
      {msg && (msg.ok ? <Success>{msg.text}</Success> : <div className="alert error" role="alert">{msg.text}</div>)}
      {q.isLoading && <Loading />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (
        <div className="grid" style={{ gap: 20, marginTop: 12 }}>
          {q.data.lines.length === 0 ? (
            <Empty>No contracted scope recorded for this period.</Empty>
          ) : (
            <ScopeSummary key={acct.accountId} records={records} timezone={acct.timezone} />
          )}
          {acct.isPM && <ScopeAdmin lines={q.data.lines} period={period} />}
          {!acct.isAgency && q.data.lines.length > 0 && (
            <form className="card stack" onSubmit={(e) => { e.preventDefault(); setMsg(null); request.mutate(); }}>
              <h2>Request additional work</h2>
              <div className="row" style={{ alignItems: "end" }}>
                <label className="field"><span className="label">Type</span>
                  <select className="input" required value={req.scopeLineId} onChange={(e) => setReq({ ...req, scopeLineId: e.target.value })}>
                    <option value="">Choose</option>
                    {q.data.lines.map((l) => <option key={l.id} value={l.id}>{l.period} · {label(l.category)}</option>)}
                  </select>
                </label>
                <label className="field" style={{ width: 110 }}><span className="label">Units</span><input className="input" type="number" min={1} max={500} value={req.units} onChange={(e) => setReq({ ...req, units: Number(e.target.value) })} /></label>
                <label className="field" style={{ flex: 1, minWidth: 200 }}><span className="label">What do you need?</span><input className="input" required value={req.reason} onChange={(e) => setReq({ ...req, reason: e.target.value })} /></label>
                <button className="btn primary" disabled={request.isPending}>Request</button>
              </div>
            </form>
          )}
          <section className="card" id="change-requests">
            <h2>Change requests</h2>
            {q.data.changes.length === 0 ? (
              <p className="small muted">No change requests.</p>
            ) : (
              <ul className="list">
                {q.data.changes.map((c) => (
                  <li key={c.id} style={sp.get("change") === c.id ? { background: "var(--surface-2)", borderRadius: 8, padding: 12 } : undefined}>
                    <div className="spread">
                      <strong>{c.units} extra {label(c.category)} · {c.period}</strong>
                      <span className={`badge ${c.status === "approved" ? "green" : c.status === "declined" ? "red" : c.status === "quoted" ? "pink" : ""}`}>{c.status}</span>
                    </div>
                    <div className="small muted">{c.reason} · requested <When at={c.created_at} tz={acct.timezone} /></div>
                    {c.cost_minor != null && (
                      <div className="small">Quote: <strong>{(c.cost_minor / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })} {c.currency}</strong>{c.schedule_impact && ` · ${c.schedule_impact}`}</div>
                    )}
                    {c.status === "quoted" && !acct.isAgency && (q.data.canDecideCommercial ? (
                      <div className="row" style={{ marginTop: 8, alignItems: "end" }}>
                        <label className="field" style={{ flex: 1, minWidth: 200 }}><span className="label">Note for your agency (optional)</span><input className="input" maxLength={1000} value={notes[c.id] ?? ""} onChange={(e) => setNotes({ ...notes, [c.id]: e.target.value })} /></label>
                        <button className="btn sm primary" disabled={decide.isPending} onClick={() => decide.mutate({ c, outcome: "approved" })}>Approve this quote</button>
                        <button className="btn sm" disabled={decide.isPending} onClick={() => decide.mutate({ c, outcome: "declined" })}>Decline</button>
                      </div>
                    ) : (
                      <p className="small muted">Someone with commercial approval on your team needs to decide this quote.</p>
                    ))}
                    {acct.isPM && ["requested", "quoted"].includes(c.status) && (
                      <form className="row" style={{ marginTop: 8, alignItems: "end" }} onSubmit={(e) => { e.preventDefault(); setMsg(null); sendQuote.mutate(c); }}>
                        <label className="field" style={{ width: 130 }}><span className="label">Price</span><input className="input" inputMode="decimal" required value={quote[c.id]?.cost ?? ""} onChange={(e) => setQ(c.id, { cost: e.target.value })} /></label>
                        <label className="field" style={{ width: 90 }}><span className="label">Currency</span><input className="input" maxLength={3} value={quote[c.id]?.currency ?? "INR"} onChange={(e) => setQ(c.id, { currency: e.target.value })} /></label>
                        <label className="field" style={{ flex: 1 }}><span className="label">Timing impact</span><input className="input" value={quote[c.id]?.impact ?? ""} onChange={(e) => setQ(c.id, { impact: e.target.value })} /></label>
                        <button className="btn sm primary" disabled={sendQuote.isPending}>{c.status === "quoted" ? "Revise quote" : "Send quote"}</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </>
  );
}
