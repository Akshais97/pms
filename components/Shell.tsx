"use client";
import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { PRODUCT } from "@/lib/shared/brand";
import { usePathname, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AtSign, Bell, Briefcase, CalendarCheck, CalendarDays, ChartNoAxesCombined, CircleHelp, ClipboardList, Clock3, Cookie, FileCheck2, FolderOpen, Inbox, LayoutGrid, ListChecks,
  GanttChart, Radar, ScanSearch, LogOut, MessagesSquare, Moon, PanelsTopLeft, Route, Sparkles, SquareCheck, UserRound, Users, Wrench,
  Building2, CalendarClock, ChartColumn, KanbanSquare, ListTodo, ReceiptText, Scale, Settings2, UsersRound,
} from "lucide-react";
import { api } from "@/lib/client/api";
import { AGENCY_GROUPS, AGENCY_QUEUE, agencyLink, wPath, INBOX_NAV, NAV, ALL_LEAVES, type NavLeaf } from "@/lib/shared/routes";
import { ClientSwitch } from "@/components/agency/ClientSwitch";
import Navigation, { FinderPanel, type KitIcon, type KitItem, type KitMenu } from "./kit/Navigation";
import { AskProject, AssistantProvider } from "./kit/Assistant";
import { KitView } from "./kit/View";
import { DragHand } from "./drag/DragHand";
import { PortalBoot } from "./startup/PortalBoot";
import { currentTheme, switchTheme } from "./theme/theme";
import { setPreferenceCookie, useConsent } from "./CookieConsent";

export type AccountInfo = {
  accountId: string;
  accountName: string;
  campaignMonth?: string;
  timezone: string;
  role: string;
  isAgency: boolean;
  isPM: boolean;
  canApprove: boolean;
  canCommercial: boolean;
  canAdmin: boolean;
  user: { id: string; displayName: string };
  accounts: { id: string; name: string }[];
};

const Ctx = createContext<AccountInfo | null>(null);
/** Lets the agency workspace reuse a client's components for one chosen client. */
export const AccountProvider = Ctx.Provider;
export function useAccount() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAccount outside Shell");
  return v;
}

export type InboxData = {
  actions: { kind: string; id: string; title: string; project: string | null; owner: string; consequence: string; nextAction: string; dueAt: string | null; overdue: boolean; link: string }[];
  notifications: { id: string; kind: string; title: string; body: string; link: string; read_at: string | null; created_at: string }[];
  threads: { id: string; title: string; anchor_kind: string; project_name: string; project_id: string; unread: number; last_seq: number; last_at: string | null; deliverable_id: string | null; pin_version_id: string | null; anchor_id: string }[];
  unread: { conversations: number; notifications: number; mentions: number };
  asOf: string;
};

const noSubscription = () => () => {};

/**
 * Shared badge/queue query. 30 s polling, paused while the tab is hidden (TanStack default).
 * The menu hydrates before the page and can fill the cache first, so a component that is still hydrating
 * reports "loading" to match the server's HTML.
 */
export function useInbox() {
  const { accountId } = useAccount();
  const hydrated = useSyncExternalStore(noSubscription, () => true, () => false);
  const { data, isLoading, isError, error, refetch } = useQuery({ queryKey: ["inbox", accountId], queryFn: () => api<InboxData>(`/api/portal/clients/${accountId}/inbox`), refetchInterval: 30_000 });
  return { data: hydrated ? data : undefined, isLoading: !hydrated || isLoading, isError: hydrated && isError, error, refetch };
}

export const AGENCY_ICONS: Record<string, KitIcon> = { today: ListTodo, clients: Building2, intake: Inbox, production: KanbanSquare, schedule: CalendarClock, commercial: ReceiptText, team: UsersRound, reporting: ChartColumn, delays: Scale, admin: Settings2 };

/** Icons from files/app/links.ts, keyed by the route registry. */
const ICONS: Record<string, KitIcon> = {
  overview: LayoutGrid, approvals: SquareCheck, briefs: ClipboardList, projects: PanelsTopLeft, timeline: Route, scope: FileCheck2, calendar: CalendarDays, campaigns: CalendarCheck,
  gantt: GanttChart, risk: Radar, quality: ScanSearch, "social-report": ChartNoAxesCombined,
  files: FolderOpen, meetings: Users, reports: ChartNoAxesCombined, inbox: MessagesSquare, notifications: Bell, mentions: AtSign, reminders: Clock3, "pending-actions": ListChecks, help: CircleHelp, agency: Wrench,
};

/** Use only authorised account IDs. A portfolio link can defer an account-specific choice. */
export function sharedLink(leaf: NavLeaf, accountId?: string) {
  return accountId ? wPath(accountId, leaf.path) : "/agency/open?to=" + encodeURIComponent(leaf.key);
}

export function agencyMenus(manager: boolean, selected?: string, sole?: string): KitMenu[] {
  return AGENCY_GROUPS.map(group => ({
    name: group.label,
    items: group.items.filter(a => !a.managerOnly || manager).map(a => {
      const internal = a.path.startsWith("/agency/");
      return {
        key: a.key, label: a.label,
        icon: internal ? AGENCY_ICONS[a.key] ?? ICONS[a.key] : ICONS[a.key],
        href: internal ? agencyLink(a.path, selected) : sharedLink(a, selected ?? sole),
      };
    }),
    action: group.key === "approvals" ? { label: "View pending actions", href: agencyLink(AGENCY_QUEUE, selected) } : undefined,
  }));
}

export function Shell({ info, children }: { info: AccountInfo; children: React.ReactNode }) {
  const qc = useQueryClient();
  const base = `/w/${info.accountId}`;
  const pathname = usePathname();
  const sp = useSearchParams();
  const { open: openConsent, consent } = useConsent();
  const [assistantOpen, setAssistantOpen] = useState(false);

  // Remember the last workspace on this device (a preference cookie, only with consent).
  useEffect(() => {
    if (consent.preferences) setPreferenceCookie("pp_last", info.accountId);
  }, [consent.preferences, info.accountId]);

  const signOut = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    qc.clear();
    try {
      sessionStorage.clear();
    } catch {
      /* ignore */
    }
    window.location.assign("/");
  }, [qc]);

  const toggleTheme = () => {
    const next = currentTheme() === "dark" ? "light" : "dark";
    switchTheme(next, { from: document.activeElement });
    setPreferenceCookie("pp_theme", next);
  };

  const item = (key: string, label: string, path: string): KitItem => ({ key, label, href: base + path, icon: ICONS[key] ?? Briefcase });
  const groups = NAV.filter((g) => g.key !== "overview");
  const menus: KitMenu[] = info.isAgency ? agencyMenus(info.isPM, info.accountId) : groups.map((g) => ({
    name: g.label,
    items: g.items.filter(i => !i.agencyOnly || info.isAgency).map((i) => item(i.key, i.label, i.path)),
    action: g.key === "approvals" ? { label: "View pending actions", href: `${base}/inbox?tab=actions` } : undefined,
  }));

  // Current page and group, from the registry.
  const rest = pathname.slice(base.length) || "/overview";
  const tab = sp.get("tab") ?? (sp.has("thread") ? "chats" : null);
  const current = rest.startsWith("/inbox") ? (tab === "actions" || !tab ? "pending-actions" : tab === "chats" ? "inbox" : tab) : ALL_LEAVES.find((l) => !l.path.includes("?") && !l.path.includes("#") && (rest === l.path || rest.startsWith(l.path + "/")))?.key;
  const currentGroup = rest.startsWith("/inbox") ? "Inbox" : current === "team" ? "Account" : current === "help" ? "Assistant" : menus.find((m) => m.items?.some((i) => i.key === current))?.name;

  return (
    <Ctx.Provider value={info}>
      <DragHand />
      {!info.isAgency && <PortalBoot kind="client" />}
      <AssistantProvider accountId={info.accountId} accountName={info.accountName} agency={info.isAgency} onOpenChange={setAssistantOpen}>
        <a className="skip" href="#main">Skip to content</a>
        <ShellNav
          info={info} base={base} menus={menus} current={current} currentGroup={currentGroup} suppress={assistantOpen}
          item={item} onTheme={toggleTheme} onCookies={openConsent} onSignOut={signOut}
        />
        <main id="main" className="main" tabIndex={-1}>
          <KitView>{children}</KitView>
        </main>
      </AssistantProvider>
    </Ctx.Provider>
  );
}

function ShellNav({ info, base, menus, current, currentGroup, suppress, item, onTheme, onCookies, onSignOut }: {
  info: AccountInfo; base: string; menus: KitMenu[]; current?: string; currentGroup?: string; suppress: boolean;
  item: (key: string, label: string, path: string) => KitItem; onTheme: () => void; onCookies: () => void; onSignOut: () => void;
}) {
  const inbox = useInbox();
  const pending = inbox.data?.actions.length ?? 0;
  const unread = (inbox.data?.unread.conversations ?? 0) + (inbox.data?.unread.notifications ?? 0) + (inbox.data?.unread.mentions ?? 0);
  const total = pending + unread;
  const searchRecords = useCallback(
    async (q: string) => (await api<{ results: { kind: string; title: string; sub: string; href: string }[] }>(`/api/portal/clients/${info.accountId}/search?q=${encodeURIComponent(q)}`)).results,
    [info.accountId],
  );
  const pages = ALL_LEAVES.filter(l => !l.agencyOnly || info.isAgency).map(l=>item(l.key,l.label,l.path));
  const count = (key: string) =>
    key === "pending-actions" ? pending : key === "inbox" ? inbox.data?.unread.conversations ?? 0 : key === "notifications" ? inbox.data?.unread.notifications ?? 0 : key === "mentions" ? inbox.data?.unread.mentions ?? 0 : 0;
  const accountItems: KitItem[] = [
    ...(info.isAgency ? [item("overview", "Client overview", "/overview")] : info.accounts.filter((a) => a.id !== info.accountId).map((a) => ({ key: `acct-${a.id}`, label: `Switch to ${a.name}`, href: `/w/${a.id}/overview`, icon: Briefcase }))),
    item("team", "People on this account", "/team"),
    { key: "theme", label: "Light / dark theme", href: "#", icon: Moon, onSelect: onTheme },
    { key: "cookies", label: "Cookie settings", href: "#", icon: Cookie, onSelect: onCookies },
    item("help", "Help & Support", "/help"),
    { key: "signout", label: "Sign out", href: "#", icon: LogOut, onSelect: onSignOut },
  ];
  // Switching client keeps the agency on the page it is reading. A single project or brief has no twin, so its list opens.
  const path = ALL_LEAVES.find((l) => l.key === current)?.path ?? "/overview";
  const clientRows = info.accounts.length < 2 ? [] : [{ id: "all", name: "All clients", href: "/agency/today" }, ...info.accounts.filter((a) => a.id !== info.accountId).map((a) => ({ id: a.id, name: a.name, href: `/w/${a.id}${path}` }))];
  const utilities: KitMenu[] = [
    {
      name: "Inbox",
      label: `Inbox${total ? `, ${total} waiting` : ""}`,
      icon: <><Inbox size={21} aria-hidden />{total > 0 && <span className="count" aria-hidden>{Math.min(99, total)}</span>}</>,
      items: INBOX_NAV.map((l) => item(l.key, `${l.label}${count(l.key) ? ` (${count(l.key)})` : ""}`, l.path)),
    },
    {
      name: "Assistant",
      label: "Assistant and search",
      icon: <Sparkles size={21} aria-hidden />,
      render: () => <FinderPanel items={pages} current={current} ask={<AskProject />} searchRecords={searchRecords} />,
    },
    {
      name: "Account",
      label: `Account: ${info.user.displayName}${info.isAgency ? `. Client: ${info.accountName}` : ""}`,
      icon: <UserRound size={21} aria-hidden />,
      render: (close) => (
        <div>
          <div style={{ padding: "10px 10px 14px", textTransform: "uppercase" }}>
            {info.user.displayName}
            <div style={{ opacity: 0.6, marginTop: 6, fontSize: 12 }}>{!info.isAgency && `${info.accountName} · `}{info.role.replace(/_/g, " ")}</div>
          </div>
          {info.isAgency && <ClientSwitch selected={info.accountName} rows={clientRows} onPick={close} />}
          <AccountOptions items={accountItems.map(entry=>entry.onSelect ? {...entry,onSelect:()=>{close();entry.onSelect?.();}} : entry)} />
        </div>
      ),
    },
  ];
  return (
    <Navigation
      brand={{ label: <>{PRODUCT}<span>.</span></>, href: info.isAgency ? "/agency/today" : `${base}/overview`, aria: "Go to Overview" }}
      home={{ label: "Overview", href: info.isAgency ? agencyLink("/agency/today", info.accountId) : `${base}/overview` }}
      menus={menus}
      utilities={utilities}
      current={current}
      currentGroup={currentGroup}
      suppress={suppress}
    />
  );
}

export function AccountOptions({ items }: { items: KitItem[] }) {
  // Same markup as the kit's option list; buttons for actions, links for pages.
  return (
    <ul className="options">
      {items.map(({ key, label, href, icon: Icon, onSelect }) => (
        <li key={key}>
          {onSelect ? (
            <button type="button" className="option" style={{ width: "100%", textAlign: "left" }} onClick={onSelect}>
              <span className="tile"><Icon aria-hidden size={22} strokeWidth={1.5} /></span>
              <span className="text">{label}</span>
            </button>
          ) : (
            <a className="option" href={href}>
              <span className="tile"><Icon aria-hidden size={22} strokeWidth={1.5} /></span>
              <span className="text">{label}</span>
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}
