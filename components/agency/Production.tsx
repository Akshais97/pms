"use client";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, CheckCircle2, ExternalLink, FileText, Image as ImageIcon, Plus, RotateCcw, Send } from "lucide-react";
import { api, ApiClientError, errMsg, newRequestId, uploadFile } from "@/lib/client/api";
import { agencyData } from "@/lib/client/agency-data";
import { CATEGORIES, LANES, typeName, type Lane } from "@/lib/shared/agency";
import type { Reply } from "@/lib/shared/json";
import { zonedDayAt, zonedToIso } from "@/lib/shared/zoned";
import type { board, creative } from "@/lib/server/services/agency/production";
import { SortableLists, type Order } from "@/components/lists/SortableLists";
import { VersionQuality, type QualityVersion } from "@/components/quality/VersionQuality";
import { ErrorState, Loading, VERSION_LABEL, When } from "@/components/ui";
import { AsClient, useAgency } from "./AgencyShell";
import { Cover } from "./pictures";
import { AgencyHead, DateTime, Drawer, Due, Field, local, NoClients, PersonSelect, Problem, Seg, Sure, toHours, toMinutes, useClient, useDraft, useParams, useSave, Who } from "./ui";

type Board = Reply<typeof board>;
type Item = Board["items"][number];
type Detail = Reply<typeof creative>;
const laneName = (l: Lane) => (l === "approved" ? "Approved" : LANES.find((x) => x.id === l)!.title);

export function Production() {
  const { clients, user, say } = useAgency();
  const { client } = useClient();
  const [sp, set] = useParams();
  const qc = useQueryClient();
  const { queryKey: key, url } = agencyData.production(client?.accountId);
  const q = useQuery({ queryKey: key, queryFn: () => api<Board>(url), refetchInterval: 30_000 });
  const [adding, setAdding] = useState(false);
  /** Where a card was just dropped, until the server confirms it. */
  const [moved, setMoved] = useState<Order | null>(null);
  const saving = useRef(false);
  const owner = sp.get("owner") ?? "", project = sp.get("project") ?? "", late = sp.get("late") === "1";
  const view = sp.get("view") === "quality" ? "quality" : sp.get("view") === "list" ? "list" : "board";
  const items = useMemo(() => (q.data?.items ?? []).filter((i) => (!owner || (owner === "none" ? !i.ownerId : i.ownerId === owner || (i.review?.reviewerId === owner && !i.review.outcome))) && (!project || i.projectId === project) && (!late || i.overdue)), [q.data, owner, project, late]);
  const byId = useMemo(() => Object.fromEntries((q.data?.items ?? []).map((i) => [i.id, i])), [q.data]);
  const order: Order = useMemo(() => Object.fromEntries(LANES.map((l) => [l.id, items.filter((i) => i.lane === l.id).map((i) => i.id)])), [items]);
  const people = useMemo(() => [...new Map(Object.values(q.data?.people ?? {}).flat().map((p) => [p.id, p])).values()].sort((a, b) => a.name.localeCompare(b.name)), [q.data]);
  const projects = (q.data?.projects ?? []).filter((p) => !client || p.account_id === client.accountId);
  const filtered = !!(owner || project || late);
  const open = (id: string) => set({ creative: id }, true);

  async function move(next: Order, id: string) {
    if (saving.current) return;
    const to = Object.keys(next).find((l) => next[l].includes(id))!;
    const at = next[to].indexOf(id);
    // These steps are decisions, so they happen in the card, not by dropping it.
    if (to !== byId[id].lane && ["quality", "client"].includes(to)) { say(to === "quality" ? "A brand manager checks it first. Do that in the card." : "Check the quality and release it from the card.", "error"); return open(id); }
    saving.current = true;
    setMoved(next);
    try {
      await api(`/api/portal/agency/production/${id}`, { method: "POST", json: { requestId: newRequestId(), action: "move", to, after: next[to][at - 1] ?? null, before: next[to][at + 1] ?? null } });
      if (to !== byId[id].lane) say(to === "internal" ? "Sent for brand review." : `Moved to ${laneName(to as Lane)}.`);
    } catch (e) {
      say(errMsg(e), "error");
      if (e instanceof ApiClientError && e.status === 409) open(id);
    }
    await qc.invalidateQueries({ queryKey: ["agency"] });
    setMoved(null);
    saving.current = false;
  }

  const selected = sp.get("creative");
  const checks = items.filter(i => i.lane === "quality" || i.lane === "internal");
  const visible = view === "quality" ? checks : items;
  return (
    <>
      <AgencyHead title={view === "quality" ? "Quality Check" : "Production"} eyebrow={view === "quality" ? "Approvals" : "Projects"}><button className="btn primary" disabled={!q.data?.clients.length} onClick={() => setAdding(true)}><Plus size={16} aria-hidden /> New creative</button></AgencyHead>
      {!clients.length ? <NoClients /> : (
        <div className="ag-stack">
          <div className="ag-bar">
            <Seg label="Production view" value={view} onChange={v => set({ view: v === "board" ? null : v })}
              options={[{ id: "board", label: "Board" }, { id: "list", label: "List" }, { id: "quality", label: "Checks", count: q.data ? checks.length : undefined }]} />
            {q.data && !!q.data.items.length && <>
            <label className="ag-filter"><span>Owner</span><select value={owner} onChange={(e) => set({ owner: e.target.value || null })}><option value="">Anyone</option><option value={user.id}>Me</option><option value="none">Nobody yet</option>{people.filter((p) => p.id !== user.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label className="ag-filter"><span>Project</span><select value={project} onChange={(e) => set({ project: e.target.value || null })}><option value="">All projects</option>{projects.map((p) => <option key={p.id} value={p.id}>{!client && clients.length > 1 ? `${q.data?.clients.find((c) => c.id === p.account_id)?.name}: ` : ""}{p.name}</option>)}</select></label>
            <button type="button" className="ag-toggle" aria-pressed={late} onClick={() => set({ late: late ? null : "1" })}>Overdue only</button>
            {filtered && <button type="button" className="btn sm ghost" onClick={() => set({ owner: null, project: null, late: null })}>Clear filters</button>}
            </>}
          </div>
          {q.isLoading && <Loading lines={6} />}
          {q.isError && !q.data && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {q.data && view === "quality" && !q.data.items.length && <div className="empty">No creative is waiting for brand review or release checks.</div>}
          {view !== "quality" && q.data && !q.data.items.length && !q.data.approved.length && <div className="empty">Nothing in production{client ? ` for ${client.accountName}` : ""} yet.<div style={{ marginTop: 12 }}><button className="btn sm" onClick={() => setAdding(true)}>Add the first creative</button></div></div>}
          {q.data && !!q.data.items.length && (
            <>
              {!visible.length && <div className="empty">{view === "quality" && !filtered ? "No creative is waiting for brand review or release checks." : "Nothing matches these filters."}</div>}
              {view !== "board" && !!visible.length && <ul className="ag-panel ag-production-list">
                {visible.map(i => <li key={i.id}>
                  <button type="button" data-hand-link onClick={() => open(i.id)} aria-label={`Open ${i.title}`}>
                    <span><strong>{i.title}</strong><span className="ag-meta">{!client && <b>{i.client}</b>}{i.project} · {typeName(i.category)}{i.version && <> · V{i.version.seq}</>}</span></span>
                    <span className="ag-stage">{laneName(i.lane)}</span>
                    <Who name={i.lane === "internal" ? i.review?.reviewer ?? "Brand manager" : i.lane === "client" ? i.version?.reviewer : i.owner} />
                    <span><Due at={i.due} now={q.data!.asOf} tz={q.data!.clients.find(c => c.id === i.accountId)?.timezone} /></span>
                  </button>
                </li>)}
              </ul>}
              {view === "board" && items.length > 0 && <div className="ag-board"><SortableLists lists={LANES.map((l) => ({ ...l }))} order={moved ?? order} items={byId} name={(i: Item) => i?.title ?? ""} empty="Nothing here" onChange={(n, id) => void move(n, id)} render={(i: Item) => (i ? <CardFace i={i} data={q.data!} many={!client && clients.length > 1} open={() => open(i.id)} /> : null)} /></div>}
            </>
          )}
          {view !== "quality" && q.data && q.data.approved.length > 0 && (
            <details className="ag-panel ag-more">
              <summary><h2>Approved in the last 30 days<span className="ag-n">{q.data.approved.length}</span></h2></summary>
              <ul className="ag-cards ag-cards-wide">{q.data.approved.map((i) => <li key={i.id}><button type="button" className="ag-card" onClick={() => open(i.id)}><strong>{i.title}</strong><span className="ag-meta">{!client && <b>{i.client}</b>}{i.project}</span><span className="ag-card-foot"><span>V{i.version?.seq} approved <When at={i.decidedAt} dateOnly /></span></span></button></li>)}</ul>
            </details>
          )}
        </div>
      )}
      {selected && <CreativePanel key={selected} id={selected} data={q.data} onClose={() => set({ creative: null })} />}
      {adding && q.data && <NewCreative data={q.data} clientId={client?.accountId} projectId={project} onClose={(id) => { setAdding(false); if (id) open(id); }} />}
    </>
  );
}

function CardFace({ i, data, many, open }: { i: Item; data: Board; many: boolean; open: () => void }) {
  const tz = data.clients.find((c) => c.id === i.accountId)?.timezone;
  const with_ = i.lane === "internal" ? i.review?.reviewer ?? "Any brand manager" : i.lane === "client" ? i.version?.reviewer : i.owner;
  return (
    <button type="button" className="ag-face-card" onClick={open} aria-label={`Open ${i.title}`}>
      {i.cover && <Cover key={i.cover} src={`/api/portal/clients/${i.accountId}/files/${i.cover}/download?inline=1`} />}
      <strong>{i.title}</strong>
      <span className="ag-meta">{many && <b>{i.client}</b>}<span>{typeName(i.category)}{i.version ? ` · V${i.version.seq}` : ""}</span></span>
      {i.revising && <span className="badge warn"><RotateCcw size={11} aria-hidden /> Client changes</span>}
      {i.review?.outcome === "changes_requested" && i.lane === "making" && <span className="badge warn">Sent back</span>}
      <span className="ag-card-foot"><Who name={with_} /><span className={i.overdue ? "" : "muted"}>{i.due ? <Due at={i.due} now={data.asOf} tz={tz} /> : null}</span></span>
    </button>
  );
}

function NewCreative({ data, clientId, projectId, onClose }: { data: Board; clientId?: string; projectId: string; onClose: (id?: string) => void }) {
  const { save, busy, error, fields } = useSave();
  const start = data.projects.find((p) => p.id === projectId);
  const [f, setF] = useState({ client: start?.account_id ?? clientId ?? (data.clients.length === 1 ? data.clients[0].id : ""), project: start?.id ?? "", title: "", category: "posts", task: "", owner: "", due: "", hours: "" });
  const c = data.clients.find((x) => x.id === f.client);
  const projects = data.projects.filter((p) => p.account_id === f.client);
  return (
    <Drawer title="New creative" eyebrow="Starts in To make. The client sees it once a version is released" onClose={() => onClose()}>
      <form className="ag-form" onSubmit={async (e) => {
        e.preventDefault();
        const r = await save<{ id: string }>(`/api/portal/clients/${f.client}/deliverables`, "POST", { projectId: f.project, title: f.title, category: f.category, taskId: f.task || undefined, ownerUserId: f.owner || null, internalDue: f.due ? zonedToIso(f.due, c!.timezone) : null, estimatedMinutes: toMinutes(f.hours) }, "Creative added.");
        if (r) onClose(r.id);
      }}>
        <Field label="Client"><select className="input" required value={f.client} onChange={(e) => setF({ ...f, client: e.target.value, project: "", task: "", owner: "" })}><option value="">Choose a client</option>{data.clients.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="Project" hint={f.client && !projects.length ? <Link href={`/w/${f.client}/projects`}>Create a project first</Link> : undefined} error={fields.projectId}><select className="input" required disabled={!f.client} value={f.project} onChange={(e) => setF({ ...f, project: e.target.value, task: "" })}><option value="">Choose a project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Name" error={fields.title}><input className="input" required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <div className="ag-cols">
          <Field label="Type"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATEGORIES.map((x) => <option key={x} value={x}>{typeName(x)}</option>)}</select></Field>
          <Field label="Part of task (optional)"><select className="input" disabled={!f.project} value={f.task} onChange={(e) => setF({ ...f, task: e.target.value })}><option value="">No task</option>{data.tasks.filter((t) => t.project_id === f.project).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>
          <Field label="Owner" error={fields.ownerUserId}><PersonSelect people={data.people[f.client] ?? []} value={f.owner} onChange={(owner) => setF({ ...f, owner })} disabled={!f.client} /></Field>
          <Field label="Estimated hours"><input className="input" type="number" min={0} step={0.25} value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></Field>
        </div>
        <Field label="Internal due date" hint={`Only the agency sees this.${c ? ` ${c.timezone}` : ""}`} error={fields.internalDue}><DateTime tz={c?.timezone ?? ""} value={f.due} onChange={(due) => setF({ ...f, due })} /></Field>
        <Problem text={error} />
        <div className="ag-actions"><button className="btn primary" disabled={busy}>{busy ? "Adding…" : "Add creative"}</button><button type="button" className="btn" onClick={() => onClose()}>Cancel</button></div>
      </form>
    </Drawer>
  );
}

function CreativePanel({ id, data, onClose }: { id: string; data?: Board; onClose: () => void }) {
  const q = useQuery({ queryKey: ["agency", "creative", id], queryFn: () => api<Detail>(`/api/portal/agency/production/${id}`) });
  const d = q.data;
  return (
    <Drawer wide title={d?.title ?? "Creative"} eyebrow={d ? `${d.client} · ${d.project_name}` : undefined} badge={d && <span className={`badge ${d.lane === "approved" ? "green" : d.lane === "client" ? "client" : "agency"}`}>{laneName(d.lane)}</span>} onClose={onClose}>
      {q.isLoading && <Loading lines={5} />}
      {q.isError && !d && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {d && <AsClient id={d.clientId}><CreativeBody d={d} data={data} onClose={onClose} /></AsClient>}
    </Drawer>
  );
}

const STEPS: { id: Lane; label: string }[] = [{ id: "making", label: "Make" }, { id: "internal", label: "Brand review" }, { id: "quality", label: "Quality & release" }, { id: "client", label: "Client" }];
function CreativeBody({ d, data, onClose }: { d: Detail; data?: Board; onClose: () => void }) {
  const qc = useQueryClient();
  const latest = d.versions.at(-1);
  const people = data?.people[d.clientId] ?? [];
  const steps = d.policy.internalReview ? STEPS : STEPS.filter((s) => s.id !== "internal");
  const at = d.lane === "approved" ? steps.length : d.lane === "queued" ? 0 : steps.findIndex((s) => s.id === d.lane);
  const review = d.reviews.find((r) => r.version_id === latest?.id && r.outcome !== "withdrawn");
  const sentBack = review?.outcome === "changes_requested";
  const decision = latest?.decision as { outcome: string; note: string; decided_at: string; decided_by: string; pin_ids: string[] } | null | undefined;
  const ready = latest?.status === "draft" && !sentBack && (!review || review.outcome === null);
  return (
    <div className="ag-stack">
      <ol className="ag-steps" aria-label="Progress">{steps.map((s, n) => <li key={s.id} data-state={n < at ? "done" : n === at ? "now" : "next"} aria-current={n === at ? "step" : undefined}>{n < at && <CheckCircle2 size={14} aria-hidden />}{s.label}</li>)}</ol>
      {!d.published && <div className="alert warn small">The client can’t see this project yet, so nothing can be released. <Link href={`/agency/clients?client=${d.clientId}&tab=sharing`}>Share the project</Link></div>}
      {latest && <Artwork d={d} />}
      {decision?.outcome === "changes_requested" && latest?.status === "changes_requested" && (
        <div className="ag-block ag-key"><h3>{decision.decided_by} asked for changes</h3>{decision.note && <blockquote>{decision.note}</blockquote>}<p className="ag-meta">{decision.pin_ids.length ? `${decision.pin_ids.length} pinned comments. ` : ""}{d.revision_due_at && <>Send the revision by <Due at={d.revision_due_at} now={d.asOf} tz={d.timezone} />.</>}</p><Link className="btn sm" href={`/w/${d.clientId}/approvals/${d.id}?version=${latest.id}`}>Open the comments<ExternalLink size={13} aria-hidden /></Link></div>
      )}
      {sentBack && latest?.status === "draft" && <div className="ag-block ag-key"><h3>Brand review asked for changes</h3><blockquote>{review!.note}</blockquote><p className="ag-meta">{review!.decided_by} · <When at={review!.decided_at} tz={d.timezone} /></p></div>}
      {ready && d.policy.internalReview && !review && <AskReview d={d} people={people} />}
      {ready && review && <Decide d={d} review={review} />}
      {latest?.status === "draft" && d.lane === "quality" && <div className="ag-block ag-key"><VersionQuality key={latest.id} title={d.title} version={latest as unknown as QualityVersion} onSigned={() => void qc.invalidateQueries({ queryKey: ["agency"] })} />{!d.isPM && <p className="ag-meta">A project manager signs this off.</p>}</div>}
      {latest?.status === "qa_passed" && <Release d={d} seq={latest.seq} versionId={latest.id} />}
      {latest?.status === "in_review" && <WithClient d={d} />}
      {latest?.status === "approved" && <div className="alert ok"><CheckCircle2 size={18} aria-hidden /><div>{decision?.decided_by} approved V{latest.seq} on <When at={decision?.decided_at} tz={d.timezone} />.{d.isPM && <> <Link href={`/agency/commercial?client=${d.clientId}&deliver=1`}>Count it as delivered</Link></>}</div></div>}
      {d.lane !== "client" && d.lane !== "approved" && <NewVersion d={d} first={!latest} open={!latest || latest.status === "changes_requested" || sentBack} />}
      <Details d={d} data={data} people={people} />
      <Past d={d} />
      {d.isPM && !d.released && <Remove id={d.id} onDone={onClose} />}
    </div>
  );
}

function Artwork({ d }: { d: Detail }) {
  const v = d.versions.at(-1)!;
  const slides = v.slides as { file_id: string; filename: string; mime: string; slide_no: number }[];
  const [n, setN] = useState(0);
  const s = slides[Math.min(n, slides.length - 1)];
  if (!s) return null;
  const url = (id: string) => `/api/portal/clients/${d.clientId}/files/${id}/download?inline=1`;
  return (
    <figure className="ag-art">
      <div className="creative">
        {s.mime.startsWith("image/")
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={url(s.file_id)} alt={`${d.title}, V${v.seq}, file ${n + 1} of ${slides.length}`} />
          : <a href={url(s.file_id)} target="_blank" rel="noreferrer"><FileText size={26} aria-hidden />{s.filename}</a>}
      </div>
      {slides.length > 1 && <div className="ag-thumbs" role="group" aria-label="Files">{slides.map((x, i) => <button key={x.file_id} type="button" aria-pressed={i === n} aria-label={`File ${i + 1}`} onClick={() => setN(i)}>{x.mime.startsWith("image/")
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={url(x.file_id)} alt="" loading="lazy" /> : <FileText size={16} aria-hidden />}</button>)}</div>}
      <figcaption><div><b>V{v.seq}</b> by {v.submitted_by}{v.change_note && `: ${v.change_note}`}</div>{v.caption && <span>Caption: {v.caption}</span>}<Link href={`/w/${d.clientId}/approvals/${d.id}?version=${v.id}`}>Open in Approval Studio to pin comments<ExternalLink size={13} aria-hidden /></Link></figcaption>
    </figure>
  );
}

function NewVersion({ d, first, open }: { d: Detail; first: boolean; open: boolean }) {
  const { say } = useAgency();
  const { save, busy, error } = useSave();
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText, clear] = useDraft(`version:${d.id}`, { caption: d.versions.at(-1)?.caption ?? "", note: "" });
  const [step, setStep] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  // Files that already uploaded are kept if a later one fails, so a retry continues from there.
  const sent = useRef<{ files: File[]; ids: string[] }>({ files: [], ids: [] });
  const n = (d.versions.at(-1)?.seq ?? 0) + 1;
  async function submit() {
    setFail(null);
    if (sent.current.files !== files) sent.current = { files, ids: [] };
    try {
      for (let i = sent.current.ids.length; i < files.length; i++) { setStep(`Uploading ${i + 1} of ${files.length}…`); sent.current.ids.push(await uploadFile(d.clientId, files[i], "version")); }
      setStep("Saving…");
      if (await save(`/api/portal/clients/${d.clientId}/deliverables/${d.id}/versions`, "POST", { fileIds: sent.current.ids, caption: text.caption, changeNote: text.note })) { setFiles([]); clear({ caption: text.caption, note: "" }); say(`V${n} added.`); }
    } catch (e) { setFail(errMsg(e)); } finally { setStep(null); }
  }
  const form = (
    <form className="ag-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label className="ag-drop"><ImageIcon size={20} aria-hidden /><span>{files.length ? `${files.length} ${files.length === 1 ? "file" : "files"}: ${files.map((f) => f.name).join(", ")}` : "Choose files in slide order"}</span><small>PNG, JPG, WebP, GIF or PDF</small><input type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" disabled={!!step} onChange={(e) => setFiles(Array.from(e.target.files ?? []))} /></label>
      <Field label="Caption"><textarea className="input" rows={2} value={text.caption} onChange={(e) => setText({ ...text, caption: e.target.value })} /></Field>
      <Field label={first ? "Note (optional)" : "What changed"}><input className="input" value={text.note} onChange={(e) => setText({ ...text, note: e.target.value })} /></Field>
      <Problem text={fail ?? error} />
      <div className="ag-actions"><button className="btn primary" disabled={!files.length || !!step || busy}>{step ?? `Add V${n}`}</button></div>
    </form>
  );
  return open ? <section className="ag-block"><h3>{first ? "Add the files" : `Add V${n}`}</h3>{form}</section> : <details className="ag-more"><summary>Replace with a new version</summary>{form}</details>;
}

function AskReview({ d, people }: { d: Detail; people: Board["people"][string] }) {
  const { save, busy, error, fields } = useSave();
  const able = people.filter((p) => p.reviews && p.id !== d.preparedById);
  const [who, setWho] = useState("");
  const [due, setDue] = useState("");
  return (
    <form className="ag-block ag-key" onSubmit={(e) => { e.preventDefault(); void save(`/api/portal/agency/versions/${d.versions.at(-1)!.id}/internal-review`, "POST", { reviewerUserId: who || undefined, dueAt: due ? zonedToIso(due, d.timezone) ?? undefined : undefined }, "Sent for brand review."); }}>
      <h3>Send for brand review</h3>
      {!able.length && <div className="alert warn small">Nobody else on this client can do the brand review. <Link href={`/agency/admin?view=people&client=${d.clientId}`}>Add a brand manager</Link></div>}
      <div className="ag-cols">
        <Field label="Brand manager" error={fields.reviewerUserId}><PersonSelect people={able} value={who} none="Any brand manager" onChange={setWho} /></Field>
        <Field label="Needed by (optional)"><DateTime tz={d.timezone} value={due} onChange={setDue} /></Field>
      </div>
      <Problem text={error} />
      <div className="ag-actions"><button className="btn primary" disabled={busy || !able.length}><Send size={15} aria-hidden /> Send for review</button></div>
    </form>
  );
}

function Decide({ d, review }: { d: Detail; review: Detail["reviews"][number] }) {
  const { save, busy, error, fields } = useSave();
  const [note, setNote, clear] = useDraft(`decide:${review.id}`, "");
  const { user } = useAgency();
  const url = `/api/portal/agency/versions/${review.version_id}/internal-review`;
  const send = async (outcome: "approved" | "changes_requested" | "withdrawn", done: string) => { if (await save(url, "PUT", { outcome, note }, done)) clear(""); };
  const own = d.preparedByMe;
  const may = d.canReview && (d.isPM || !review.reviewer_user_id || review.reviewer_user_id === user.id);
  return (
    <section className="ag-block ag-key" aria-labelledby="br">
      <h3 id="br">Brand review</h3>
      <p className="ag-meta">{review.asked_by} asked {review.reviewer ?? "any brand manager"} on <When at={review.requested_at} tz={d.timezone} />{review.due_at && <>. Needed by <Due at={review.due_at} now={d.asOf} tz={d.timezone} /></>}</p>
      {may ? (
        <>
          {own && <div className="alert small">You prepared this version, so someone else checks it. You can still send it back.</div>}
          <Field label="Note for the maker" hint="Needed when you send it back" error={fields.note}><textarea className="input" maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <Problem text={error} />
          <div className="ag-actions">{!own && <button className="btn primary" disabled={busy} onClick={() => void send("approved", "Passed. Quality check is next.")}>Pass to quality check</button>}<button className="btn" disabled={busy || !note.trim()} onClick={() => void send("changes_requested", "Sent back with your note.")}>Send back</button></div>
        </>
      ) : <><p className="small">Waiting for {review.reviewer ?? "a brand manager"}.</p><Problem text={error} /></>}
      {(d.isPM || review.asked_by === user.displayName) && <button className="btn sm ghost" disabled={busy} onClick={() => void send("withdrawn", "Taken back from review.")}>Take it back</button>}
    </section>
  );
}

function Release({ d, seq, versionId }: { d: Detail; seq: number; versionId: string }) {
  const { save, busy, error, fields } = useSave();
  const [who, setWho] = useState(d.approvers.length === 1 ? d.approvers[0].id : "");
  const [due, setDue] = useState(zonedDayAt(d.timezone, 1, 18));
  if (!d.isPM) return <div className="alert small">The quality check passed. A project manager releases it to the client.</div>;
  return (
    <form className="ag-block ag-key" onSubmit={(e) => { e.preventDefault(); void save(`/api/portal/clients/${d.clientId}/versions/${versionId}/publish`, "POST", { reviewerUserId: who, reviewDueAt: zonedToIso(due, d.timezone) ?? "" }, `V${seq} released. The client was told.`); }}>
      <h3>Release V{seq} to the client</h3>
      {!d.approvers.length && <div className="alert warn small">Nobody at {d.client} can approve creatives yet. <Link href={`/agency/admin?view=people&client=${d.clientId}`}>Add an approver</Link></div>}
      <div className="ag-cols">
        <Field label="Approver" error={fields.reviewerUserId}><PersonSelect required people={d.approvers} value={who} none="Choose who approves" onChange={setWho} /></Field>
        <Field label="Decision needed by" hint={d.timezone} error={fields.reviewDueAt}><DateTime required tz={d.timezone} value={due} onChange={setDue} /></Field>
      </div>
      <Problem text={error} />
      <div className="ag-actions"><button className="btn primary" disabled={busy || !d.approvers.length || !d.published}><Send size={15} aria-hidden /> Release to client</button></div>
    </form>
  );
}

function WithClient({ d }: { d: Detail }) {
  const { save, busy, error } = useSave();
  const v = d.versions.at(-1)!;
  return <section className="ag-block"><h3>Waiting for {v.reviewer_name ?? "the client"}</h3><p className="ag-meta">Released <When at={v.published_at} tz={d.timezone} /> · decision due <Due at={v.review_due_at} now={d.asOf} tz={d.timezone} /></p><Problem text={error} /><div className="ag-actions"><button className="btn" disabled={busy} onClick={() => void save(`/api/portal/agency/production/${d.id}`, "POST", { action: "remind" }, "Reminder sent.")}><BellRing size={15} aria-hidden /> Remind them</button></div></section>;
}

function Details({ d, data, people }: { d: Detail; data?: Board; people: Board["people"][string] }) {
  const { user } = useAgency();
  const { save, busy, error, fields } = useSave();
  const from = { title: d.title, category: d.category, owner: d.owner_user_id ?? "", due: local(d.internal_due, d.timezone), hours: toHours(d.estimated_minutes), task: d.task_id ?? "" };
  const [f, setF] = useState(from);
  const changed = JSON.stringify(f) !== JSON.stringify(from);
  const url = `/api/portal/agency/production/${d.id}`;
  if (!d.isPM) return (
    <section className="ag-block"><h3>Details</h3><dl className="ag-facts"><div><dt>Owner</dt><dd><Who name={people.find((p) => p.id === d.owner_user_id)?.name} /></dd></div><div><dt>Internal due</dt><dd><Due at={d.internal_due} now={d.asOf} tz={d.timezone} /></dd></div><div><dt>Estimate</dt><dd>{d.estimated_minutes == null ? "Not estimated" : `${toHours(d.estimated_minutes)} h`}</dd></div></dl>
      <Problem text={error} />{!d.owner_user_id && <button className="btn sm" disabled={busy} onClick={() => void save(url, "PATCH", { ownerUserId: user.id }, "It’s yours.")}>I’ll take this</button>}</section>
  );
  return (
    <form className="ag-block" onSubmit={(e) => { e.preventDefault(); void save(url, "PATCH", { title: f.title, category: f.category, ownerUserId: f.owner || null, internalDue: f.due ? zonedToIso(f.due, d.timezone) : null, estimatedMinutes: toMinutes(f.hours), taskId: f.task || null }, "Saved."); }}>
      <h3>Details</h3>
      <div className="ag-cols">
        <Field label="Owner" error={fields.ownerUserId}><PersonSelect people={people} value={f.owner} onChange={(owner) => setF({ ...f, owner })} /></Field>
        <Field label="Internal due date" hint="Never shown to the client"><DateTime tz={d.timezone} value={f.due} onChange={(due) => setF({ ...f, due })} /></Field>
        <Field label="Estimated hours"><input className="input" type="number" min={0} step={0.25} value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></Field>
        <Field label="Type"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{[...new Set([...CATEGORIES, d.category])].map((x) => <option key={x} value={x}>{typeName(x)}</option>)}</select></Field>
        <Field label="Name" error={fields.title}><input className="input" required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Part of task"><select className="input" value={f.task} onChange={(e) => setF({ ...f, task: e.target.value })}><option value="">No task</option>{(data?.tasks ?? []).filter((t) => t.project_id === d.project_id).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>
      </div>
      <Problem text={error} />
      {changed && <div className="ag-actions"><button className="btn primary" disabled={busy}>Save details</button><button type="button" className="btn" onClick={() => setF(from)}>Undo</button></div>}
    </form>
  );
}

function Past({ d }: { d: Detail }) {
  const rows = [...d.versions].reverse();
  if (rows.length < 1) return null;
  return (
    <details className="ag-more"><summary>Versions and reviews</summary>
      <ul className="ag-log">{rows.map((v) => (
        <li key={v.id}><span>V{v.seq} · {VERSION_LABEL[v.status]} · {v.submitted_by}</span><When at={v.created_at} tz={d.timezone} />
          {d.reviews.filter((r) => r.version_id === v.id && r.outcome).map((r) => <p key={r.id}>Brand review: {r.outcome === "approved" ? "approved" : r.outcome === "withdrawn" ? "taken back" : "sent back"} by {r.decided_by}{r.note && `. ${r.note}`}</p>)}
          {v.decision && <p>Client: {(v.decision as { outcome: string }).outcome === "approved" ? "approved" : "asked for changes"}{(v.decision as { note: string }).note && `. ${(v.decision as { note: string }).note}`}</p>}
        </li>))}</ul>
    </details>
  );
}
function Remove({ id, onDone }: { id: string; onDone: () => void }) {
  const { save, busy, error } = useSave();
  return <div><Problem text={error} /><Sure className="btn sm danger" ask="Take it off the board?" yes="Remove" busy={busy} onYes={async () => { if (await save(`/api/portal/agency/production/${id}`, "POST", { action: "archive" }, "Removed from production.")) onDone(); }}>Remove from production</Sure></div>;
}
