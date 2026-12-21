"use client";
/**
 * Month grid and day drawer ported from the ERP's frontend/src/features/calendar/CalendarPage.tsx (UI only).
 * Data comes from the portal calendar query. Days are keyed in the account time zone (the ERP keyed by UTC).
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Clock, X } from "lucide-react";
import { api } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { ErrorState, PageHead } from "@/components/ui";

type Ev = { kind: string; id: string; title: string; project: string | null; at: string; localDate: string; status: string; link: string };
const KIND_LABEL: Record<string, string> = { deadline: "Deadline", brief_due: "Brief due", review_due: "Review due" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
const key = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

export default function CalendarPage() {
  const acct = useAccount();
  const sp = useSearchParams();
  const router = useRouter();
  const today = new Date();
  const [y, m] = (sp.get("month") ?? `${today.getFullYear()}-${pad(today.getMonth() + 1)}`).split("-").map(Number);
  const year = Number.isFinite(y) ? y : today.getFullYear();
  const month = Number.isFinite(m) ? m - 1 : today.getMonth();
  const [kind, setKind] = useState(sp.get("kind") ?? "");
  const selectedDay = sp.get("day");
  const setParam = (p: Record<string, string | null>) => {
    const n = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(p)) {
      if (v) n.set(k, v);
      else n.delete(k);
    }
    router.replace(`?${n.toString()}`, { scroll: false });
  };

  const from = new Date(Date.UTC(year, month, 1) - 7 * 86400000).toISOString();
  const to = new Date(Date.UTC(year, month + 1, 1) + 14 * 86400000).toISOString();
  const q = useQuery({ queryKey: ["calendar", acct.accountId, year, month], queryFn: () => api<{ items: Ev[] }>(`/api/portal/clients/${acct.accountId}/calendar?from=${from}&to=${to}`) });

  const cells = (() => {
    const out: { key: string; day: number; current: boolean }[] = [];
    const startOffset = new Date(year, month, 1).getDay();
    const prevEnd = new Date(year, month, 0).getDate();
    for (let i = startOffset - 1; i >= 0; i--) {
      const d = new Date(year, month - 1, prevEnd - i);
      out.push({ key: key(d.getFullYear(), d.getMonth(), d.getDate()), day: d.getDate(), current: false });
    }
    const total = new Date(year, month + 1, 0).getDate();
    for (let d = 1; d <= total; d++) out.push({ key: key(year, month, d), day: d, current: true });
    for (let i = 1; out.length < 42; i++) {
      const d = new Date(year, month + 1, i);
      out.push({ key: key(d.getFullYear(), d.getMonth(), d.getDate()), day: d.getDate(), current: false });
    }
    return out;
  })();

  const byDay = (() => {
    const map: Record<string, Ev[]> = {};
    for (const e of q.data?.items ?? []) {
      if (kind && e.kind !== kind) continue;
      if (!map[e.localDate]) map[e.localDate] = [];
      map[e.localDate].push(e);
    }
    return map;
  })();
  const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: acct.timezone }).format(today);
  const monthCount = cells.filter((c) => c.current).reduce((n, c) => n + (byDay[c.key]?.length ?? 0), 0);
  const nav = (delta: number) => {
    const d = new Date(year, month + delta, 1);
    setParam({ month: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, day: null });
  };
  const dayEvents = selectedDay ? byDay[selectedDay] ?? [] : [];
  const time = (at: string) => new Date(at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: acct.timezone });

  return (
    <>
      <PageHead eyebrow="Calendar" title="Overall Calendar" />
      <div className="card cal">
        <div className="spread">
          <div className="row">
            <h2 style={{ margin: 0 }} aria-live="polite">{MONTHS[month]} {year}</h2>
            <div className="row cal-nav">
              <button className="btn sm ghost" onClick={() => nav(-1)} aria-label="Previous month"><ChevronLeft size={16} aria-hidden /></button>
              <button className="btn sm ghost" onClick={() => nav(1)} aria-label="Next month"><ChevronRight size={16} aria-hidden /></button>
            </div>
          </div>
          <div className="row">
            <label className="sr-only" htmlFor="ck">Show</label>
            <select id="ck" className="input" style={{ width: 170 }} value={kind} onChange={(e) => { setKind(e.target.value); setParam({ kind: e.target.value || null }); }}>
              <option value="">All dates</option>
              {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <span className="small muted"><strong style={{ color: "var(--ink)" }}>{monthCount}</strong> dates</span>
          </div>
        </div>
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        <div className="cal-body">
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            <div className="cal-dow" aria-hidden>{["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"].map((d) => <div key={d}>{d}</div>)}</div>
            {q.isLoading ? (
              <div className="cal-loading">Loading dates…</div>
            ) : (
              <div className="cal-grid" aria-label={`${MONTHS[month]} ${year}`}>
                {cells.map((c) => {
                  const evs = [...(byDay[c.key] ?? [])].sort((a, b) => a.at.localeCompare(b.at));
                  const isToday = c.key === todayKey;
                  const sel = selectedDay === c.key;
                  return (
                    <button key={c.key} type="button" aria-pressed={sel} className={`cal-cell ${c.current ? "cur" : "out"} ${isToday ? "today" : ""} ${sel ? "sel" : ""}`} onClick={() => setParam({ day: c.key })} aria-label={`${c.key}, ${evs.length} date${evs.length === 1 ? "" : "s"}`}>
                      <span className="cal-num">{c.day}{evs.length > 0 && <span className="cal-dot" aria-hidden />}</span>
                      <span className="cal-evs">
                        {evs.slice(0, 3).map((e) => (
                          <span key={e.kind + e.id} className={`cal-ev k-${e.kind}`} title={`${time(e.at)} - ${e.title}`}>
                            <span style={{ opacity: 0.6, marginRight: 3 }}>{time(e.at)}</span>
                            {e.title}
                          </span>
                        ))}
                        {evs.length > 3 && <span className="cal-more">+ {evs.length - 3} more</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {selectedDay && (
            <aside className="cal-drawer" aria-label={`Dates on ${selectedDay}`}>
              <div className="spread" style={{ padding: 16, borderBottom: "1px solid var(--line)" }}>
                <div>
                  <h3 style={{ margin: 0 }}>{new Date(`${selectedDay}T12:00:00`).toLocaleDateString("en-IN", { weekday: "long", month: "short", day: "numeric" })}</h3>
                  <span className="small muted">Shared dates</span>
                </div>
                <button className="btn sm ghost" onClick={() => setParam({ day: null })} aria-label="Close day details"><X size={15} aria-hidden /></button>
              </div>
              <div style={{ padding: 16, display: "grid", gap: 8, overflow: "auto" }}>
                <h4 className="eyebrow row" style={{ margin: 0 }}><Clock size={13} aria-hidden /> Dates ({dayEvents.length})</h4>
                {dayEvents.length === 0 ? (
                  <div className="empty small">Nothing on this day</div>
                ) : (
                  dayEvents.map((e) => (
                    <Link key={e.kind + e.id} href={e.link} className="card flat small" style={{ textDecoration: "none" }}>
                      <div className="spread"><strong>{e.title}</strong><span className="badge">{time(e.at)}</span></div>
                      <div className="spread muted" style={{ marginTop: 6 }}><span>{e.project}</span><span className={`badge k-${e.kind}`}>{KIND_LABEL[e.kind] ?? e.kind}</span></div>
                    </Link>
                  ))
                )}
              </div>
            </aside>
          )}
        </div>
      </div>
      <style>{`
        .cal{display:flex;flex-direction:column;gap:16px}
        .cal-nav{background:var(--surface-2);border-radius:6px;padding:2px;gap:2px}
        .cal-body{display:flex;gap:16px;min-height:520px;position:relative}
        .cal-dow{display:grid;grid-template-columns:repeat(7,1fr);text-align:center;font:500 12px var(--mono);color:var(--muted);padding-bottom:6px}
        .cal-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));grid-template-rows:repeat(6,1fr);gap:6px;flex:1;background:var(--surface-2);padding:6px;border-radius:12px;border:1px solid var(--line)}
        .cal-loading{display:grid;place-items:center;flex:1;color:var(--muted)}
        .cal-cell{display:flex;flex-direction:column;align-items:stretch;text-align:left;border-radius:8px;padding:8px;min-height:85px;cursor:pointer;border:1px solid var(--line);background:var(--surface);transition:all .15s ease;min-width:0}
        @media (hover:hover){
          .cal-cell:hover{border-color:var(--action);background:color-mix(in srgb,var(--pink) 4%,var(--surface));box-shadow:0 6px 16px rgba(0,0,0,.1);transform:translateY(-2px)}
          .cal-cell:hover .cal-num{color:var(--action)}
        }
        @media (prefers-reduced-motion:reduce){.cal-cell:hover{transform:none}}
        .cal-cell.out{background:transparent;border:none;opacity:.4}
        @media (hover:hover){.cal-cell.out:hover{background:var(--surface);opacity:.75}}
        .cal-cell.today{border:2px solid var(--agency)}
        .cal-cell.sel{border:1px solid var(--pink);background:color-mix(in srgb,var(--pink) 8%,var(--surface))}
        .cal-num{font-size:12px;font-weight:500;margin-bottom:4px;display:flex;justify-content:space-between;align-items:center}
        .cal-dot{display:none;width:6px;height:6px;border-radius:50%;background:var(--pink)}
        .cal-cell.today .cal-num{color:var(--agency);font-weight:700}
        .cal-evs{display:flex;flex-direction:column;gap:2px;overflow:hidden;flex:1}
        .cal-ev{font-size:10px;line-height:1.2;padding:2px 4px;border-radius:4px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;background:var(--agency-soft);border-left:2px solid var(--agency);color:var(--agency)}
        .cal-ev.k-brief_due,.badge.k-brief_due{background:var(--client-soft);border-color:var(--client);color:var(--client)}
        .cal-ev.k-review_due,.badge.k-review_due{background:color-mix(in srgb,var(--pink) 12%,transparent);border-color:var(--pink);color:var(--pink)}
        .cal-more{font-size:9px;color:var(--muted);text-align:center;padding-top:2px}
        .cal-drawer{width:320px;background:var(--surface);border:1px solid var(--line);border-radius:12px;display:flex;flex-direction:column;position:absolute;top:0;right:0;bottom:0;z-index:10;box-shadow:-4px 0 24px rgba(0,0,0,.08);animation:calIn .2s ease-out}
        @keyframes calIn{from{transform:translateX(12px);opacity:0}to{transform:none;opacity:1}}
        @media (max-width:700px){.cal-cell{min-height:52px;padding:4px}.cal-evs{display:none}.cal-dot{display:inline-block}.cal-drawer{position:fixed;left:8px;right:8px;bottom:8px;top:35%;width:auto;z-index:45}}
      `}</style>
    </>
  );
}
