"use client";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarDays, Clock, Inbox, Milestone, RefreshCw } from "lucide-react";
import { api } from "@/lib/client/api";
import type { Reply } from "@/lib/shared/json";
import type { agencyOverview } from "@/lib/server/services/agency/overview";
import type { today } from "@/lib/server/services/agency/today";
import { AGENCY_QUEUE, agencyLink, ALL_LEAVES } from "@/lib/shared/routes";
import { Lane, MetricStrip, Projects, WorkCard } from "@/components/OverviewPanels";
import { sharedLink } from "@/components/Shell";
import { ErrorState, Loading, When } from "@/components/ui";
import styles from "@/app/w/[clientId]/overview/overview.module.css";
import { useAgency } from "./AgencyShell";
import { AgencyHead, Due, NoClients, useClient } from "./ui";
import { useReveal } from "./motion";

export function Overview() {
  const { clients, user } = useAgency();
  const { client } = useClient();
  const id = client?.accountId;
  const single = id ?? (clients.length === 1 ? clients[0].accountId : undefined);
  const query = id ? "?client=" + id : "";
  const shared = (key: string) => sharedLink(ALL_LEAVES.find(leaf => leaf.key === key)!, single);
  const portfolio = useQuery({
    queryKey: ["agency", "overview", id ?? "all"], enabled: !!clients.length,
    queryFn: () => api<Reply<typeof agencyOverview>>("/api/portal/agency/overview" + query),
    refetchInterval: 60_000,
  });
  const work = useQuery({
    queryKey: ["agency", "today", id ?? "all"], enabled: !!clients.length,
    queryFn: () => api<Reply<typeof today>>("/api/portal/agency/today" + query),
    refetchInterval: 30_000,
  });
  const d = portfolio.data;
  const [everything, setEverything] = useState(false);
  // Projects that are stuck come first, then those waiting on a decision, then the least finished.
  const projects = [...(d?.projects ?? [])].sort((a, b) => b.open_blockers - a.open_blockers || b.pending_reviews - a.pending_reviews || a.task_done / (a.task_total || 1) - b.task_done / (b.task_total || 1));
  const actions = work.data?.items.filter(i => i.mine) ?? [];
  const queue = agencyLink(AGENCY_QUEUE, id);
  const root = useRef<HTMLDivElement>(null);
  const ready = !!d && !!work.data;
  useReveal(root, ready, id);
  const refresh = () => { void portfolio.refetch(); void work.refetch(); };
  const busy = portfolio.isFetching || work.isFetching;
  return (
    <>
      <AgencyHead eyebrow={client?.accountName ?? "Agency workspace"} title={`Hello, ${user.displayName.trim().split(/\s+/)[0]}`}>
        {d && <button className={`btn sm ghost ${styles.updated}`} type="button" aria-label="Refresh overview" disabled={busy} onClick={refresh}>
          {busy ? <RefreshCw size={15} aria-hidden /> : <Clock size={15} aria-hidden />} Updated <When at={d.asOf} tz={client?.timezone} />
        </button>}
      </AgencyHead>
      {!clients.length ? <NoClients /> : <>
        {(portfolio.isError || work.isError) && <ErrorState error={portfolio.error ?? work.error} onRetry={refresh} />}
        {!ready && (portfolio.isLoading || work.isLoading) && <Loading lines={6} />}
        {d && work.data && (
          <div className={styles.dashboard} ref={root}>
            <div className={styles.board}>
              <Lane id="attn" title="Needs your attention" empty="Nothing is waiting on you right now."
                destination={queue} shortcut="All pending actions" moreLabel="More actions">
                {actions.map(i => (
                  <WorkCard key={i.key} href={i.canAssign || !i.link ? queue + "&item=" + encodeURIComponent(i.key) : i.link}
                    title={i.title} icon={i.bucket === "overdue" ? <AlertTriangle size={16} /> : <Inbox size={16} />}
                    meta={<>{!single && <>{i.client} · </>}{i.detail}</>}>
                    <div className="ag-card-foot">{i.due && <span><Due at={i.due} now={work.data!.asOf} tz={clients.find(c => c.accountId === i.clientId)?.timezone} /></span>}
                      <span className={styles.actionLabel}>{i.action}</span>
                    </div>
                  </WorkCard>
                ))}
              </Lane>
              <Lane id="n7" title="Next seven days" empty="No dates in the next seven days."
                destination={agencyLink("/agency/calendar", id)} shortcut="Calendar" moreLabel="More dates">
                {d.next7.map(e => (
                  <WorkCard key={e.kind + e.id} href={e.link} title={e.title} icon={<CalendarDays size={16} />}
                    meta={<>{!single && <>{e.client} · </>}{e.project && <>{e.project} · </>}<When at={e.at} tz={e.timezone} /></>} />
                ))}
              </Lane>
              <Lane id="blk" title="Blockers" empty="No open blockers." destination={shared("timeline")} shortcut="Timeline" moreLabel="More blockers">
                {d.blockers.map(b => (
                  <WorkCard key={b.id} title={b.cause} href={b.link} icon={<Milestone size={16} />}
                    meta={<>{!single && <>{b.client} · </>}{b.project} · Waiting on {b.side}</>}>
                    <div className={styles.cardMeta}>Needed by <When at={b.due_at} tz={b.timezone} /></div>
                    <span className={styles.actionLabel}>{b.next_action}</span>
                  </WorkCard>
                ))}
              </Lane>
            </div>
            <div className="at-projects">
              <Projects projects={everything ? projects : projects.slice(0, 6)} agency href={shared("projects")} />
              {projects.length > 6 && <button type="button" className="btn sm" aria-expanded={everything} onClick={() => setEverything(!everything)}>{everything ? "Show the first six" : `Show all ${projects.length} projects`}</button>}
            </div>
            <MetricStrip items={[
              { label: "Clients", value: d.totals.clients, detail: "In this view" },
              { label: "Projects", value: d.totals.projects, detail: "Including private work" },
              { label: "Pending reviews", value: d.totals.reviews, detail: "Awaiting a decision" },
              { label: "Revision rounds", value: d.totals.revisions ?? "—", detail: "All time" },
              { label: "Upcoming dates", value: d.totals.dates, detail: "Next seven days" },
              { label: "Open blockers", value: d.totals.blockers, detail: "Across these projects" },
            ]} />
          </div>
        )}
      </>}
    </>
  );
}
