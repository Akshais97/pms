"use client";
import { Lane, WorkCard, Projects, MetricStrip } from "@/components/OverviewPanels";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarDays, Clock, Inbox, Milestone } from "lucide-react";
import { api } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { ErrorState, Loading, PageHead, When } from "@/components/ui";

import styles from "./overview.module.css";

type Overview = {
  asOf: string;
  actions: { kind: string; id: string; title: string; project: string | null; owner: string; consequence: string; nextAction: string; dueAt: string | null; overdue: boolean; link: string }[];
  projects: { id: string; name: string; period: string | null; task_total: number; task_done: number; pending_reviews: number; open_blockers: number }[];
  next7: { kind: string; id: string; title: string; project: string | null; at: string; link: string }[];
  metrics: { completedInPeriod: number; pendingReviews: number; firstPassApproval: { value: number; numerator: number; denominator: number } | null; onTimeInputs: { value: number; numerator: number; denominator: number } | null };
  blockers: { id: string; cause: string; next_action: string; side: string; due_at: string; project: string; link: string }[];
  revisionTotal: number;
};

function Metrics({ data }: { data: Overview }) {
  const { metrics } = data;
  const rate = (label: string, ratio: Overview["metrics"]["onTimeInputs"]) => ({
    label,
    value: ratio ? `${Math.round(ratio.value * 1000) / 10}%` : "—",
    detail: ratio ? `${ratio.numerator} of ${ratio.denominator} this month` : "None eligible this month",
  });
  const items = [
    { label: "Projects", value: data.projects.length, detail: "In this workspace" },
    { label: "Pending reviews", value: metrics.pendingReviews, detail: "Awaiting a decision" },
    { label: "Revision rounds", value: data.revisionTotal, detail: "All time" },
    { label: "Tasks completed", value: metrics.completedInPeriod, detail: "This month" },
    rate("On-time inputs", metrics.onTimeInputs),
    rate("First-pass approval", metrics.firstPassApproval),
  ];

  return <MetricStrip items={items} />;
}

export default function OverviewPage() {
  const acct = useAccount();
  const q = useQuery({
    queryKey: ["overview", acct.accountId],
    queryFn: () => api<Overview>(`/api/portal/clients/${acct.accountId}/overview`),
    refetchOnMount: "always",
    refetchInterval: 30_000,
  });
  const base = `/w/${acct.accountId}`;
  return (
    <>
      <PageHead eyebrow={acct.accountName} title={`Hello, ${acct.user.displayName.split(" ")[0]}`}>
        {q.data && <span className={styles.updated}><Clock size={15} aria-hidden />Updated <When at={q.data.asOf} tz={acct.timezone} /></span>}
      </PageHead>
      {q.isLoading && <Loading lines={6} />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (
        <div className={styles.dashboard}>
          <div className={styles.board}>
            <Lane id="attn" title="Needs your attention" empty="Nothing is waiting on you right now."
              destination={`${base}/inbox?tab=actions`} shortcut="All pending actions" moreLabel="More actions">
              {q.data.actions.map(a => (
                <WorkCard key={a.kind + a.id} href={a.link} title={a.title}
                  icon={a.overdue ? <AlertTriangle size={16} /> : <Inbox size={16} />}
                  meta={<>{a.project && <>{a.project} · </>}Owner: {a.owner}</>}>
                  {a.dueAt && <div className={styles.cardMeta}>
                    {a.overdue ? <span className={styles.overdue}>Overdue</span> : "Due"} <When at={a.dueAt} tz={acct.timezone} />
                  </div>}
                  {!a.dueAt && a.overdue && <div className={styles.overdue}>Overdue</div>}
                  <div className={styles.cardMeta}>{a.consequence}</div>
                  <span className={styles.actionLabel}>{a.nextAction}</span>
                </WorkCard>
              ))}
            </Lane>

            <Lane id="n7" title="Next seven days" empty="No shared dates in the next seven days."
              destination={`${base}/calendar`} shortcut="Calendar" moreLabel="More dates">
              {q.data.next7.map(e => (
                <WorkCard key={e.kind + e.id} href={e.link} title={e.title} icon={<CalendarDays size={16} />}
                  meta={<>{e.project && <>{e.project} · </>}<When at={e.at} tz={acct.timezone} /></>} />
              ))}
            </Lane>

            <Lane id="blk" title="Blockers" empty="No open blockers."
              destination={`${base}/timeline#blockers`} shortcut="Timeline" moreLabel="More blockers">
              {q.data.blockers.map(b => (
                <WorkCard key={b.id} href={b.link} title={b.cause} icon={<Milestone size={16} />}
                  meta={<>{b.project} · <span className={`badge ${b.side === "client" ? "client" : b.side === "agency" ? "agency" : ""}`}>Waiting on {b.side}</span></>}>
                  <div className={styles.cardMeta}>Needed by <When at={b.due_at} tz={acct.timezone} /></div>
                  <span className={styles.actionLabel}>{b.next_action}</span>
                </WorkCard>
              ))}
            </Lane>
          </div>
          <Projects projects={q.data.projects} href={`${base}/projects`} />
          <Metrics data={q.data} />
        </div>
      )}
    </>
  );
}
