"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { inPage } from "@/lib/client/in-page";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { api, errMsg, newRequestId } from "@/lib/client/api";
import { isoToZoned, zonedToIso } from "@/lib/shared/zoned";
import { useAccount } from "@/components/Shell";
import { Empty, ErrorState, Loading, PageHead, When } from "@/components/ui";

type Post = { id: string; title: string; category: string; campaign?: string | null; note?: string | null; channel: string; format: string | null; at: string; localDate: string; project: string; state: string; version: number | null; versionPinned: boolean;
  wentLiveAt: string | null; wentLiveBy: string | null; postUrl: string | null; revision: number; link: string };
type Data = { asOf: string; canSchedule: boolean; channels: string[]; campaigns: string[]; scheduled: Post[]; unscheduled: (Omit<Post, "at" | "localDate"> & { at: null })[] };
type Form = { at: string; channel: string; format: string; campaign: string; note: string; versionId: string };

const STATE: Record<string, [string, string]> = {
  live: ["Live", "green"], awaiting_confirmation: ["Time passed · not confirmed", "warn"], approved: ["Approved", "green"], in_review: ["In review", "warn"], changes: ["Changes requested", "red"], in_production: ["In production", "agency"], planned: ["Planned", ""],
};
const FORMATS = ["Static post", "Carousel", "Reel", "Story", "Video", "Banner", "Email"];
const CHANNELS = ["Instagram", "Instagram Story", "Instagram Reel", "Facebook", "Pinterest", "YouTube Shorts", "YouTube", "Website", "Email", "Google Ads", "Meta Ads"];

export default function CampaignsPage() {
  const acct = useAccount();
  const sp = useSearchParams();
  const qc = useQueryClient();
  const requested = sp.get("month");
  const validMonth = (value?: string | null): value is string => !!value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  const month = validMonth(requested) ? requested : validMonth(acct.campaignMonth) ? acct.campaignMonth
    : new Intl.DateTimeFormat("sv-SE", { timeZone: acct.timezone }).format(new Date()).slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const from = new Date(Date.UTC(y, m - 1, 1) - 7 * 86400000);
  const to = new Date(Date.UTC(y, m, 1) + 7 * 86400000);
  const filters = { channel: sp.get("channel") ?? "", campaign: sp.get("campaign") ?? "", state: sp.get("state") ?? "" };
  const key = ["campaigns", acct.accountId, month, filters];
  const qs = new URLSearchParams({ from: from.toISOString(), to: to.toISOString(), ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) });
  const q = useQuery({ queryKey: key, queryFn: () => api<Data>(`/api/portal/clients/${acct.accountId}/campaigns?${qs}`) });
  const setFilter = (k: string, v: string) => { const p = new URLSearchParams(sp.toString()); if (v) p.set(k, v); else p.delete(k); inPage.replace(`/w/${acct.accountId}/campaigns?${p}`); };
  const shift = (d: number) => {
    const n = new Date(Date.UTC(y, m - 1 + d, 1));
    const p = new URLSearchParams(sp.toString());
    p.set("month", `${n.getUTCFullYear()}-${String(n.getUTCMonth() + 1).padStart(2, "0")}`);
    inPage.replace(`/w/${acct.accountId}/campaigns?${p}`);
  };
  const startDow = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = Array.from({ length: Math.ceil((startDow + days) / 7) * 7 }, (_, i) => i - startDow + 1);
  const byDay = new Map<string, Post[]>();
  // The API range includes days either side of midnight in the account zone.
  const scheduled = (q.data?.scheduled ?? []).filter(p => p.localDate.startsWith(month + "-"));
  const counts = new Map<string, number>();
  for (const post of scheduled) {
    const name = post.campaign || post.project;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  for (const p of scheduled) byDay.set(p.localDate, [...(byDay.get(p.localDate) ?? []), p]);
  const iso = (d: number) => `${month}-${String(d).padStart(2, "0")}`;
  const [editing, setEditing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [form, setForm] = useState<Form>({ at: "", channel: "Instagram", format: "", campaign: "", note: "", versionId: "" });
  const [live, setLive] = useState({ at: "", url: "" });
  const [err, setErr] = useState<string | null>(null);
  const rid = useRef(newRequestId());
  const versions = useQuery({
    queryKey: ["deliverable", acct.accountId, editing],
    enabled: !!editing,
    queryFn: () => api<{ versions: { id: string; seq: number; status: string }[] }>(`/api/portal/clients/${acct.accountId}/deliverables/${editing}`),
  });
  const refresh = () => { rid.current = newRequestId(); setErr(null); qc.invalidateQueries({ queryKey: ["campaigns", acct.accountId] }); };
  const save = useMutation({
    mutationFn: (v: { id: string; clear?: boolean }) => {
      const at = v.clear ? null : zonedToIso(form.at, acct.timezone);
      if (!v.clear && !at) throw new Error("Enter the go-live date and time.");
      return api(`/api/portal/clients/${acct.accountId}/deliverables/${v.id}/schedule`, { method: "POST", json: v.clear ? { requestId: rid.current, publishAt: null, channel: "" }
        : { requestId: rid.current, publishAt: at, channel: form.channel, format: form.format || null, campaign: form.campaign || null, note: form.note, versionId: form.versionId || null } });
    },
    onSuccess: () => { setEditing(null); refresh(); },
    onError: (e) => setErr(e instanceof Error && !("status" in e) ? e.message : errMsg(e)),
  });
  const confirm = useMutation({
    mutationFn: (v: { p: Post; undo?: boolean }) => {
      const at = v.undo ? null : zonedToIso(live.at, acct.timezone);
      if (!v.undo && !at) throw new Error("Enter when it actually went live.");
      return api(`/api/portal/clients/${acct.accountId}/deliverables/${v.p.id}/live`, { method: "POST", json: { requestId: rid.current, expectedRevision: v.p.revision, wentLiveAt: at, postUrl: v.undo ? null : live.url || null } });
    },
    onSuccess: () => { setConfirming(null); refresh(); },
    onError: (e) => setErr(e instanceof Error && !("status" in e) ? e.message : errMsg(e)),
  });
  const open = (id: string, existing?: Post | Data["unscheduled"][number]) => {
    setErr(null); setConfirming(null); setEditing(id); rid.current = newRequestId();
    setForm({ at: existing?.at ? isoToZoned(existing.at, acct.timezone) : "", channel: existing?.channel || "Instagram", format: existing?.format ?? "", campaign: existing?.campaign ?? "", note: existing?.note ?? "", versionId: "" });
  };
  const editor = (id: string, existing?: Post | Data["unscheduled"][number]) =>
    editing === id ? (
      <form className="stack card flat" style={{ marginTop: 6 }} onSubmit={(e) => { e.preventDefault(); save.mutate({ id }); }}>
        <div className="grid cols-3">
          <label className="field"><span className="label">Go-live ({acct.timezone})</span><input className="input" type="datetime-local" required value={form.at} onChange={(e) => setForm({ ...form, at: e.target.value })} /></label>
          <label className="field"><span className="label">Channel</span><select className="input" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>{CHANNELS.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label className="field"><span className="label">Format</span><select className="input" value={form.format} onChange={(e) => setForm({ ...form, format: e.target.value })}><option value="">—</option>{FORMATS.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label className="field"><span className="label">Campaign</span><input className="input" maxLength={120} value={form.campaign} onChange={(e) => setForm({ ...form, campaign: e.target.value })} /></label>
          <label className="field"><span className="label">Creative revision</span><select className="input" value={form.versionId} onChange={(e) => setForm({ ...form, versionId: e.target.value })}>
            <option value="">Latest revision</option>{versions.data?.versions.map((v) => <option key={v.id} value={v.id}>V{v.seq} · {v.status.replace(/_/g, " ")}</option>)}</select></label>
        </div>
        <label className="field"><span className="label">Caption and notes</span><textarea className="input" maxLength={2000} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
        <div className="row">
          <button className="btn sm primary" disabled={save.isPending}>Save</button>
          {existing?.at && <button type="button" className="btn sm ghost" onClick={() => save.mutate({ id, clear: true })}>Unschedule</button>}
          <button type="button" className="btn sm ghost" onClick={() => setEditing(null)}>Cancel</button>
        </div>
      </form>
    ) : q.data?.canSchedule ? (
      <button className="btn sm ghost" onClick={() => open(id, existing)}>{existing?.at ? "Edit" : "Schedule"}</button>
    ) : null;
  const liveForm = (p: Post) => confirming === p.id ? (
    <form className="row card flat" style={{ marginTop: 6, flexWrap: "wrap", alignItems: "end" }} onSubmit={(e) => { e.preventDefault(); confirm.mutate({ p }); }}>
      <label className="field"><span className="label">Went live at ({acct.timezone})</span><input className="input" type="datetime-local" required value={live.at} onChange={(e) => setLive({ ...live, at: e.target.value })} /></label>
      <label className="field" style={{ flex: 1, minWidth: 220 }}><span className="label">Post link (optional)</span><input className="input" type="url" placeholder="https://" value={live.url} onChange={(e) => setLive({ ...live, url: e.target.value })} /></label>
      <button className="btn sm primary" disabled={confirm.isPending}>Confirm live</button>
      <button type="button" className="btn sm ghost" onClick={() => setConfirming(null)}>Cancel</button>
    </form>
  ) : q.data?.canSchedule && ["approved", "awaiting_confirmation"].includes(p.state) ? (
    <button className="btn sm" onClick={() => { setErr(null); setEditing(null); setConfirming(p.id); rid.current = newRequestId(); setLive({ at: isoToZoned(new Date(Math.min(Date.now(), new Date(p.at).getTime())), acct.timezone), url: "" }); }}>Confirm it went live</button>
  ) : q.data?.canSchedule && p.state === "live" ? (
    <button className="btn sm ghost" disabled={confirm.isPending} onClick={() => confirm.mutate({ p, undo: true })}>Undo live</button>
  ) : null;

  return (
    <>
      <PageHead eyebrow="Calendar" title="Campaign Calendar">
        <Link className="btn sm" href={`/w/${acct.accountId}/gantt`}>Recurring campaign workflow</Link>
        <div className="row">
          <button className="btn sm" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft size={16} aria-hidden /></button>
          <strong style={{ minWidth: 130, textAlign: "center" }}>{first.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}</strong>
          <button className="btn sm" onClick={() => shift(1)} aria-label="Next month"><ChevronRight size={16} aria-hidden /></button>
        </div>
      </PageHead>
      <p className="small muted" style={{ marginTop: -8 }}>Publishing times in {acct.timezone}. A post shows as live only after someone confirms it went out.</p>
      <div className="row" role="group" aria-label="Filters" style={{ flexWrap: "wrap", marginBottom: 12 }}>
        <label className="field"><span className="label">Channel</span><select className="input" value={filters.channel} onChange={(e) => setFilter("channel", e.target.value)}><option value="">All channels</option>{[...new Set([...(q.data?.channels ?? []), ...(filters.channel ? [filters.channel] : [])])].map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="field"><span className="label">Campaign</span><select className="input" value={filters.campaign} onChange={(e) => setFilter("campaign", e.target.value)}><option value="">All campaigns</option>{[...new Set([...(q.data?.campaigns ?? []), ...(filters.campaign ? [filters.campaign] : [])])].map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="field"><span className="label">Status</span><select className="input" value={filters.state} onChange={(e) => setFilter("state", e.target.value)}><option value="">All statuses</option>{Object.entries(STATE).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></label>
      </div>
      {q.isLoading && <Loading lines={6} />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (
        <div className="grid" style={{ gap: 20 }}>
          {!!scheduled.length && <div className="row small campaign-totals">
            <strong>{scheduled.length} creative{scheduled.length === 1 ? "" : "s"}</strong>
            {[...counts].map(([name, count]) => <span key={name}>{name} · {count}</span>)}
          </div>}
          <div className="row small">{Object.entries(STATE).filter(([key]) => scheduled.some(p => p.state === key)).map(([k, [l, c]]) => <span key={k} className={`badge ${c}`}>{l}</span>)}</div>
          <div className="cgrid card" role="grid" aria-label="Publishing schedule">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="dow" role="columnheader">{d}</div>)}
            {cells.map((d, i) => (
              <div key={i} className={`cell ${d < 1 || d > days ? "out" : ""}`} role="gridcell" aria-label={d >= 1 && d <= days ? iso(d) : undefined}>
                {d >= 1 && d <= days && <>
                  <span className="dn">{d}</span>
                  {(byDay.get(iso(d)) ?? []).map((p) => (
                    <Link key={p.id} href={p.version ? p.link : "#creative-" + p.id} className={`post s-${p.state}`} title={`${p.title} · ${STATE[p.state]?.[0]}`}>
                      {p.campaign && <strong className="campaign-name">{p.campaign}</strong>}
                      <span className="t">{new Date(p.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: acct.timezone })}</span> {p.title}
                      {p.channel && <span className="ch">{p.channel}</span>}
                    </Link>
                  ))}
                </>}
              </div>
            ))}
          </div>
          <section className="card" aria-labelledby="sched">
            <h2 id="sched">This month</h2>
            {scheduled.length === 0 ? <Empty>Nothing scheduled to go live this month.</Empty> : (
              <ul className="list">{scheduled.map((p) => (
                <li key={p.id} id={`creative-${p.id}`} tabIndex={-1} className="campaign-item">
                  <div className="spread">
                    <div>
                      <div className="small muted"><When at={p.at} tz={acct.timezone} />{p.channel && ` · ${p.channel}`}{p.format && ` · ${p.format}`} · {p.campaign || p.project}</div>
                      {p.version ? <Link href={p.link}><strong>{p.title}</strong></Link> : <strong>{p.title}</strong>}{" "}
                      <span className={`badge ${STATE[p.state]?.[1]}`}>{STATE[p.state]?.[0]}{p.version ? ` · V${p.version}` : ""}</span>
                      {p.wentLiveAt && <div className="small muted">Went live <When at={p.wentLiveAt} tz={acct.timezone} /> · confirmed by {p.wentLiveBy}{p.postUrl && <> · <a href={p.postUrl} target="_blank" rel="noreferrer noopener">View post</a></>}</div>}
                    </div>
                    <div className="row">{editing !== p.id && confirming !== p.id && liveForm(p)}{editing !== p.id && editor(p.id, p)}</div>
                  </div>
                  {p.note && <p className="small campaign-note">{p.note}</p>}
                  {editing === p.id && editor(p.id, p)}
                  {confirming === p.id && liveForm(p)}
                </li>
              ))}</ul>
            )}
          </section>
          {q.data.unscheduled.length > 0 && (
            <section className="card" aria-labelledby="uns">
              <h2 id="uns">Not scheduled yet</h2>
              <ul className="list">{q.data.unscheduled.map((p) => (
                <li key={p.id}>
                  <div className="spread"><div><Link href={p.link}><strong>{p.title}</strong></Link> <span className={`badge ${STATE[p.state]?.[1]}`}>{STATE[p.state]?.[0]}</span><div className="small muted">{p.project}</div></div>{editing !== p.id && editor(p.id, p)}</div>
                  {editing === p.id && editor(p.id, p)}
                </li>
              ))}</ul>
            </section>
          )}
          {err && <div className="alert error" role="alert">{err} Your entries are kept.</div>}
        </div>
      )}
      <style>{`
        .campaign-totals{gap:8px 18px}
        .campaign-totals span{border-left:2px solid var(--action);padding-left:9px}
        .campaign-name{display:block;color:var(--action);margin-bottom:4px}
        .campaign-item{scroll-margin-top:120px;overflow-wrap:anywhere}
        .campaign-item:target{background:var(--surface-2);outline:2px solid var(--action);outline-offset:3px}
        .campaign-note{max-width:82ch;margin:5px 0 0;color:var(--muted)}
        .cgrid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));padding:0;overflow:hidden}
        .dow{padding:8px;font-size:12px;text-transform:uppercase;color:var(--muted);border-bottom:1px solid var(--line)}
        .cell{min-height:108px;padding:6px;border-right:1px solid var(--line);border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:4px}
        .cell:nth-child(7n){border-right:0}.cell.out{background:var(--surface-2)}
        .dn{font-size:12px;color:var(--muted)}
        .cgrid .post{display:block;overflow-wrap:anywhere;font-size:12px;line-height:1.3;padding:4px 6px;border-radius:6px;text-decoration:none;border-left:3px solid var(--line);background:var(--surface-2);overflow:hidden}
        .post .t{font-variant-numeric:tabular-nums;color:var(--muted)}.post .ch{display:block;color:var(--muted);font-size:11px}
        .cgrid .s-approved,.cgrid .s-live{border-color:var(--green)}.cgrid .s-awaiting_confirmation{border-color:var(--warn)}.cgrid .s-in_review{border-color:var(--warn)}.cgrid .s-changes{border-color:var(--danger)}.cgrid .s-in_production{border-color:var(--agency)}
        @media(max-width:760px){.cgrid{display:none}}
      `}</style>
    </>
  );
}
