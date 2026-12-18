"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarDays, ChevronRight, CircleCheck, Clock, FolderOpen, Inbox, Milestone } from "lucide-react";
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
  blockers: { id: string; cause: string; next_action: string; side: string; due_at: string; project: string }[];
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
    { label: "Active projects", value: data.projects.length, detail: "In this workspace" },
    { label: "Pending reviews", value: metrics.pendingReviews, detail: "Awaiting a decision" },
    { label: "Revision rounds", value: data.revisionTotal, detail: "All time" },
    { label: "Tasks completed", value: metrics.completedInPeriod, detail: "This month" },
    rate("On-time inputs", metrics.onTimeInputs),
    rate("First-pass approval", metrics.firstPassApproval),
  ];

  return (
    <dl className={`metrics ${styles.metrics}`} aria-label="Workspace metrics">
      {items.map(({ label, value, detail }) => (
        <div className="stat" key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
          <dd>{detail}</dd>
        </div>
      ))}
    </dl>
  );
}

function Projects({ projects, base }: { projects: Overview["projects"]; base: string }) {
  return (
    <section className={styles.panel} aria-labelledby="pj">
      <div className={styles.heading}>
        <h2 id="pj">Projects</h2>
        <Link className="btn sm" href={`${base}/projects`}><FolderOpen size={16} aria-hidden />All projects</Link>
      </div>
      {projects.length === 0 ? <p className={styles.note}>No shared projects yet.</p> : (
        <>
          <div className={`${styles.project} ${styles.labels}`} aria-hidden>
            <span>Project</span><span>Shared tasks</span><span>In review</span><span>Blockers</span>
          </div>
          {projects.map((project) => {
            const { task_done: done, task_total: total } = project;
            return (
              <Link key={project.id} className={styles.project} href={`${base}/projects/${project.id}`}>
                <span className={styles.name}>{project.name}</span>
                <span className={styles.progress}>
                  {total > 0 ? (
                    <>
                      <span className="pbar"><span style={{ width: `${100 * done / total}%` }} /></span>
                      <span>{done} / {total}<span className="sr-only"> shared tasks completed</span></span>
                    </>
                  ) : "No shared tasks"}
                </span>
                <span>{project.pending_reviews}<span className={styles.unit}> in review</span></span>
                <span>{project.open_blockers}<span className={styles.unit}> {project.open_blockers === 1 ? "blocker" : "blockers"}</span></span>
                <ChevronRight size={17} aria-hidden />
              </Link>
            );
          })}
        </>
      )}
    </section>
  );
}

export default function OverviewPage() {
  const acct = useAccount();
  const q = useQuery({ queryKey: ["overview", acct.accountId], queryFn: () => api<Overview>(`/api/portal/clients/${acct.accountId}/overview`), refetchInterval: 30_000 });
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
          <section className={`${styles.panel} ${styles.attention}`} aria-labelledby="attn">
            <div className={styles.heading}>
              <div>
                <h2 id="attn">Needs your attention</h2>
                {!q.data.actions.length && <p className={styles.note}><CircleCheck size={17} aria-hidden />Nothing is waiting on you right now.</p>}
              </div>
              <Link className={`btn ${q.data.actions.length ? "sm" : "primary"}`} href={`${base}/inbox?tab=actions`}>
                <Inbox size={17} aria-hidden />All pending actions
              </Link>
            </div>
            {q.data.actions.length > 0 && (
              <ul className={styles.rows}>
                {q.data.actions.map((a) => (
                  <li key={a.kind + a.id} className={styles.action}>
                    <div>
                      <div className="row">
                        {a.overdue && <span className="badge red"><AlertTriangle size={11} aria-hidden /> Overdue</span>}
                        <strong>{a.title}</strong>
                      </div>
                      <div className="small muted">
                        {a.project && <>{a.project} · </>}Owner: {a.owner} · {a.consequence}
                        {a.dueAt && <> · Due <When at={a.dueAt} tz={acct.timezone} /></>}
                      </div>
                    </div>
                    <Link className="btn primary" href={a.link}>{a.nextAction}</Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <Metrics data={q.data} />
          <Projects projects={q.data.projects} base={base} />

          <div className={styles.split}>
            <section className={styles.panel} aria-labelledby="n7">
              <div className={styles.heading}>
                <h2 id="n7">Next seven days</h2>
                <Link className="btn sm" href={`${base}/calendar`}><CalendarDays size={16} aria-hidden />Calendar</Link>
              </div>
              {q.data.next7.length === 0 ? <p className={styles.note}>No shared dates in the next seven days.</p> : (
                <ul className={styles.rows}>
                  {q.data.next7.map((e) => (
                    <li key={e.kind + e.id} className="spread">
                      <div><Link href={e.link}>{e.title}</Link><div className="small muted">{e.project}</div></div>
                      <span className={styles.updated}><Clock size={14} aria-hidden /><When at={e.at} tz={acct.timezone} /></span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className={styles.panel} aria-labelledby="blk">
              <div className={styles.heading}>
                <h2 id="blk">Blockers</h2>
                <Link className="btn sm" href={`${base}/timeline`}><Milestone size={16} aria-hidden />Timeline</Link>
              </div>
              {q.data.blockers.length === 0 ? <p className={styles.note}>No open blockers.</p> : (
                <ul className={styles.rows}>
                  {q.data.blockers.map((b) => (
                    <li key={b.id}>
                      <div className="row"><span className={`badge ${b.side === "client" ? "client" : "agency"}`}>Waiting on {b.side}</span><strong>{b.cause}</strong></div>
                      <div className="small muted">{b.project} · Next: {b.next_action} · Original deadline <When at={b.due_at} tz={acct.timezone} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );
}
