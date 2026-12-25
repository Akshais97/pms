"use client";
/**
 * Month grid and day drawer ported from the ERP's frontend/src/features/calendar/CalendarPage.tsx (UI only).
 * Data comes from the portal calendar query. Days are keyed in the account time zone (the ERP keyed by UTC).
 */
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { inPage } from "@/lib/client/in-page";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Clock, Plus, X } from "lucide-react";
import { api } from "@/lib/client/api";
import { ErrorState, PageHead } from "@/components/ui";
import { AddToDay, type CalendarClient } from "./calendar/AddToDay";
import { InviteCard, type Invite } from "./calendar/Invite";

type Ev = { clientId?: string; invitation?: Invite; client?: string; timezone?: string; kind: string; id: string; title: string; project: string | null; at: string; localDate: string; status: string; link: string };
const KIND_LABEL: Record<string, string> = { deadline: "Deadline", brief_due: "Brief due", review_due: "Review due", meeting: "Meeting", event: "Date to remember", follow_up: "Follow-up", go_live: "Go live" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
const key = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

export function WorkspaceCalendar({ accountId, timezone, agency = false, agenda = false, controls, clients, me }: {
  /** Who can be asked: the clients this person works with, or the one account. */
  clients: CalendarClient[]; me: string;
  accountId?: string; timezone?: string; agency?: boolean; agenda?: boolean; controls?: ReactNode;
}) {
  const sp = useSearchParams();
  const today = new Date();
  const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(today);
  const requested = sp.get("month") ?? "";
  const [year, m] = (/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(requested) ? requested : todayKey.slice(0, 7)).split("-").map(Number);
  const month = m - 1;
  const kind = sp.get("kind") ?? "";
  const day = sp.get("day") ?? "";
  const selectedDay = /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
  const qc = useQueryClient();
  /** The day being added to, and a short note once something was added. */
  const [adding, setAdding] = useState<string | null>(null), [added, setAdded] = useState<string | null>(null);
  const [peek, setPeek] = useState<{ key: string; x: number; y: number; up: boolean } | null>(null), wait = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(wait.current), []);
  const look = (key: string, el: HTMLElement, delay: number) => {
    window.clearTimeout(wait.current);
    wait.current = window.setTimeout(() => { const r = el.getBoundingClientRect(), up = r.bottom + 230 > innerHeight; setPeek({ key, x: Math.max(8, Math.min(r.left, innerWidth - 308)), y: up ? innerHeight - r.top + 8 : r.bottom + 8, up }); }, delay);
  };
  const unlook = () => { window.clearTimeout(wait.current); setPeek(null); };
  const refresh = () => { for (const k of [["agency"], ["calendar"], ["meetings"], ["inbox"]]) void qc.invalidateQueries({ queryKey: k }); };
  const closeButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (selectedDay) closeButton.current?.focus({ preventScroll: true });
    else if (opener.current) {
      opener.current.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [selectedDay]);
  const setParam = (p: Record<string, string | null>) => {
    const n = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(p)) {
      if (v) n.set(k, v);
      else n.delete(k);
    }
    inPage.replace(`?${n.toString()}`);
  };

  const from = new Date(Date.UTC(year, month, 1) - 7 * 86400000).toISOString();
  const to = new Date(Date.UTC(year, month + 1, 1) + 14 * 86400000).toISOString();
  const endpoint = agency ? "/api/portal/agency/calendar" : `/api/portal/clients/${accountId}/calendar`;
  const params = new URLSearchParams({ from, to });
  if (agency && accountId) params.set("client", accountId);
  const q = useQuery({
    queryKey: agency ? ["agency", "calendar", accountId ?? "all", year, month] : ["calendar", accountId, year, month],
    queryFn: () => api<{ items: Ev[] }>(`${endpoint}?${params}`),
  });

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
  const monthCount = cells.filter((c) => c.current).reduce((n, c) => n + (byDay[c.key]?.length ?? 0), 0);
  const nav = (delta: number) => {
    const d = new Date(year, month + delta, 1);
    setParam({ month: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, day: null });
  };
  const dayEvents = selectedDay ? byDay[selectedDay] ?? [] : [];
  const time = (event: Ev) => new Date(event.at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: event.timezone ?? timezone });

  return (
    <>
      <PageHead eyebrow="Calendar" title="Overall Calendar">{controls}</PageHead>
      <div className="card cal" onKeyDown={e => { if (e.key === "Escape" && selectedDay) setParam({ day: null }); }}>
        <div className="spread">
          <div className="row">
            <h2 style={{ margin: 0 }} aria-live="polite">{MONTHS[month]} {year}</h2>
            {agency && <button className="btn sm" onClick={e => { opener.current = e.currentTarget; setParam({ month: todayKey.slice(0, 7), day: agenda ? null : todayKey }); }}>Today</button>}
            <div className="row cal-nav">
              <button className="btn sm ghost" onClick={() => nav(-1)} aria-label="Previous month"><ChevronLeft size={16} aria-hidden /></button>
              <button className="btn sm ghost" onClick={() => nav(1)} aria-label="Next month"><ChevronRight size={16} aria-hidden /></button>
            </div>
          </div>
          <div className="row">
            {!agenda && clients.length > 0 && <button className="btn sm primary" onClick={e => { const at = selectedDay ?? todayKey; opener.current = e.currentTarget; setAdded(null); setAdding(at); setParam({ month: at.slice(0, 7), day: at }); }}><Plus size={15} aria-hidden /> Add</button>}
            <label className="sr-only" htmlFor="ck">Show</label>
            <select id="ck" className="input" style={{ width: 170 }} value={kind} onChange={(e) => { setParam({ kind: e.target.value || null }); }}>
              <option value="">All dates</option>
              {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <span className="small muted"><strong style={{ color: "var(--ink)" }}>{monthCount}</strong> dates</span>
          </div>
        </div>
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {agenda ? (
          <div className="ag-agenda">
            {q.isLoading ? <p role="status">Loading dates…</p> : q.data && !monthCount ? <p className="empty">No matching dates this month.</p> : null}
            {cells.filter(c => c.current && byDay[c.key]?.length).map(c =>
              <section key={c.key} aria-labelledby={"date-" + c.key}>
                <h3 id={"date-" + c.key}>{new Date(c.key + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</h3>
                <div>{byDay[c.key].map(e => (
                  <Link data-hand-link key={e.kind + e.id} href={e.link}>
                    <time dateTime={e.at}>{time(e)}</time>
                    <span><strong>{e.title}</strong><span className="ag-meta">{[e.client, e.project, e.timezone].filter(Boolean).join(" · ")}</span></span>
                    <span className={`badge k-${e.kind}`}>{KIND_LABEL[e.kind] ?? e.kind}</span>
                  </Link>
                ))}</div>
              </section>)}
          </div>
        ) : <div className="cal-body">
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
                    <button key={c.key} type="button" aria-pressed={sel} className={`cal-cell ${c.current ? "cur" : "out"} ${isToday ? "today" : ""} ${sel ? "sel" : ""}`} onPointerEnter={e => { if (e.pointerType === "mouse" && evs.length) look(c.key, e.currentTarget, peek ? 60 : 320); else unlook(); }} onPointerLeave={unlook}
                      onFocus={e => { if (evs.length && e.currentTarget.matches(":focus-visible")) look(c.key, e.currentTarget, 0); }} onBlur={unlook}
                      onClick={event => { unlook(); setAdded(null); setAdding(null); opener.current = event.currentTarget; setParam({ day: c.key }); }} aria-label={`${c.key}, ${evs.length} date${evs.length === 1 ? "" : "s"}`}>
                      <span className="cal-num">{c.day}{evs.length > 0 && <span className="cal-dot" aria-hidden />}</span>
                      <span className="cal-evs">
                        {evs.slice(0, 3).map((e) => (
                          <span key={e.kind + e.id} className={`cal-ev k-${e.kind}`} data-waiting={e.invitation?.mine === "waiting" || undefined}>
                            <span style={{ opacity: 0.6, marginRight: 3 }}>{time(e)}</span>
                            {e.title}{e.client && !accountId && <b> · {e.client}</b>}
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
                  <span className="small muted">{agency ? "Client local times" : "Shared dates"}</span>
                </div>
                <button ref={closeButton} className="btn sm ghost" onClick={() => setParam({ day: null })} aria-label="Close day details"><X size={15} aria-hidden /></button>
              </div>
              <div style={{ padding: 16, display: "grid", gap: 8, overflow: "auto" }}>
                {adding === selectedDay ? <AddToDay key={selectedDay} day={selectedDay} clients={clients} start={accountId} me={me} asAgency={agency} onClose={() => setAdding(null)} onDone={() => { setAdding(null); setAdded("Added. The people you asked have been told."); refresh(); }} />
                  : clients.length > 0 && selectedDay >= todayKey && <button type="button" className="btn sm" style={{ justifySelf: "start" }} onClick={() => { setAdded(null); setAdding(selectedDay); }}><Plus size={15} aria-hidden /> Add to this day</button>}
                {added && <p className="small" role="status" style={{ margin: 0, color: "var(--green)" }}>{added}</p>}
                <h4 className="eyebrow row" style={{ margin: 0 }}><Clock size={13} aria-hidden /> Dates ({dayEvents.length})</h4>
                {dayEvents.length === 0 ? (
                  <div className="empty small">Nothing on this day</div>
                ) : (
                  dayEvents.map((e) => e.invitation && (e.clientId ?? accountId) ? (
                    <div key={e.kind + e.id} className="card flat small" style={{ display: "grid", gap: 10 }}>
                      <div><div className="spread"><Link href={e.link} style={{ color: "inherit" }}><strong>{e.title}</strong></Link><span className="badge">{time(e)}</span></div>
                        <div className="spread muted" style={{ marginTop: 6 }}><span>{[e.client, e.project, e.kind === "meeting" && `${e.invitation.durationMinutes} min`].filter(Boolean).join(" · ")}</span><span className={`badge k-${e.kind}`}>{KIND_LABEL[e.kind] ?? e.kind}</span></div></div>
                      <InviteCard compact id={e.id} accountId={(e.clientId ?? accountId)!} timezone={e.timezone ?? timezone ?? "UTC"} invite={e.invitation} onChange={refresh} />
                    </div>
                  ) : (
                    <Link key={e.kind + e.id} href={e.link} className="card flat small" style={{ textDecoration: "none" }}>
                      <div className="spread"><strong>{e.title}</strong><span className="badge">{time(e)}</span></div>
                      <div className="spread muted" style={{ marginTop: 6 }}><span>{e.client && <>{e.client} · </>}{e.project}</span><span className={`badge k-${e.kind}`}>{KIND_LABEL[e.kind] ?? e.kind}</span></div>
                    </Link>
                  ))
                )}
              </div>
            </aside>
          )}
        </div>}
      </div>
      {peek && !selectedDay && (byDay[peek.key]?.length ?? 0) > 0 && (
        // The same dates are read out by the day's own button, so this is a picture only.
        <div className="cal-peek" aria-hidden style={peek.up ? { left: peek.x, bottom: peek.y } : { left: peek.x, top: peek.y }}>
          <h4>{new Date(`${peek.key}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</h4>
          <ul>{byDay[peek.key].slice(0, 7).map(e => <li key={e.kind + e.id}><time>{time(e)}</time><span>{e.title}<small>{[e.client, KIND_LABEL[e.kind] ?? e.kind, e.invitation?.mine === "waiting" && "waiting for your answer"].filter(Boolean).join(" · ")}</small></span></li>)}</ul>
          {byDay[peek.key].length > 7 && <small>and {byDay[peek.key].length - 7} more</small>}
        </div>
      )}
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
        .cal-ev.k-meeting,.badge.k-meeting{background:var(--surface-2);border-color:var(--ink,#333);color:inherit}
        .cal-ev.k-follow_up,.badge.k-follow_up{background:color-mix(in srgb,var(--warn) 12%,transparent);border-color:var(--warn);color:inherit}
        .cal-ev.k-go_live,.badge.k-go_live{background:color-mix(in srgb,var(--green) 12%,transparent);border-color:var(--green);color:inherit}
        .cal-ev.k-event,.badge.k-event{background:color-mix(in srgb,var(--action) 9%,transparent);border-color:var(--action);color:inherit}
        .cal-more{font-size:9px;color:var(--muted);text-align:center;padding-top:2px}
        .cal-drawer{width:min(380px,100%);background:var(--surface);border:1px solid var(--line);border-radius:12px;display:flex;flex-direction:column;position:absolute;top:0;right:0;bottom:0;z-index:10;box-shadow:-4px 0 24px rgba(0,0,0,.08);animation:calIn .2s ease-out}
        @media(prefers-reduced-motion:reduce){.cal-drawer{animation:none}.cal-cell{transition:none}}
        @keyframes calIn{from{transform:translateX(12px);opacity:0}to{transform:none;opacity:1}}
        @media (max-width:700px){.cal-cell{min-height:52px;padding:4px}.cal-evs{display:none}.cal-dot{display:inline-block}.cal-drawer{position:fixed;left:8px;right:8px;bottom:8px;top:35%;width:auto;z-index:45}}
      `}</style>
    </>
  );
}
