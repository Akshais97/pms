"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Temporal } from "@js-temporal/polyfill";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Gantt } from "@/components/gantt/Gantt";
import { long, workingDays, type Calendar, type Day, type GanttTask, type Moves } from "@/components/gantt/schedule";
import { useAccount } from "@/components/Shell";
import { Empty, ErrorState, Loading, PageHead } from "@/components/ui";
import { api, ApiClientError, errMsg, newRequestId } from "@/lib/client/api";
import { campaignPlan, ganttCalendar, localDay, WEEKDAYS } from "@/lib/shared/campaign-plan";
import type { timeline } from "@/lib/server/services/workspace";
import "./gantt-page.css";

type Data = Awaited<ReturnType<typeof timeline>>;

function Sandbox({ tasks, calendar, today, demo }: { tasks: GanttTask[]; calendar: Calendar; today: Day; demo?: boolean }) {
  const [moves, setMoves] = useState<Moves>({});
  return <Gantt tasks={tasks} calendar={calendar} today={today} moves={moves} onMoves={setMoves} demo={demo} />;
}

export default function GanttPage() {
  const account = useAccount();
  const base = `/w/${account.accountId}`;
  const prefix = `/api/portal/clients/${account.accountId}`;
  const projectFromUrl = useSearchParams().get("project") ?? "";
  // Live projects by default. The template view is a planning preview for a real upcoming month.
  const [view, setView] = useState<"campaign" | "live">("live");
  const [month, setMonth] = useState(() => Temporal.Now.plainDateISO(account.timezone).toPlainYearMonth().add({ months: 2 }).toString());
  const router = useRouter();
  const qc = useQueryClient();
  const rid = useRef(newRequestId());
  const [createErr, setCreateErr] = useState<{ text: string; existing?: string } | null>(null);
  const create = useMutation({
    mutationFn: () => api<{ id: string }>(`${prefix}/projects`, { method: "POST", json: { kind: "campaign", requestId: rid.current, period: month, published: true } }),
    onSuccess: (r) => { rid.current = newRequestId(); qc.invalidateQueries({ queryKey: ["gantt", account.accountId] }); qc.invalidateQueries({ queryKey: ["projects", account.accountId] }); router.push(`${base}/projects/${r.id}?tab=plan`); },
    onError: (e) => setCreateErr({ text: errMsg(e), existing: e instanceof ApiClientError ? (e.extra?.projectId as string | undefined) : undefined }),
  });
  const [project, setProject] = useState(projectFromUrl);
  const query = useQuery({ queryKey: ["gantt", account.accountId], queryFn: () => api<Data>(`${prefix}/timeline`) });
  const rawCalendar = query.data?.calendar ? ganttCalendar(query.data.calendar) : null;
  const calendar = rawCalendar?.workdays.length ? rawCalendar : null;
  const demoCalendar = calendar ?? WEEKDAYS;
  const demo = campaignPlan(month, demoCalendar, query.data?.campaignRules);
  const projectList = [...new Map(query.data?.tasks.map(t => [t.projectId, t.project])).entries()];
  const projectId = projectList.some(([id]) => id === project) ? project : projectList[0]?.[0];
  const toDay = (value: Date | string | null) => value ? localDay(new Date(value).toISOString(), account.timezone) : undefined;
  const liveTasks: GanttTask[] = query.data && calendar ? query.data.tasks
    .filter(task => task.projectId === projectId)
    .flatMap(task => {
      const end = toDay(task.actual ?? task.forecast);
      if (end === undefined) return [];
      const planned = toDay(task.plannedStart);
      const start = Math.min(toDay(task.forecastStart) ?? planned ?? end, end);
      const original = toDay(task.original);
      const days = Math.max(1, workingDays(start, end, calendar));
      return [{ id: task.id, title: task.title, side: task.side === "client" ? "client" : "agency",
        workstream: task.workstream, start, days, dependsOn: task.dependsOn, baseline: { start, end, days },
        original: original === undefined ? undefined : { start: planned ?? original, end: original },
        agreed: toDay(task.agreed), actual: toDay(task.actual) }];
    }) : [];

  return <>
    <PageHead eyebrow="Projects" title="Gantt Chart">
      <Link href={`${base}/timeline`} className="btn sm">Timeline & Blockers</Link>
    </PageHead>
    <div className="tabs gantt-tabs" role="group" aria-label="Schedule view">
      <button className="tab" aria-pressed={view === "live"} onClick={() => setView("live")}>Live projects</button>
      <button className="tab" aria-pressed={view === "campaign"} onClick={() => setView("campaign")}>Monthly campaign template</button>
    </div>
    {view === "campaign" ? query.isLoading ? <Loading /> : <div className="stack" style={{ marginTop: 16 }}>
      <div className="spread">
        <label className="field"><span className="label">Campaign month</span><input className="input" type="month" min="2020-01" max="2099-12" value={month}
          onChange={e => { if (/^(20[2-9]\d)-(0[1-9]|1[0-2])$/.test(e.target.value)) { setMonth(e.target.value); setCreateErr(null); rid.current = newRequestId(); } }} /></label>
        <span className="small muted">{calendar ? "Uses the account working calendar." : "Uses a Monday-to-Friday calendar."} A preview: nothing is saved until a project is created.</span>
        {account.isPM && <button className="btn primary" disabled={create.isPending} onClick={() => create.mutate()}>{create.isPending ? "Creating…" : "Create this month's campaign"}</button>}
      </div>
      {createErr && <div className="alert error" role="alert">{createErr.text} {createErr.existing && <Link href={`${base}/projects/${createErr.existing}?tab=plan`}>Open it</Link>}</div>}
      <Sandbox key={`${month}:${JSON.stringify(demoCalendar)}`} tasks={demo.steps} calendar={demoCalendar} today={demo.steps[0].start} demo />
      <section className="card stack" aria-labelledby="campaign-deadlines">
        <h2 id="campaign-deadlines">Campaign milestones</h2>
        {demo.notes.length > 0 && <div className="alert warn"><ul style={{ margin: 0 }}>{demo.notes.map(note => <li key={note}>{note}</li>)}</ul></div>}
        <div className="gantt-milestone-columns small muted" aria-hidden><span>Milestone</span><span>Responsibility</span><span>Calendar target</span><span>Working plan</span></div>
        <ul className="gantt-milestones">{demo.steps.map(step => <li className="gantt-milestone-row" key={step.id}>
          <div><strong>{step.title}</strong><p className="small muted">{step.description}</p></div>
          <span className="gantt-owner"><span className="gantt-mobile-label">Responsibility</span>{step.responsibility}</span>
          <span><span className="gantt-mobile-label">Calendar target</span>{long(step.ruleDate)}</span>
          <span><span className="gantt-mobile-label">Working plan</span>{long(step.reconciledDate)}</span>
        </li>)}</ul>
      </section>
    </div> : <div className="stack" style={{ marginTop: 16 }}>
      {query.isLoading && <Loading />}
      {query.isError && <ErrorState error={query.error} onRetry={() => query.refetch()} />}
      {query.data && !calendar && <Empty>The account working calendar is required to preview project schedules.</Empty>}
      {query.data?.problem && <div className="alert warn" role="status">{query.data.problem}</div>}
      {calendar && projectList.length > 0 && <label className="field"><span className="label">Project</span><select className="input" value={projectId} onChange={e => setProject(e.target.value)}>
        {projectList.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
      </select></label>}
      {calendar && liveTasks.length > 0 && query.data && <Sandbox key={projectId} tasks={liveTasks} calendar={calendar} today={localDay(query.data.asOf, account.timezone)} />}
      {calendar && !liveTasks.length && <Empty>{projectList.length ? "No forecast or actual dates for this project yet." : "No projects with scheduled tasks yet."}</Empty>}
      {liveTasks.length > 0 && <p className="small muted">Dragging is a what-if preview only. Saved dates change in the project&apos;s Plan tab{account.isAgency ? "" : " by your agency"} or through a date proposal.</p>}
    </div>}
  </>;
}
