"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { api, errMsg, newRequestId } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { Empty, ErrorState, Loading, PageHead, When } from "@/components/ui";

type Post = { id: string; title: string; category: string; campaign?: string | null; note?: string | null; channel: string; at: string; localDate: string; project: string; state: string; version: number | null; link: string };
type Data = { asOf: string; canSchedule: boolean; scheduled: Post[]; unscheduled: Omit<Post, "at" | "localDate" | "channel" | "version">[] };

const STATE: Record<string, [string, string]> = {
  approved: ["Approved", "green"], in_review: ["In review", "warn"], changes: ["Changes requested", "red"], in_production: ["In production", "agency"], planned: ["Planned", ""],
};
const CHANNELS = ["Instagram", "Instagram Story", "Instagram Reel", "Facebook", "Pinterest", "YouTube Shorts", "YouTube", "Website", "Email", "Google Ads", "Meta Ads"];

export default function CampaignsPage() {
  const acct = useAccount();
  const sp = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const requested = sp.get("month");
  const validMonth = (value?: string | null): value is string => !!value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  const month = validMonth(requested) ? requested : validMonth(acct.campaignMonth) ? acct.campaignMonth
    : new Intl.DateTimeFormat("sv-SE", { timeZone: acct.timezone }).format(new Date()).slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const from = new Date(Date.UTC(y, m - 1, 1) - 7 * 86400000);
  const to = new Date(Date.UTC(y, m, 1) + 7 * 86400000);
  const key = ["campaigns", acct.accountId, month];
  const q = useQuery({ queryKey: key, queryFn: () => api<Data>(`/api/portal/clients/${acct.accountId}/campaigns?from=${from.toISOString()}&to=${to.toISOString()}`) });
  const shift = (d: number) => {
    const n = new Date(Date.UTC(y, m - 1 + d, 1));
    router.replace(`/w/${acct.accountId}/campaigns?month=${n.getUTCFullYear()}-${String(n.getUTCMonth() + 1).padStart(2, "0")}`, { scroll: false });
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
  const [form, setForm] = useState({ at: "", channel: "Instagram" });
  const save = useMutation({
    mutationFn: (v: { id: string; clear?: boolean }) => api(`/api/portal/clients/${acct.accountId}/deliverables/${v.id}/schedule`, { method: "POST", json: { requestId: newRequestId(), publishAt: v.clear ? null : new Date(form.at).toISOString(), channel: v.clear ? "" : form.channel } }),
    onSuccess: () => { setEditing(null); qc.invalidateQueries({ queryKey: ["campaigns", acct.accountId] }); },
  });
  const editor = (id: string, existing?: Post) =>
    editing === id ? (
      <form className="row" style={{ marginTop: 6, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); save.mutate({ id }); }}>
        <label className="sr-only" htmlFor={`at-${id}`}>Go-live time</label>
        <input id={`at-${id}`} className="input" type="datetime-local" required value={form.at} onChange={(e) => setForm({ ...form, at: e.target.value })} />
        <label className="sr-only" htmlFor={`ch-${id}`}>Channel</label>
        <select id={`ch-${id}`} className="input" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>{CHANNELS.map((c) => <option key={c}>{c}</option>)}</select>
        <button className="btn sm primary" disabled={save.isPending}>Save</button>
        {existing && <button type="button" className="btn sm ghost" onClick={() => save.mutate({ id, clear: true })}>Unschedule</button>}
        <button type="button" className="btn sm ghost" onClick={() => setEditing(null)}>Cancel</button>
      </form>
    ) : q.data?.canSchedule ? (
      <button className="btn sm ghost" onClick={() => { setEditing(id); setForm({ at: existing ? new Date(new Date(existing.at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "", channel: existing?.channel || "Instagram" }); }}>{existing ? "Reschedule" : "Schedule"}</button>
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
      <p className="small muted" style={{ marginTop: -8 }}>Proposed publishing times in {acct.timezone}. Planned posts still need creative review.</p>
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
                      <div className="small muted"><When at={p.at} tz={acct.timezone} />{p.channel && ` · ${p.channel}`} · {p.campaign || p.project}</div>
                      {p.version ? <Link href={p.link}><strong>{p.title}</strong></Link> : <strong>{p.title}</strong>}{" "}
                      <span className={`badge ${STATE[p.state]?.[1]}`}>{STATE[p.state]?.[0]}{p.version ? ` · V${p.version}` : ""}</span>
                    </div>
                    {editing !== p.id && editor(p.id, p)}
                  </div>
                  {p.note && <p className="small campaign-note">{p.note}</p>}
                  {editing === p.id && editor(p.id, p)}
                </li>
              ))}</ul>
            )}
          </section>
          {q.data.unscheduled.length > 0 && (
            <section className="card" aria-labelledby="uns">
              <h2 id="uns">Not scheduled yet</h2>
              <ul className="list">{q.data.unscheduled.map((p) => (
                <li key={p.id}>
                  <div className="spread"><div><Link href={p.link}><strong>{p.title}</strong></Link> <span className={`badge ${STATE[p.state]?.[1]}`}>{STATE[p.state]?.[0]}</span><div className="small muted">{p.project}</div></div>{editing !== p.id && editor(p.id)}</div>
                  {editing === p.id && editor(p.id)}
                </li>
              ))}</ul>
            </section>
          )}
          {save.isError && <div className="err" role="alert">{errMsg(save.error)}</div>}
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
        .cgrid .s-approved{border-color:var(--green)}.cgrid .s-in_review{border-color:var(--warn)}.cgrid .s-changes{border-color:var(--danger)}.cgrid .s-in_production{border-color:var(--agency)}
        @media(max-width:760px){.cgrid{display:none}}
      `}</style>
    </>
  );
}
