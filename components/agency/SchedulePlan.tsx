"use client";
// "What moves if this moves?" The client's what-if chart (components/gantt, unchanged) over one project's tasks, with
// the agency's private ones included. A moved bar is only a question. "Set this date" opens the task with that day
// filled in, and nothing is saved until someone saves it there or the client accepts it.
import Link from "next/link";
import { useMemo, useState } from "react";
import { Gantt } from "@/components/gantt/Gantt";
import { compare, long, plan, toIso, workingDays, type GanttTask, type Moves } from "@/components/gantt/schedule";
import { ganttCalendar, localDay } from "@/lib/shared/campaign-plan";
import type { Reply } from "@/lib/shared/json";
import type { scheduleView } from "@/lib/server/services/agency/schedule";
import "./tools.css";

type View = Reply<typeof scheduleView>;

export function SchedulePlan({ d, project, pick, setDate, real }: { d: View; /** Realistic finishes by task, where they differ. */ real: Record<string, string>; project: string | null; pick: (id: string) => void; setDate: (task: string, day: string) => void }) {
  const [moves, setMoves] = useState<Moves>({});
  const calendar = useMemo(() => { const c = d.calendar && ganttCalendar(d.calendar); return c?.workdays.length ? c : null; }, [d.calendar]);
  const now = d.projects.find((p) => p.id === project && d.tasks.some((t) => t.projectId === p.id))
    ?? d.projects.find((p) => d.tasks.some((t) => t.projectId === p.id && !["complete", "cancelled"].includes(t.stage))) ?? d.projects.find((p) => d.tasks.some((t) => t.projectId === p.id));
  const tasks: GanttTask[] = useMemo(() => {
    if (!calendar) return [];
    const day = (iso: string | null) => (iso ? localDay(new Date(iso).toISOString(), d.timezone) : undefined);
    return d.tasks.filter((t) => t.projectId === now?.id && t.stage !== "cancelled").flatMap((t) => {
      const end = day(t.actual ?? t.forecast);
      if (end === undefined) return [];
      const planned = day(t.plannedStart), start = Math.min(day(t.forecastStart) ?? planned ?? end, end), original = day(t.original), days = Math.max(1, workingDays(start, end, calendar));
      return [{ id: t.id, title: t.title, side: t.side === "client" ? "client" as const : "agency" as const, workstream: t.shared ? t.workstream : `${t.workstream} · private`, start, days, dependsOn: t.dependsOn, baseline: { start, end, days },
        original: original === undefined ? undefined : { start: planned ?? original, end: original }, agreed: day(t.agreed), actual: day(t.actual), realistic: day(real[t.id] ?? null) }];
    });
  }, [calendar, d.tasks, d.timezone, now?.id, real]);
  const moved = useMemo(() => {
    if (!calendar || !Object.keys(moves).length) return [];
    const { changed } = compare(tasks, plan(tasks, {}, calendar).spans, plan(tasks, moves, calendar).spans, calendar);
    return changed.filter((c) => moves[c.id] && c.before.end !== c.after.end).map((c) => ({ ...c, title: tasks.find((t) => t.id === c.id)!.title, others: changed.filter((x) => !moves[x.id]).length }));
  }, [tasks, moves, calendar]);

  if (!calendar) return <div className="empty">This client needs a working calendar before a plan can be drawn. {d.isPM && <Link href={`/agency/admin?client=${d.client.id}`}>Set it</Link>}</div>;
  if (!now) return <div className="empty">No tasks yet. <Link href={`/w/${d.client.id}/projects`}>Create a project</Link></div>;
  const missing = d.tasks.filter((t) => t.projectId === now.id && t.stage !== "cancelled").length - tasks.length;
  return (
    <div className="at-plan">
      <div className="ag-bar">
        <label className="ag-filter"><span>Project</span><select value={now.id} onChange={(e) => { setMoves({}); pick(e.target.value); }}>{d.projects.filter((p) => d.tasks.some((t) => t.projectId === p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <span className="ag-meta">Drag a bar to see what else moves. Nothing is saved here.</span>
      </div>
      {tasks.length ? <Gantt key={now.id} tasks={tasks} calendar={calendar} today={localDay(d.asOf, d.timezone)} moves={moves} onMoves={setMoves} /> : <div className="empty">No task in this project has a date to draw yet.</div>}
      {missing > 0 && tasks.length > 0 && <p className="ag-meta">{missing} {missing === 1 ? "task has" : "tasks have"} no forecast yet, so {missing === 1 ? "it isn’t" : "they aren’t"} on the chart.</p>}
      {moved.length > 0 && (
        <div className="at-moved" role="status">
          <ul>{moved.map((m) => (
            <li key={m.id}><span><strong>{m.title}</strong><small>Finishes {long(m.after.end)} instead of {long(m.before.end)}</small></span><button type="button" className="btn sm primary" onClick={() => setDate(m.id, toIso(m.after.end))}>Set this date</button></li>
          ))}</ul>
          <p className="ag-meta">{moved[0].others ? `${moved[0].others} other ${moved[0].others === 1 ? "task moves" : "tasks move"} too.` : "Nothing else moves."} <button type="button" className="ag-link" onClick={() => setMoves({})}>Put everything back</button></p>
        </div>
      )}
    </div>
  );
}
