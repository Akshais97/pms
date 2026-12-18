"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Columns2 } from "lucide-react";
import { api, ApiClientError, errMsg, newRequestId } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { ErrorState, Loading, PageHead, Success, VERSION_LABEL, When } from "@/components/ui";
import { ThreadView } from "@/components/ThreadView";

import { PinViewer } from "@/components/PinViewer";
import type { Version, Slide, Pin } from "@/components/ReviewTypes";
type Deliverable = { id: string; title: string; category: string; project_name: string; revision: number; rounds: number; active_version_id: string | null; released_version_id: string | null; canDecide: boolean; versions: Version[] };

export default function ReviewPage() {
  const acct = useAccount();
  const { deliverableId } = useParams<{ deliverableId: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const key = ["deliverable", acct.accountId, deliverableId];
  const q = useQuery({ queryKey: key, queryFn: () => api<Deliverable>(`/api/portal/clients/${acct.accountId}/deliverables/${deliverableId}`), refetchInterval: 15_000 });
  const d = q.data;
  const versionId = sp.get("version") ?? d?.active_version_id ?? d?.versions.at(-1)?.id;
  const v = d?.versions.find((x) => x.id === versionId) ?? d?.versions.at(-1);
  const [slidePick, setSlideNo] = useState<number | null>(null);
  const [compareWith, setCompareWith] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const selectedPin = sp.get("pin");
  const fileUrl = (id: string) => `/api/portal/clients/${acct.accountId}/files/${id}/download?inline=1`;
  const setVersion = (id:string) => {
    setCompareWith(null);
    router.push(`/w/${acct.accountId}/approvals/${deliverableId}?version=${id}`,{scroll:false});
  };
  const setSelectedPin = (id:string|null) => {
    const url=new URL(location.href);
    if (id) url.searchParams.set("pin",id); else url.searchParams.delete("pin");
    if(v) url.searchParams.set("version",v.id);
    window.history.replaceState(null,"",url);
  };
  const chooseSlide = (n:number) => { setSlideNo(n);setSelectedPin(null); };
  const slideNo = v?.pins.find(p=>p.id===selectedPin)?.slide_no ?? slidePick ?? 1;

  if (q.isLoading) return <Loading lines={8} />;
  if (q.isError || !d || !v) return <ErrorState error={q.error ?? new ApiClientError(404, "not_found", "")} onRetry={() => q.refetch()} homeHref={`/w/${acct.accountId}/overview`} />;

  const slide = v.slides.find((s) => s.slide_no === slideNo) ?? v.slides[0];
  const other = compareWith ? d.versions.find((x) => x.id === compareWith) : null;
  const canDecideThis = d.canDecide && v.assignedToMe && v.status === "in_review" && d.active_version_id === v.id;

  return (
    <>
      <PageHead eyebrow={`${d.project_name} · ${d.category}`} title={d.title}>
        <span className="badge">V{v.seq}</span>
        <span className={`badge ${v.status === "approved" ? "green" : v.status === "in_review" ? "pink" : v.status === "changes_requested" ? "warn" : ""}`}>{VERSION_LABEL[v.status]}</span>
        <span className="badge">{d.rounds} revision round{d.rounds === 1 ? "" : "s"}</span>
      </PageHead>

      <div className="stack">
          {other && other.id!==v.id ? (
            <div className="grid cols-2">
              {[v, other].sort((a, b) => a.seq - b.seq).map((x) => (
                <div key={x.id} className="card">
                  <div className="spread"><strong>V{x.seq}</strong><span className="small muted"><When at={x.published_at ?? x.created_at} tz={acct.timezone} /></span></div>
                  <Viewer slide={x.slides.find((s) => s.slide_no === slideNo) ?? x.slides[0]} pins={x.pins} url={fileUrl} interactive={false} />
                  <p className="small muted">{x.change_note || "No change note."}</p>
                </div>
              ))}
              <div className="row" style={{ gridColumn: "1/-1" }}>{v.slides.map(s=><button key={s.slide_no} className="btn sm" aria-pressed={slide.slide_no===s.slide_no} onClick={()=>chooseSlide(s.slide_no)}>Slide {s.slide_no}</button>)}<button className="btn sm" onClick={() => setCompareWith(null)}>Close comparison</button></div>
            </div>
          ) : (
            <PinViewer key={v.id} version={v} choose={chooseSlide} slide={slide} url={fileUrl} selectedPin={selectedPin} onSelectPin={setSelectedPin} onPinned={() => qc.invalidateQueries({ queryKey: key })} />
          )}
        <div className="review-grid">
          <section className="card" aria-labelledby="hist">
            <h2 id="hist">Version history</h2>
            <ul className="list">
              {[...d.versions].reverse().map((x) => (
                <li key={x.id}>
                  <div className="spread">
                    <button className="btn ghost sm" aria-expanded={expanded === x.id} onClick={() => setExpanded(expanded === x.id ? null : x.id)}>
                      {expanded === x.id ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
                      <strong>V{x.seq}</strong> <span className="muted">· {VERSION_LABEL[x.status]} · <When at={x.published_at ?? x.created_at} tz={acct.timezone} /></span>
                    </button>
                    <div className="row">
                      {x.id !== v.id && <button className="btn sm" onClick={() => setVersion(x.id)}>Open</button>}
                      {x.id !== v.id && <button className="btn sm" onClick={() => setCompareWith(x.id)}><Columns2 size={14} aria-hidden /> Compare with V{v.seq}</button>}
                    </div>
                  </div>
                  {expanded === x.id && (
                    <div className="grid cols-2" style={{ marginTop: 10 }}>
                      <div className="creative" style={{ borderRadius: 8, overflow: "hidden", border: "1px solid var(--line)" }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={fileUrl(x.slides[0].file_id)} alt={`V${x.seq} preview`} style={{ width: "100%", display: "block" }} />
                      </div>
                      <div className="small stack">
                        <div><strong>Change note:</strong> {x.change_note || "—"}</div>
                        <div><strong>Prepared by:</strong> {x.submitted_by}</div>
                        {x.decision ? (
                          <div className="card flat">
                            <strong>{x.decision.outcome === "approved" ? "Approved" : "Changes requested"}</strong> by {x.decision.decided_by} · <When at={x.decision.decided_at} tz={acct.timezone} />
                            {x.decision.note && <p style={{ margin: "6px 0 0" }}>{x.decision.note}</p>}
                          </div>
                        ) : <span className="muted">No decision.</span>}
                        <div>{x.pins.length} pinned comment{x.pins.length === 1 ? "" : "s"}</div>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>

        <aside className="stack review-side" aria-label="Feedback and decision">
          <DecisionPanel key={v.id} d={d} v={v} canDecide={canDecideThis} queryKey={key} onOpenVersion={setVersion} />
          {v.thread_id && (
            <section className="card" aria-labelledby="gen-h">
              <h2 id="gen-h">General comments</h2>
              <ThreadView threadId={v.thread_id} compact />
            </section>
          )}
        </aside>
        </div>
      </div>
      <style>{`
        .review-grid{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(320px,1fr);gap:16px;align-items:start}
        .review-side{position:sticky;top:100px;max-height:calc(100svh - 120px);overflow:auto}
        @media (max-width:980px){.review-grid{grid-template-columns:1fr}.review-side{position:static;max-height:none}}
      `}</style>
    </>
  );
}

function Viewer({ slide, pins, url, interactive }: { slide: Slide; pins: Pin[]; url: (id: string) => string; interactive: boolean }) {
  if (!slide) return null;
  return (
    <div className="creative" style={{ position: "relative", borderRadius: 8, overflow: "hidden" }}>
      {slide.mime.startsWith("image/") ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url(slide.file_id)} alt={`Slide ${slide.slide_no}`} style={{ width: "100%", display: "block" }} />
      ) : (
        <div style={{ padding: 24 }}><a href={url(slide.file_id)} target="_blank" rel="noreferrer">Open {slide.filename}</a></div>
      )}
      {!interactive && pins.filter((p) => p.slide_no === slide.slide_no).map((p) => (
        <span key={p.id} className="pin" style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }} aria-hidden>{p.number}</span>
      ))}
    </div>
  );
}

function DecisionPanel({ d, v, canDecide, queryKey, onOpenVersion }: { d: Deliverable; v: Version; canDecide: boolean; queryKey: unknown[]; onOpenVersion: (id: string) => void }) {
  const acct = useAccount();
  const qc = useQueryClient();
  const [mode, setMode] = useState<"approve" | "changes" | null>(null);
  const [note, setNote] = useState("");
  const [excluded, setExcluded] = useState<string[]>([]);
  const [error, setError] = useState<{ msg: string; activeVersionId?: string } | null>(null);
  const [receipt, setReceipt] = useState<{ outcome: string; seq: number; decidedAt: string; decidedBy: string } | null>(null);
  const rid = useRef(newRequestId());
  const allPins = useMemo(() => v.pins.map((p) => p.id), [v.pins]);
  const pinIds = allPins.filter((id) => !excluded.includes(id));
  const setPinIds = (ids: string[]) => setExcluded(allPins.filter((id) => !ids.includes(id)));

  const decide = useMutation({
    mutationFn: (outcome: "approved" | "changes_requested") =>
      api<{ outcome: string; seq: number; decidedAt: string; decidedBy: string }>(`/api/portal/clients/${acct.accountId}/deliverables/${d.id}/decisions`, {
        method: "POST",
        json: { requestId: rid.current, expectedRevision: d.revision, versionId: v.id, outcome, note, pinIds: outcome === "changes_requested" ? pinIds : [] },
      }),
    onSuccess: (r) => {
      rid.current = newRequestId();
      setReceipt(r);
      setMode(null);
      qc.invalidateQueries({ queryKey });
      qc.invalidateQueries({ queryKey: ["inbox", acct.accountId] });
      qc.invalidateQueries({ queryKey: ["reviews", acct.accountId] });
    },
    onError: (e) => {
      const ext = e instanceof ApiClientError ? (e.extra as { activeVersionId?: string }) : undefined;
      setError({ msg: errMsg(e), activeVersionId: ext?.activeVersionId });
      if (e instanceof ApiClientError && e.status === 409) qc.invalidateQueries({ queryKey });
    },
  });

  if (receipt || v.decision) {
    const r = receipt ?? { outcome: v.decision!.outcome, seq: v.seq, decidedAt: v.decision!.decided_at, decidedBy: v.decision!.decided_by };
    return (
      <Success>
        <strong>{r.outcome === "approved" ? `V${r.seq} approved` : `Changes requested on V${r.seq}`}</strong>
        <div className="small">Decision receipt · {r.decidedBy} · <When at={r.decidedAt} tz={acct.timezone} /></div>
        {v.decision?.note && <div className="small" style={{ marginTop: 6 }}>“{v.decision.note}”</div>}
        <div className="small muted" style={{ marginTop: 6 }}>{r.outcome === "approved" ? "The agency has been notified." : "The agency will prepare a new version."}</div>
      </Success>
    );
  }
  if (!canDecide) {
    return (
      <div className="card small">
        {v.status === "in_review" ? (
          <>Awaiting review by <strong>{v.reviewer_name ?? "the named approver"}</strong>{v.review_due_at && <> · due <When at={v.review_due_at} tz={acct.timezone} /></>}. You can still comment.</>
        ) : v.status === "superseded" ? (
          <>A newer version replaced this one. {d.active_version_id && <button className="btn sm" onClick={() => onOpenVersion(d.active_version_id!)}>Open latest</button>}</>
        ) : (
          <>{VERSION_LABEL[v.status]}.</>
        )}
      </div>
    );
  }
  return (
    <section className="card stack" aria-labelledby="dec-h">
      <h2 id="dec-h" style={{ margin: 0 }}>Your decision on V{v.seq}</h2>
      {v.review_due_at && <div className="small muted">Due <When at={v.review_due_at} tz={acct.timezone} /></div>}
      {error && (
        <div className="alert error" role="alert">
          <div className="stack" style={{ gap: 6 }}>
            <span>{error.msg}</span>
            {error.activeVersionId && <div><button className="btn sm" onClick={() => onOpenVersion(error.activeVersionId!)}>Open the latest version</button></div>}
          </div>
        </div>
      )}
      {mode === "changes" ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); decide.mutate("changes_requested"); }}>
          <label className="field"><span className="label">What needs to change? (one consolidated note)</span>
            <textarea className="input" required value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
          </label>
          {v.pins.length > 0 && (
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="label">Include pinned comments</legend>
              {v.pins.map((p) => (
                <label key={p.id} className="small"><input type="checkbox" checked={pinIds.includes(p.id)} onChange={(e) => setPinIds(e.target.checked ? [...pinIds, p.id] : pinIds.filter((x) => x !== p.id))} /> {p.number}. {p.body}</label>
              ))}
            </fieldset>
          )}
          <p className="small muted">This counts as one revision round.</p>
          <div className="row">
            <button className="btn primary" disabled={decide.isPending || !note.trim()}>{decide.isPending ? "Sending…" : "Send change request"}</button>
            <button type="button" className="btn ghost" onClick={() => setMode(null)}>Back</button>
          </div>
        </form>
      ) : mode === "approve" ? (
        <div className="stack">
          <p style={{ margin: 0 }}>You&apos;re approving exactly <strong>V{v.seq}</strong> ({v.slides.length} file{v.slides.length > 1 ? "s" : ""}) as shown.</p>
          <div className="row">
            <button className="btn primary" disabled={decide.isPending} onClick={() => decide.mutate("approved")}>{decide.isPending ? "Approving…" : `Confirm approval of V${v.seq}`}</button>
            <button className="btn ghost" onClick={() => setMode(null)}>Back</button>
          </div>
        </div>
      ) : (
        <div className="row">
          <button className="btn primary" onClick={() => { setError(null); setMode("approve"); }}>Approve V{v.seq}</button>
          <button className="btn" onClick={() => { setError(null); setMode("changes"); }}>Request changes</button>
        </div>
      )}
      <Link className="small" href={`/w/${acct.accountId}/help`}>How reviews work</Link>
    </section>
  );
}
