"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { entryLabel, VersionViewer, type ViewerEntry } from "@/components/VersionViewer";
import { api, ApiClientError, errMsg, newRequestId } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { ErrorState, Loading, PageHead, Success, VERSION_LABEL, When } from "@/components/ui";
import { ThreadView } from "@/components/ThreadView";

import { PinViewer } from "@/components/PinViewer";
import type { Version, Slide, Pin } from "@/components/ReviewTypes";
type Deliverable = { id: string; title: string; category: string; project_name: string; revision: number; rounds: number; active_version_id: string | null; released_version_id: string | null; canDecide: boolean; versions: Version[]; demoViewer?: boolean };

export default function ReviewPage() {
  const acct = useAccount();
  const { deliverableId } = useParams<{ deliverableId: string }>();
  const sp = useSearchParams();
  const qc = useQueryClient();
  const key = ["deliverable", acct.accountId, deliverableId];
  const q = useQuery({ queryKey: key, queryFn: () => api<Deliverable>(`/api/portal/clients/${acct.accountId}/deliverables/${deliverableId}`), refetchInterval: 15_000 });
  const d = q.data;
  const requested = sp.get("version");
  const versionId = d?.demoViewer && (requested === "demo-3" || requested === "demo-2") ? "preview-2" : requested ?? d?.active_version_id ?? d?.versions.at(-1)?.id;
  const v = d?.versions.find((x) => x.id === versionId) ?? d?.versions.at(-1);
  const entries: ViewerEntry[] = d?.demoViewer && v ? [
    { ...v, exampleTitle: "First version" },
    { id: "preview-2", draft: "V2", slides: v.slides, pins: [], change_note: "Approved Version" },
  ] : d?.versions ?? [];
  const demoFile = d?.demoViewer ? v?.slides[0]?.file_id : undefined;
  const imagePath = (id: string) => `/api/portal/clients/${acct.accountId}/files/${id}/download?inline=1`;
  const path = demoFile ? imagePath(demoFile) : "";
  // Keep one guarded read in memory only while this review is open.
  const [preview, setPreview] = useState<{ path: string; src: string }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let src = "";
    fetch(path, { signal: controller.signal, priority: "high" }).then(async response => {
      if (!response.ok) throw new Error("Preview unavailable");
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      src = URL.createObjectURL(blob);
      setPreview({ path, src });
    }).catch(() => {
      if (!controller.signal.aborted) setPreview({ path, src: path });
    });
    return () => { controller.abort(); if (src) URL.revokeObjectURL(src); };
  }, [path]);
  const active = entries.find(entry => entry.id === versionId) ?? v;
  const [slidePick, setSlideNo] = useState<{version: string; slide: number} | null>(null);
  const [compareWith, setCompareWith] = useState<string | null>(null);

  const selectedPin = sp.get("pin");
  const fileUrl = (id: string) => id === demoFile && preview?.path === path ? preview.src : imagePath(id);
  const setVersion = (id:string) => {
    if (id === active?.id) return;
    setCompareWith(null);
    window.history.pushState(null, "", `/w/${acct.accountId}/approvals/${deliverableId}?version=${id}`);
  };
  const setSelectedPin = (id:string|null) => {
    const url=new URL(location.href);
    if (id) url.searchParams.set("pin",id); else url.searchParams.delete("pin");
    if(v) url.searchParams.set("version",v.id);
    window.history.replaceState(null,"",url);
  };
  const chooseSlide = (n:number) => { if (v) setSlideNo({version: v.id, slide: n});setSelectedPin(null); };
  const slideNo = v?.pins.find(p=>p.id===selectedPin)?.slide_no ?? (slidePick?.version === v?.id ? slidePick?.slide : null) ?? 1;

  if (q.isLoading) return <Loading lines={8} />;
  if (q.isError || !d || !v || !active) return <ErrorState error={q.error ?? new ApiClientError(404, "not_found", "")} onRetry={() => q.refetch()} homeHref={`/w/${acct.accountId}/overview`} />;

  const slide = v.slides.find((s) => s.slide_no === slideNo) ?? v.slides[0];
  const other = entries.find(x => x.id === compareWith && x.id !== active.id);
  const demo = "draft" in active;
  const comment = (entry: ViewerEntry) => {
    if (!d.demoViewer) return null;
    const text = entry.id === v.id ? "Could we give the headline a little more space above the product?"
      : entry.id === "preview-2" ? "The spacing looks good on mobile. Happy with this version." : null;
    return text && <p className="small"><strong>Sample comment</strong> · {text}</p>;
  };
  const canDecideThis = d.canDecide && v.assignedToMe && v.status === "in_review" && d.active_version_id === v.id;

  return (
    <>
      <Link className="btn ghost sm" href={`/w/${acct.accountId}/approvals${v.status === "in_review" ? "" : "?tab=history"}`}><ArrowLeft size={16} aria-hidden /> Approval Studio</Link>
      <PageHead eyebrow={`${d.project_name} · ${d.category}`} title={d.title}>
        {demo ? <span className="badge">{active.draft} · Preview only</span> : <>
        <span className="badge">V{v.seq}</span>
        <span className={`badge ${v.status === "approved" ? "green" : v.status === "in_review" ? "pink" : v.status === "changes_requested" ? "warn" : ""}`}>{VERSION_LABEL[v.status]}</span>
        <span className="badge">{d.rounds} revision round{d.rounds === 1 ? "" : "s"}</span>
        </>}
      </PageHead>

      <VersionViewer versions={entries} active={active} timezone={acct.timezone} onOpen={setVersion} onCompare={setCompareWith}>
          {path && preview?.path !== path ? <Loading /> : other ? (
            <div className="grid cols-2">
              {entries.filter(x => x === active || x === other).map((x) => (
                <div key={x.id} className="card">
                  <div className="spread"><strong>{entryLabel(x)}</strong><span className="small muted">{"draft" in x ? "Preview" : <When at={x.published_at ?? x.created_at} tz={acct.timezone} />}</span></div>
                  <Viewer slide={x.slides.find((s) => s.slide_no === slideNo) ?? x.slides[0]} pins={x.pins} url={fileUrl} interactive={false} />
                  <p className="small muted">{"draft" in x ? x.change_note : x.exampleTitle || x.change_note || "No change note."}</p>{comment(x)}
                </div>
              ))}
              <div className="row" style={{ gridColumn: "1/-1" }}>{!demo && v.slides.length > 1 && v.slides.map(s=><button key={s.slide_no} className="btn sm" aria-pressed={slide.slide_no===s.slide_no} onClick={()=>chooseSlide(s.slide_no)}>Slide {s.slide_no}</button>)}<button className="btn sm" onClick={() => setCompareWith(null)}>Close comparison</button></div>
            </div>
          ) : demo ? (
            <Viewer slide={active.slides[0]} pins={[]} url={fileUrl} interactive={false} />
          ) : (
            <PinViewer key={v.id} version={v} choose={chooseSlide} slide={slide} url={fileUrl} selectedPin={selectedPin} onSelectPin={setSelectedPin} onPinned={() => qc.invalidateQueries({ queryKey: key })} />
          )}
        {!other && comment(active)}
        {demo ? <div className="spread">
          <span className="small muted">This preview uses the V1 image. Approval status is unchanged.</span>
          <button type="button" className="btn sm" onClick={() => setVersion(v.id)}>Return to V{v.seq}</button>
        </div> : <div className="studio-decision">
          <DecisionPanel key={v.id} d={d} v={v} canDecide={canDecideThis} queryKey={key} onOpenVersion={setVersion} />
          {v.thread_id && (
            <section className="card" aria-labelledby="gen-h">
              <h2 id="gen-h">General comments</h2>
              <ThreadView threadId={v.thread_id} compact />
            </section>
          )}
        </div>}
      </VersionViewer>
    </>
  );
}

function Viewer({ slide, pins, url, interactive }: { slide: Slide; pins: Pin[]; url: (id: string) => string; interactive: boolean }) {
  if (!slide) return null;
  return (
    <div className="studio-compare-media">
      {slide.mime.startsWith("image/") ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url(slide.file_id)} alt={`Slide ${slide.slide_no}`} />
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

  // Someone else can decide while this form is open. Keep the typed note and say what happened, instead of
  // replacing the form with their decision.
  const writing = mode === "changes" && !!note.trim();
  const held = !receipt && mode !== null && (!!v.decision || !canDecide) && (!!error || writing);
  const release = <button type="button" className="btn" onClick={() => { setError(null); setMode(null); }}>{v.decision ? "Show the decision" : "Close"}</button>;

  if (receipt || (v.decision && !held)) {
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
  if (!canDecide && !held) {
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
      {(error || held) && (
        <div className="alert error" role="alert">
          <div className="stack" style={{ gap: 6 }}>
            <span>{error?.msg ?? `V${v.seq} is no longer open for your decision.`}</span>
            {held && writing && <span>Your note wasn&apos;t sent. Copy it if you want to post it as a comment.</span>}
            {error?.activeVersionId && <div><button className="btn sm" onClick={() => onOpenVersion(error!.activeVersionId!)}>Open the latest version</button></div>}
          </div>
        </div>
      )}
      {mode === "changes" ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!held) decide.mutate("changes_requested"); }}>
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
          {!held && <p className="small muted">This counts as one revision round.</p>}
          {held ? <div className="row">{release}</div> : <div className="row">
            <button className="btn primary" disabled={decide.isPending || !note.trim()}>{decide.isPending ? "Sending…" : "Send change request"}</button>
            <button type="button" className="btn ghost" onClick={() => setMode(null)}>Back</button>
          </div>}
        </form>
      ) : mode === "approve" ? (
        <div className="stack">
          <p style={{ margin: 0 }}>You&apos;re approving exactly <strong>V{v.seq}</strong> ({v.slides.length} file{v.slides.length > 1 ? "s" : ""}) as shown.</p>
          {held ? <div className="row">{release}</div> : <div className="row">
            <button className="btn primary" disabled={decide.isPending} onClick={() => decide.mutate("approved")}>{decide.isPending ? "Approving…" : `Confirm approval of V${v.seq}`}</button>
            <button className="btn ghost" onClick={() => setMode(null)}>Back</button>
          </div>}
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
