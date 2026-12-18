"use client";
import Link from "next/link";
import { SharingPanel } from "@/components/SharingPanel";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errMsg, newRequestId, uploadFile } from "@/lib/client/api";
import { useAccount, useInbox } from "@/components/Shell";
import { Empty, ErrorState, Loading, PageHead, Success, VERSION_LABEL, When } from "@/components/ui";
import { BRIEF_STATUS_LABEL, FIELD_LABELS, MONTHLY_REQUIRED } from "@/lib/shared/brief";

const CHECKS = [["spelling", "Spelling"], ["logo", "Logo"], ["palette", "Palette"], ["offer", "Offer terms"], ["dimensions", "Dimensions"], ["product", "Product vs reference"]] as const;

export default function AgencyDesk() {
  const acct = useAccount();
  if (!acct.isAgency) return <ErrorState error={{}} homeHref={`/w/${acct.accountId}/overview`} />;
  return (
    <>
      <PageHead eyebrow={`${acct.accountName} · agency only`} title="Agency desk" />
      <div className="grid" style={{ gap: 20 }}>
        <BriefIntake />
        <Deliverables />
        <SharingPanel />
        <FailedNotices />
      </div>
    </>
  );
}

function useSel(name: string) {
  const sp = useSearchParams();
  const router = useRouter();
  const acct = useAccount();
  const set = (id: string | null) => {
    const p = new URLSearchParams(sp.toString());
    if (id) p.set(name, id);
    else p.delete(name);
    router.replace(`/w/${acct.accountId}/agency?${p.toString()}`, { scroll: false });
  };
  return [sp.get(name), set] as const;
}

function BriefIntake() {
  const acct = useAccount();
  const [sel, setSel] = useSel("brief");
  const q = useQuery({ queryKey: ["briefs", acct.accountId], queryFn: () => api<{ items: { id: string; title: string; status: string; project_name: string; first_receipt_at: string | null; due_at: string | null }[] }>(`/api/portal/clients/${acct.accountId}/briefs`) });
  const rows = q.data?.items ?? [];
  return (
    <section className="card" aria-labelledby="bi">
      <h2 id="bi">Brief intake</h2>
      {q.isLoading && <Loading />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && rows.length === 0 && <Empty>No briefs on this account.</Empty>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Brief</th><th>Status</th><th>Due</th><th>First received</th><th /></tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td><strong>{b.title}</strong><div className="small muted">{b.project_name}</div></td>
                <td><span className={`badge ${["submitted", "shared_partial"].includes(b.status) ? "pink" : b.status === "accepted" ? "green" : ""}`}>{BRIEF_STATUS_LABEL[b.status]}</span></td>
                <td><When at={b.due_at} tz={acct.timezone} /></td>
                <td><When at={b.first_receipt_at} tz={acct.timezone} /></td>
                <td>{["submitted", "shared_partial"].includes(b.status) && <button className="btn sm primary" onClick={() => setSel(sel === b.id ? null : b.id)} aria-expanded={sel === b.id}>Review</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sel && <BriefReview id={sel} onDone={() => setSel(null)} />}
    </section>
  );
}

function BriefReview({ id, onDone }: { id: string; onDone: () => void }) {
  const acct = useAccount();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["brief", acct.accountId, id], queryFn: () => api<{ title: string; status: string; revision: number; submissions: { seq: number; fields: Record<string, unknown>; missing: string[]; submitted_at: string; submitted_by: string; file_ids: string[] }[]; files: { id: string; filename: string }[] }>(`/api/portal/clients/${acct.accountId}/briefs/${id}`) });
  const [outcome, setOutcome] = useState<"accepted" | "clarification_requested">("accepted");
  const [accepted, setAccepted] = useState<string[]>([]);
  const [requested, setRequested] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [due, setDue] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const rid = useRef(newRequestId());
  const m = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/briefs/${id}/reviews`, { method: "POST", json: { requestId: rid.current, expectedRevision: q.data!.revision, outcome, acceptedFields: accepted, requestedFields: requested, reason: reason || undefined, inputDueAt: due ? new Date(due).toISOString() : undefined } }),
    onSuccess: () => {
      rid.current = newRequestId();
      qc.invalidateQueries({ queryKey: ["briefs", acct.accountId] });
      qc.invalidateQueries({ queryKey: ["inbox", acct.accountId] });
      onDone();
    },
    onError: (e) => setErr(errMsg(e)),
  });
  if (q.isLoading) return <Loading />;
  if (!q.data) return <ErrorState error={q.error} />;
  const sub = q.data.submissions.at(-1);
  if (!sub) return <Empty>No submission yet.</Empty>;
  const supplied = MONTHLY_REQUIRED.filter((k) => !sub.missing.includes(k));
  const show = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" ? Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${k === "amountMinor" ? Number(x) / 100 : x}`).join(", ") : "—");
  return (
    <div className="card flat stack" style={{ marginTop: 12 }}>
      <h3>Submission #{sub.seq} · {sub.submitted_by} · <When at={sub.submitted_at} tz={acct.timezone} /></h3>
      <dl className="grid cols-2 small" style={{ margin: 0 }}>
        {Object.entries(sub.fields).map(([k, v]) => <div key={k}><dt className="label">{FIELD_LABELS[k] ?? k}</dt><dd style={{ margin: 0 }}>{show(v)}</dd></div>)}
      </dl>
      {sub.missing.length > 0 && <div className="alert warn small">Missing: {sub.missing.map((x) => FIELD_LABELS[x] ?? x).join(", ")}. You can accept the supplied inputs so independent work proceeds.</div>}
      {q.data.files.length > 0 && <div className="small">Files: {q.data.files.map((f) => <a key={f.id} href={`/api/portal/clients/${acct.accountId}/files/${f.id}/download`} style={{ marginRight: 8 }}>{f.filename}</a>)}</div>}
      <form className="stack" onSubmit={(e) => { e.preventDefault(); setErr(null); m.mutate(); }}>
        <div className="radio-row">
          <label><input type="radio" checked={outcome === "accepted"} onChange={() => setOutcome("accepted")} /> Accept</label>
          <label><input type="radio" checked={outcome === "clarification_requested"} onChange={() => setOutcome("clarification_requested")} /> Request clarification</label>
        </div>
        {outcome === "accepted" && sub.missing.length > 0 && (
          <fieldset className="radio-row" style={{ border: 0, padding: 0 }}><legend className="label">Accept these supplied inputs</legend>
            {supplied.map((k) => <label key={k}><input type="checkbox" checked={accepted.includes(k)} onChange={(e) => setAccepted(e.target.checked ? [...accepted, k] : accepted.filter((x) => x !== k))} /> {FIELD_LABELS[k]}</label>)}
          </fieldset>
        )}
        {outcome === "clarification_requested" && (
          <>
            <fieldset className="radio-row" style={{ border: 0, padding: 0 }}><legend className="label">Inputs needed</legend>
              {MONTHLY_REQUIRED.map((k) => <label key={k}><input type="checkbox" checked={requested.includes(k)} onChange={(e) => setRequested(e.target.checked ? [...requested, k] : requested.filter((x) => x !== k))} /> {FIELD_LABELS[k]}</label>)}
            </fieldset>
            <label className="field"><span className="label">Reason</span><textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <label className="field"><span className="label">Needed by</span><input type="datetime-local" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></label>
          </>
        )}
        {err && <div className="err" role="alert">{err}</div>}
        <div><button className="btn primary" disabled={m.isPending}>{m.isPending ? "Saving…" : "Record review"}</button></div>
      </form>
    </div>
  );
}

type Row = { id: string; title: string; category: string; project_name: string; version_id: string; seq: number; status: string };

function Deliverables() {
  const acct = useAccount();
  const qc = useQueryClient();
  const [sel, setSel] = useSel("deliverable");
  const q = useQuery({ queryKey: ["reviews", acct.accountId], queryFn: () => api<{ pending: Row[]; history: Row[] }>(`/api/portal/clients/${acct.accountId}/reviews`) });
  const projects = useQuery({ queryKey: ["projects", acct.accountId], queryFn: () => api<{ items: { id: string; name: string }[] }>(`/api/portal/clients/${acct.accountId}/projects`) });
  const [form, setForm] = useState({ projectId: "", title: "", category: "posts" });
  const [err, setErr] = useState<string | null>(null);
  const rid = useRef(newRequestId());
  const create = useMutation({
    mutationFn: () => api<{ id: string }>(`/api/portal/clients/${acct.accountId}/deliverables`, { method: "POST", json: { requestId: rid.current, ...form } }),
    onSuccess: (r) => { rid.current = newRequestId(); setForm({ ...form, title: "" }); setSel(r.id); qc.invalidateQueries({ queryKey: ["reviews", acct.accountId] }); },
    onError: (e) => setErr(errMsg(e)),
  });
  const rows = q.data ? [...q.data.pending, ...q.data.history] : [];
  return (
    <section className="card stack" aria-labelledby="dl">
      <h2 id="dl">Deliverables & versions</h2>
      <form className="row" onSubmit={(e) => { e.preventDefault(); setErr(null); create.mutate(); }} style={{ alignItems: "end" }}>
        <label className="field"><span className="label">Project</span><select className="input" required value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}><option value="">Choose</option>{projects.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="field" style={{ flex: 1, minWidth: 200 }}><span className="label">New deliverable</span><input className="input" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Carousel: winter linen" /></label>
        <label className="field"><span className="label">Scope category</span><select className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{["posts", "reels", "stories", "web_banners", "emailers", "in_store", "performance"].map((c) => <option key={c}>{c}</option>)}</select></label>
        <button className="btn primary" disabled={create.isPending}>Create</button>
      </form>
      {err && <div className="err" role="alert">{err}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Deliverable</th><th>Latest</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><strong>{r.title}</strong><div className="small muted">{r.project_name} · {r.category}</div></td>
                <td>V{r.seq} · <span className="badge">{VERSION_LABEL[r.status]}</span></td>
                <td className="row"><button className="btn sm" onClick={() => setSel(sel === r.id ? null : r.id)} aria-expanded={sel === r.id}>Manage</button><Link className="btn sm ghost" href={`/w/${acct.accountId}/approvals/${r.id}?version=${r.version_id}`}>View</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sel && <ManageDeliverable id={sel} />}
    </section>
  );
}

function ManageDeliverable({ id }: { id: string }) {
  const acct = useAccount();
  const qc = useQueryClient();
  const key = ["deliverable", acct.accountId, id];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ title: string; versions: { id: string; seq: number; status: string; change_note: string; slides: unknown[] }[] }>(`/api/portal/clients/${acct.accountId}/deliverables/${id}`) });
  const members = useQuery({ queryKey: ["members", acct.accountId], queryFn: () => api<{ items: { id: string; name: string; canApproveCreative: boolean; side: string }[] }>(`/api/portal/clients/${acct.accountId}/members`) });
  const [files, setFiles] = useState<File[]>([]);
  const [note, setNote] = useState("");
  const [caption, setCaption] = useState("");
  const [checks, setChecks] = useState<Record<string, string>>({});
  const [exception, setException] = useState("");
  const [reviewer, setReviewer] = useState("");
  const [due, setDue] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const rid = useRef(newRequestId());
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ["reviews", acct.accountId] }); qc.invalidateQueries({ queryKey: ["inbox", acct.accountId] }); };
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      rid.current = newRequestId();
      setMsg({ ok: true, text: ok });
      refresh();
    } catch (e) {
      setMsg({ ok: false, text: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };
  if (q.isLoading) return <Loading />;
  if (!q.data) return <ErrorState error={q.error} />;
  const latest = q.data.versions.at(-1);
  return (
    <div className="card flat stack">
      <h3>{q.data.title}</h3>
      {msg && (msg.ok ? <Success>{msg.text}</Success> : <div className="alert error" role="alert">{msg.text}</div>)}
      {(!latest || ["in_review", "changes_requested", "approved", "superseded"].includes(latest.status)) && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); act(async () => {
          const ids: string[] = [];
          for (const f of files) ids.push(await uploadFile(acct.accountId, f, "version"));
          await api(`/api/portal/clients/${acct.accountId}/deliverables/${id}/versions`, { method: "POST", json: { requestId: rid.current, fileIds: ids, caption, changeNote: note } });
          setFiles([]); setNote("");
        }, "Version prepared. Record QA next."); }}>
          <strong>Prepare V{(latest?.seq ?? 0) + 1}</strong>
          <label className="field"><span className="label">Files in slide order</span><input type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} required /></label>
          <label className="field"><span className="label">Caption</span><input className="input" value={caption} onChange={(e) => setCaption(e.target.value)} /></label>
          <label className="field"><span className="label">Change note</span><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div><button className="btn primary" disabled={busy || !files.length}>{busy ? "Uploading…" : "Prepare version"}</button></div>
        </form>
      )}
      {latest?.status === "draft" && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); act(() => api(`/api/portal/clients/${acct.accountId}/versions/${latest.id}/qa`, { method: "POST", json: { requestId: rid.current, checks, exceptionReason: exception || undefined } }), "QA signed off."); }}>
          <strong>QA sign-off for V{latest.seq}</strong>
          <div className="grid cols-3">
            {CHECKS.map(([k, l]) => (
              <label key={k} className="field"><span className="label">{l}</span>
                <select className="input" required value={checks[k] ?? ""} onChange={(e) => setChecks({ ...checks, [k]: e.target.value })}>
                  <option value="">Choose</option><option value="pass">Pass</option><option value="fail">Fail</option><option value="needs_review">Needs review</option>
                </select>
              </label>
            ))}
          </div>
          {Object.values(checks).some((v) => v && v !== "pass") && <label className="field"><span className="label">Exception reason (required for any non-pass)</span><textarea className="input" value={exception} onChange={(e) => setException(e.target.value)} /></label>}
          <div><button className="btn primary" disabled={busy || !acct.isPM}>Sign off QA</button>{!acct.isPM && <span className="small muted"> Only the PM can sign off.</span>}</div>
        </form>
      )}
      {latest?.status === "qa_passed" && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); act(() => api(`/api/portal/clients/${acct.accountId}/versions/${latest.id}/publish`, { method: "POST", json: { requestId: rid.current, reviewerUserId: reviewer, reviewDueAt: new Date(due).toISOString() } }), "Published. The approver has been notified."); }}>
          <strong>Publish V{latest.seq} to the client</strong>
          <div className="row">
            <label className="field" style={{ flex: 1 }}><span className="label">Approver</span><select className="input" required value={reviewer} onChange={(e) => setReviewer(e.target.value)}><option value="">Choose</option>{members.data?.items.filter((m) => m.canApproveCreative).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
            <label className="field"><span className="label">Review due</span><input type="datetime-local" className="input" required value={due} onChange={(e) => setDue(e.target.value)} /></label>
          </div>
          <div><button className="btn accent" disabled={busy || !acct.isPM}>Publish</button></div>
        </form>
      )}
      <ul className="list small">{[...q.data.versions].reverse().map((v) => <li key={v.id}>V{v.seq} · {VERSION_LABEL[v.status]} · {v.slides.length} file(s){v.change_note && ` · ${v.change_note}`}</li>)}</ul>
    </div>
  );
}

function FailedNotices() {
  const inbox = useInbox();
  const failed = inbox.data?.actions.filter((a) => a.kind === "failed_notice") ?? [];
  return (
    <section className="card" aria-labelledby="fn">
      <h2 id="fn">Undelivered notices</h2>
      {failed.length === 0 ? <p className="small muted">No failed emails.</p> : <ul className="list">{failed.map((f) => <li key={f.id}><strong>{f.title}</strong><div className="small muted">{f.consequence} {f.nextAction}.</div></li>)}</ul>}
    </section>
  );
}
