"use client";
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AtSign, CheckCheck, CircleAlert, CircleCheck, Cookie, LogOut, Moon, Sparkles, UserRound, Inbox, ListChecks, MessagesSquare, Clock3, CircleHelp } from "lucide-react";
import { api } from "@/lib/client/api";
import { agencyData, thisMonth } from "@/lib/client/agency-data";
import { AGENCY_QUEUE, agencyLink, ALL_LEAVES, INBOX_NAV } from "@/lib/shared/routes";
import { PRODUCT } from "@/lib/shared/brand";
import type { Reply } from "@/lib/shared/json";
import type { badge } from "@/lib/server/services/agency/today";
import { AccountOptions, AccountProvider, agencyMenus, sharedLink, type AccountInfo } from "@/components/Shell";
import Navigation, { FinderPanel, type KitItem, type KitMenu } from "@/components/kit/Navigation";
import { KitView } from "@/components/kit/View";
import { DragHand } from "@/components/drag/DragHand";
import { currentTheme, switchTheme } from "@/components/theme/theme";
import { setPreferenceCookie, useConsent } from "@/components/CookieConsent";
import { When } from "@/components/ui";
import { AgencyAssistant } from "./AgencyAssistant";
import { ClientSwitch, PER_CLIENT, type ClientRow } from "./ClientSwitch";
import { PortalBoot } from "@/components/startup/PortalBoot";
import "./agency.css";

export type AgencyInfo = { user: { id: string; displayName: string }; isAdmin: boolean; isManager: boolean; clients: AccountInfo[] };
type Say = (text: string, tone?: "ok" | "error") => void;
const Ctx = createContext<(AgencyInfo & { say: Say }) | null>(null);
export function useAgency() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAgency outside AgencyShell");
  return v;
}

/** Runs a client's own components (quality check, sharing, chat) for one client inside the agency workspace. */
export function AsClient({ id, children }: { id: string; children: React.ReactNode }) {
  const info = useAgency().clients.find((c) => c.accountId === id);
  return info ? <AccountProvider value={info}>{children}</AccountProvider> : null;
}

export function AgencyShell({ info, children }: { info: AgencyInfo; children: React.ReactNode }) {
  const qc = useQueryClient();
  const pathname = usePathname();
  const sp = useSearchParams();
  const client = info.clients.find(c => c.accountId === sp.get("client"));
  const selected = client ?? (info.clients.length === 1 ? info.clients[0] : undefined);
  // The schedule always shows one client, the first when none was picked. The menu names the one on screen.
  const single = pathname === "/agency/schedule", shown = selected ?? (single ? info.clients[0] : undefined);
  const switchTo = (id?: string) => {
    if (pathname === "/agency/open") { const leaf = ALL_LEAVES.find(l => l.key === sp.get("to")); return id && leaf ? sharedLink(leaf, id) : "/agency/today"; }
    if (!id && single) return "/agency/today";
    const next = new URLSearchParams(sp);
    for (const k of PER_CLIENT) next.delete(k);
    if (id) next.set("client", id); else next.delete("client");
    return pathname + (next.size ? `?${next}` : "");
  };
  const clientRows: ClientRow[] = info.clients.length < 2 ? [] : [
    ...(shown ? [{ id: "all", name: "All clients", href: switchTo() }] : []),
    ...info.clients.filter(c => c.accountId !== shown?.accountId).map(c => ({ id: c.accountId, name: c.accountName, href: switchTo(c.accountId) })),
  ];
  const [assistantOpen, setAssistantOpen] = useState(false);
  const launch = useRef<() => void>(null);
  const { open: openConsent } = useConsent();
  const [note, setNote] = useState<{ text: string; tone: "ok" | "error"; n: number } | null>(null);
  const say = useCallback<Say>((text, tone) => setNote((was) => ({ text, tone: tone ?? "ok", n: (was?.n ?? 0) + 1 })), [setNote]);
  const value = useMemo(() => ({ ...info, say }), [info, say]);
  const q = useQuery({ queryKey: ["agency", "badge"], queryFn: () => api<Reply<typeof badge>>("/api/portal/agency/badge"), refetchInterval: 30_000 });
  const menus = agencyMenus(info.isManager, client?.accountId, selected?.accountId);
  const pages = menus.flatMap(m => m.items ?? []);
  // Once the page in view has settled, read what the other areas open with, one at a time. A first visit then has its data.
  const may = pages.map(p => p.key).join();
  useEffect(() => {
    const id = client?.accountId, can = may.split(",");
    const list = [
      ...(can.includes("production") ? [agencyData.production(id)] : []), ...(can.includes("intake") ? [agencyData.intake(id)] : []),
      ...(can.includes("team") ? [agencyData.team()] : []), ...(can.includes("clients") ? [agencyData.clients, agencyData.radar] : []),
      ...(can.includes("commercial") ? [agencyData.commercial(thisMonth(), id)] : []), ...(can.includes("reporting") ? [agencyData.reporting(thisMonth(), id)] : []),
      agencyData.overview(id), agencyData.today(id),
    ];
    if (!info.clients.length || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    let stop = false;
    const wait = setTimeout(async () => {
      for (const d of list) { if (stop || document.visibilityState !== "visible") return; await qc.prefetchQuery({ queryKey: d.queryKey, queryFn: () => api(d.url), staleTime: 60_000 }); }
    }, 1500);
    return () => { stop = true; clearTimeout(wait); };
  }, [client?.accountId, may, info.clients.length, qc]);
  const here = pathname + (sp.get("view") ? "?view=" + sp.get("view") : "");
  const exact = pages.find(p => p.href.split(/[?&]client=/)[0] === here);
  // Pending actions belongs to the inbox, as it does for a client.
  const pending = pathname === "/agency/today" && (sp.get("view") === "queue" || ["item", "who", "show"].some(k => sp.has(k)));
  const current = pending ? "pending-actions" : pathname === "/agency/today" ? "overview" : pathname === "/agency/open" ? sp.get("to") ?? undefined
    : (exact ?? pages.find(p => p.href.split(/[?&]client=/)[0] === pathname))?.key;
  const currentGroup = pending ? "Inbox" : menus.find(g => g.items?.some(p => p.key === current))?.name;
  const destination = (key: string) => sharedLink(ALL_LEAVES.find(l => l.key === key)!, selected?.accountId);
  const queue = agencyLink(AGENCY_QUEUE, client?.accountId);
  const home = agencyLink("/agency/today", client?.accountId);
  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    qc.clear();
    try { sessionStorage.clear(); } catch { /* storage disabled */ }
    window.location.assign("/");
  };
  const theme = () => {
    const next = currentTheme() === "dark" ? "light" : "dark";
    switchTheme(next, { from: document.activeElement });
    setPreferenceCookie("pp_theme", next);
  };
  const read = async (id?: string) => {
    await api("/api/portal/agency/badge", { method: "POST", json: id ? { id } : {} }).catch(() => {});
    void qc.invalidateQueries({ queryKey: ["agency", "badge"] });
  };
  const search = useCallback(async (term: string) => (await api<{ results: { kind: string; title: string; sub: string; href: string }[] }>(`/api/portal/agency/search?q=${encodeURIComponent(term)}`)).results, []);

  const unread = q.data?.unread ?? 0;
  const account: KitItem[] = [
    { key: "help", label: "Help & Support", href: destination("help"), icon: CircleHelp },
    { key: "theme", label: "Light / dark theme", href: "#", icon: Moon, onSelect: theme },
    { key: "cookies", label: "Cookie settings", href: "#", icon: Cookie, onSelect: openConsent },
    { key: "signout", label: "Sign out", href: "#", icon: LogOut, onSelect: () => void signOut() },
  ];
  const utilities: KitMenu[] = [
    {
      name: "Inbox", label: `Inbox${unread ? `, ${unread} unread` : ""}`,
      icon: <><Inbox size={21} aria-hidden />{unread > 0 && <span className="count" aria-hidden>{Math.min(99, unread)}</span>}</>,
      render: () => (
        <div className="ag-notices">
          <div className="ag-inbox-links">
            <Link href={queue}><ListChecks size={17} aria-hidden />Pending actions</Link>
            {INBOX_NAV.filter(l => ["inbox", "mentions", "reminders"].includes(l.key)).map(l => {
              const Icon = l.key === "inbox" ? MessagesSquare : l.key === "mentions" ? AtSign : Clock3;
              return <Link key={l.key} href={destination(l.key)}><Icon size={17} aria-hidden />{l.label}</Link>;
            })}
          </div>
          <div className="ag-notices-head"><span>Notifications</span>{unread > 0 && <button type="button" onClick={() => void read()}><CheckCheck size={15} aria-hidden /> Mark all read</button>}</div>
          {q.data && q.data.notifications.length === 0 && <p>Nothing yet. Assignments, reviews and client decisions show up here.</p>}
          {!q.data && <p>{q.isError ? <button type="button" onClick={() => void q.refetch()}>Retry notifications</button> : "Loading…"}</p>}
          <ul>{q.data?.notifications.map((n) => (
            <li key={n.id} data-unread={!n.read_at || undefined}>
              <Link href={n.link} onClick={() => { if (!n.read_at) void read(n.id); }}>
                <strong>{n.title}</strong><span>{n.body}</span><small>{n.client} · <When at={n.created_at} /></small>
              </Link>
            </li>
          ))}</ul>
        </div>
      ),
    },
    { name: "Assistant", label: "Assistant and search", icon: <Sparkles size={21} aria-hidden />, render: () => (
      <FinderPanel title="Search all clients" items={[...pages, { key: "help", label: "Help & Support", href: destination("help"), icon: CircleHelp }]} current={current} searchRecords={search}
        ask={info.clients.length > 0 && <button className="ask-project" onClick={() => launch.current?.()} aria-haspopup="dialog"><span className="ask-star" aria-hidden />{selected ? "Ask about " + selected.accountName : "Ask about a client"}</button>} />
    ) },
    {
      name: "Account", label: `Account: ${info.user.displayName}. Client: ${shown?.accountName ?? "all clients"}`, icon: <UserRound size={21} aria-hidden />,
      render: (close) => (
        <div>
          <div className="ag-who">{info.user.displayName}<small>{info.isAdmin ? "Agency admin" : info.isManager ? "Project manager" : "Agency team"}</small></div>
          {info.clients.length > 0 && <ClientSwitch selected={shown?.accountName} rows={clientRows} portal={shown && `/w/${shown.accountId}/overview`} onPick={close} />}
          <AccountOptions items={account.map((e) => (e.onSelect ? { ...e, onSelect: () => { close(); e.onSelect?.(); } } : e))} />
        </div>
      ),
    },
  ];

  return (
    <Ctx.Provider value={value}>
      <DragHand />
      <PortalBoot kind="agency" />
      <a className="skip" href="#main">Skip to content</a>
      <Navigation brand={{ label: <>{PRODUCT}<span>.</span></>, href: "/agency/today", aria: "Go to Overview" }} home={{ label: "Overview", href: home }} menus={menus} utilities={utilities} current={current} currentGroup={currentGroup} suppress={assistantOpen} />
      <main id="main" className="main ag" tabIndex={-1}>
        <KitView>{children}</KitView>
      </main>
      <AgencyAssistant key={selected?.accountId ?? "all"} accounts={info.clients} selected={selected} launch={launch} onOpenChange={setAssistantOpen} />
      <Notice note={note} onDone={() => setNote(null)} />
    </Ctx.Provider>
  );
}

/** What just happened, above any open panel. Errors stay until the next action or a click. */
function Notice({ note, onDone }: { note: { text: string; tone: "ok" | "error"; n: number } | null; onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!note || !el) return;
    // Re-opening moves it to the front of the top layer, over a dialog.
    el.hidePopover?.();
    el.showPopover?.();
    const t = note.tone === "ok" ? setTimeout(onDone, 4500) : undefined;
    return () => clearTimeout(t);
  }, [note, onDone]);
  return (
    <div ref={ref} popover="manual" className="ag-toast" data-tone={note?.tone} role={note?.tone === "error" ? "alert" : "status"} onClick={onDone} hidden={!note}>
      {note?.tone === "error" ? <CircleAlert size={18} aria-hidden /> : <CircleCheck size={18} aria-hidden />}<span>{note?.text}</span>
    </div>
  );
}
