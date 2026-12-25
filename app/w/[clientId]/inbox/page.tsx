"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { inPage } from "@/lib/client/in-page";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import { useAccount, useInbox } from "@/components/Shell";
import { Empty, ErrorState, Loading, PageHead, When } from "@/components/ui";
import { ThreadView } from "@/components/ThreadView";
import { ActionQueue, RemindersTab } from "@/components/InboxExtras";

const TABS = [["actions", "Pending actions"], ["chats", "All chats"], ["notifications", "Notifications"], ["mentions", "Mentions"], ["reminders", "Reminders"]] as const;

export default function InboxPage() {
  const acct = useAccount();
  const sp = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const tab = (TABS.find(([k]) => k === sp.get("tab"))?.[0] ?? (sp.get("thread") ? "chats" : "actions")) as (typeof TABS)[number][0];
  const threadId = sp.get("thread");
  const [search, setSearch] = useState("");
  const q = useInbox();
  const go = (p: Record<string, string>) => inPage.push(`/w/${acct.accountId}/inbox?${new URLSearchParams(p).toString()}`);
  const notes = useMemo(() => (q.data?.notifications ?? []).filter((n) => (tab === "mentions" ? n.kind === "mention" : n.kind !== "mention")), [q.data, tab]);
  const threads = (q.data?.threads ?? []).filter((t) => !search || `${t.title} ${t.project_name}`.toLowerCase().includes(search.toLowerCase()));
  const openNote = async (id: string, link: string) => {
    await api(`/api/portal/clients/${acct.accountId}/notifications/${id}/read`, { method: "PATCH" }).catch(() => {});
    qc.invalidateQueries({ queryKey: ["inbox", acct.accountId] });
    router.push(link.startsWith(`/w/${acct.accountId}/`) ? link : `/w/${acct.accountId}/overview`);
  };
  const count = (k: string) => (k === "actions" ? q.data?.actions.length : k === "chats" ? q.data?.unread.conversations : k === "notifications" ? q.data?.unread.notifications : k === "mentions" ? q.data?.unread.mentions : 0) ?? 0;
  return (
    <>
      <PageHead eyebrow="Inbox" title="Inbox" />
      <div className="tabs" role="tablist">
        {TABS.map(([k, l]) => <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => go({ tab: k })}>{l}{count(k) > 0 && <span className="count">{count(k)}</span>}</button>)}
      </div>
      <div style={{ marginTop: 16 }}>
        {q.isLoading && <Loading />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data && tab === "actions" && (q.data.actions.length === 0 ? <Empty>Nothing is waiting on you.</Empty> : <ActionQueue actions={q.data.actions} />)}
        {tab === "reminders" && <RemindersTab />}
        {q.data && (tab === "notifications" || tab === "mentions") && (notes.length === 0 ? <Empty>No {tab} yet.</Empty> : (
          <ul className="list card">
            {notes.map((n) => (
              <li key={n.id} className="spread">
                <div>{!n.read_at && <span className="badge pink" style={{ marginRight: 8 }}>New</span>}<strong>{n.title}</strong><div className="small muted">{n.body} · <When at={n.created_at} tz={acct.timezone} /></div></div>
                <button className="btn sm" onClick={() => openNote(n.id, n.link)}>Open</button>
              </li>
            ))}
          </ul>
        ))}
        {q.data && tab === "chats" && (
          <div className="grid inbox-conversations" data-open={!!threadId}>
            <div className="card stack">
              <label className="sr-only" htmlFor="ts">Search conversations</label>
              <input id="ts" className="input" placeholder="Search conversations" value={search} onChange={(e) => setSearch(e.target.value)} />
              {threads.length === 0 ? <p className="small muted">No conversations.</p> : (
                <ul className="list">
                  {threads.map((t) => (
                    <li key={t.id}>
                      <button className="btn ghost sm" style={{ width: "100%", justifyContent: "space-between", textAlign: "left" }} aria-current={threadId === t.id} onClick={() => go({ tab: "chats", thread: t.id })}>
                        <span><strong>{t.title}</strong><span className="small muted"> · {t.project_name}</span></span>
                        {t.unread > 0 && <span className="badge pink">{t.unread}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="card">
              {threadId && <button className="btn sm back-to-chats" onClick={()=>go({tab:"chats"})}>← All chats</button>}
              {threadId ? (() => {
                const t = q.data.threads.find((x) => x.id === threadId);
                return t ? (
                  <>
                    <div className="spread"><h2 style={{ margin: 0 }}>{t.title}</h2>{t.deliverable_id && <Link className="btn sm" href={`/w/${acct.accountId}/approvals/${t.deliverable_id}?version=${t.pin_version_id ?? t.anchor_id}${t.anchor_kind === "pin" ? `&pin=${t.anchor_id}` : ""}`}>Open version</Link>}</div>
                    <ThreadView key={t.id} threadId={t.id} />
                  </>
                ) : <ErrorState error={{}} />;
              })() : <Empty>Choose a conversation.</Empty>}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
