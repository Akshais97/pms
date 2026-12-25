"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, ArrowRight, BellRing, Check, CircleAlert, ClipboardList, Eye, FilePenLine, Flag, Hourglass, MailWarning, MessageSquare, Play, ReceiptText, ScanSearch, Send, SquareCheck, Target, type LucideIcon } from "lucide-react";
import { api } from "@/lib/client/api";
import type { Reply } from "@/lib/shared/json";
import type { today, TodayGroup, TodayItem, TodayKind } from "@/lib/server/services/agency/today";
import { ErrorState, Loading } from "@/components/ui";
import { toDay } from "@/components/gantt/schedule";
import { agencyLink } from "@/lib/shared/routes";
import { Overview } from "./Overview";
import { useAgency } from "./AgencyShell";
import { DayLine, dayName, dayOf } from "./pictures";
import { AgencyHead, Due, NoClients, PersonSelect, Problem, Seg, useClient, useParams, useSave, Who } from "./ui";

type Data = Reply<typeof today>;
const ICON: Record<TodayKind, LucideIcon> = { task: Target, creative: FilePenLine, new_work: ReceiptText, follow_up: Flag, blocker: CircleAlert, failed_notice: MailWarning, brief: ClipboardList, internal_review: Eye, quality: ScanSearch, release: Send, message: MessageSquare, amendment: FilePenLine, change_request: ReceiptText, dispute: CircleAlert, chase_brief: BellRing, chase_review: Hourglass, invitation: CalendarClock };
const BUCKETS = [["overdue", "Overdue"], ["today", "Today"], ["week", "Next 7 days"], ["later", "Later"], ["none", "No date set"]] as const;
const GROUPS: { id: TodayGroup | "all"; label: string }[] = [{ id: "all", label: "Everything" }, { id: "tasks", label: "Work" }, { id: "reviews", label: "Reviews" }, { id: "feedback", label: "Feedback" }, { id: "client", label: "With the client" }];

export function Today() {
  const [sp] = useParams();
  return sp.get("view") === "queue" || ["item", "who", "show"].some(k => sp.has(k)) ? <WorkQueue /> : <Overview />;
}

function WorkQueue() {
  const { clients } = useAgency();
  const { client } = useClient();
  const [sp, set] = useParams();
  const q = useQuery({ queryKey: ["agency", "today", client?.accountId ?? "all"], queryFn: () => api<Data>(`/api/portal/agency/today${client ? `?client=${client.accountId}` : ""}`), refetchInterval: 30_000 });
  const linked = sp.get("item");
  const items = q.data?.items ?? [];
  const target = items.find((i) => i.key === linked);
  // A link to a colleague's item opens the full list, so the item is always there to see.
  const everyone = sp.get("who") === "all" || (!!target && !target.mine);
  const group = target ? "all" : GROUPS.some((g) => g.id === sp.get("show")) ? (sp.get("show") as TodayGroup | "all") : "all";
  const own = items.filter((i) => everyone || i.mine);
  const kind = own.filter((i) => group === "all" || i.group === group);
  // Each deadline sits on the day it falls in its client's own time zone.
  const zone = (i: TodayItem) => q.data!.clients.find((c) => c.id === i.clientId)?.timezone ?? "UTC";
  const today = q.data ? dayOf(q.data.asOf, client?.timezone ?? clients[0]?.timezone ?? "UTC") : 0;
  const slot = (i: TodayItem) => (i.bucket === "overdue" ? today - 1 : Math.max(today, dayOf(i.due!, zone(i))));
  const day = !target && /^(late|\d{4}-\d{2}-\d{2})$/.test(sp.get("day") ?? "") ? sp.get("day") : null;
  const shown = day ? kind.filter((i) => i.due && (day === "late" ? slot(i) < today : slot(i) === toDay(day))) : kind;
  const mark = useRef<HTMLLIElement>(null);
  const found = target?.key;
  useEffect(() => { if (found) mark.current?.scrollIntoView({ block: "center" }); }, [found]);

  return (
    <>
      <AgencyHead title="Pending actions" eyebrow="Inbox"><Link className="btn" href={agencyLink("/agency/today", client?.accountId)}>Overview</Link></AgencyHead>
      {!clients.length ? <NoClients /> : (
        <div className="ag-stack">
          <div className="ag-bar">
            <Seg label="Whose work" value={everyone ? "all" : "mine"} onChange={(v) => set({ view: "queue", who: v === "all" ? "all" : null, item: null })} options={[{ id: "mine", label: "Mine", count: q.data ? items.filter((i) => i.mine).length : undefined }, { id: "all", label: "Everyone", count: q.data ? items.length : undefined }]} />
            <Seg label="Kind of work" value={group} onChange={(v) => set({ view: "queue", show: v === "all" ? null : v, item: null })} options={GROUPS.map((g) => ({ ...g, count: q.data && g.id !== "all" ? own.filter((i) => i.group === g.id).length : undefined }))} />
          </div>
          {q.isLoading && <Loading lines={5} />}
          {q.isError && !q.data && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {q.data && kind.some((i) => i.due) && <DayLine due={kind.filter((i) => i.due).map(slot)} today={today} picked={day} pick={(v) => set({ view: "queue", day: v, item: null })} />}
          {day && <p className="ag-meta at-filtered" role="status">Showing {dayName(day)}: {shown.length} of {kind.length}. <button type="button" className="ag-link" onClick={() => set({ day: null })}>Show every date</button></p>}
          {linked && q.data && !target && <div className="alert small">That item is finished or no longer on the list.</div>}
          {q.data && !day && shown.length === 0 && <div className="empty"><SquareCheck size={22} aria-hidden /><p>{group === "all" ? (everyone ? "Nothing is waiting on the agency." : "You’re clear. Nothing is waiting on you.") : "Nothing of this kind right now."}</p>{!everyone && items.length > 0 && <button className="btn sm" onClick={() => set({ who: "all" })}>See everyone’s work</button>}</div>}
          {q.data && BUCKETS.map(([id, label]) => {
            const rows = shown.filter((i) => i.bucket === id);
            return rows.length ? (
              <section key={id} className="ag-panel" aria-labelledby={`b-${id}`} data-tone={id === "overdue" ? "late" : undefined}>
                <h2 id={`b-${id}`}>{label}<span className="ag-n">{rows.length}</span></h2>
                <ul className="ag-rows">{rows.map((i) => <Row key={i.key} item={i} data={q.data!} many={clients.length > 1 && !client} marked={i.key === linked ? mark : undefined} />)}</ul>
              </section>
            ) : null;
          })}
        </div>
      )}
    </>
  );
}

function Row({ item: i, data, many, marked }: { item: TodayItem; data: Data; many: boolean; marked?: React.RefObject<HTMLLIElement | null> }) {
  const { save, busy, error } = useSave();
  const [assigning, setAssigning] = useState(false);
  const [expanded, expand] = useState(false);
  const hasActions = !!i.canAssign || ["task", "chase_brief", "chase_review", "failed_notice"].includes(i.kind);
  const Icon = ICON[i.kind];
  const tz = data.clients.find((c) => c.id === i.clientId)?.timezone;
  const task = (stage: string, done: string) => save(`/api/portal/clients/${i.clientId}/tasks/${i.id}`, "PATCH", { expectedRevision: i.revision, stage }, done);
  const assign = async (userId: string) => {
    if (!userId) return;
    const name = data.people[i.clientId].find((p) => p.id === userId)?.name;
    const ok = i.kind === "task"
      ? await save(`/api/portal/clients/${i.clientId}/tasks/${i.id}`, "PATCH", { expectedRevision: i.revision, ownerUserId: userId }, `Assigned to ${name}.`)
      : await save(`/api/portal/agency/production/${i.id}`, "PATCH", { ownerUserId: userId }, `Assigned to ${name}.`);
    if (ok) setAssigning(false);
  };
  const open = i.link ? <Link className="btn sm" href={i.link} aria-label={`${i.action === "Assign" ? "Open" : i.action}: ${i.title}`}>{i.action === "Assign" || i.kind === "chase_brief" || i.kind === "chase_review" ? "Open" : i.action}<ArrowRight size={14} aria-hidden /></Link> : null;
  return (
    <li ref={marked} data-marked={marked ? "" : undefined} data-kind={i.group}>
      <span className="ag-icon"><Icon size={17} strokeWidth={1.7} aria-hidden /></span>
      <div className="ag-row-main">
        <strong>{i.link ? <Link href={i.link}>{i.title}</Link> : i.title}</strong>
        <span className="ag-meta">{many && <b>{i.client}</b>}<span className="ag-clip">{i.detail}</span></span>
        {error && <Problem text={error} />}
      </div>
      <div className="ag-row-side">
        {i.due ? <Due at={i.due} now={data.asOf} tz={tz} /> : null}
        {i.owner && <Who name={i.owner} />}
        {!i.owner && i.canAssign && !assigning && <Who name={null} />}
      </div>
      <div className="ag-row-do">
        {hasActions && <button type="button" className="btn sm ghost" aria-label={`Actions for ${i.title}`} aria-expanded={expanded || !!marked} hidden={!!marked} onClick={() => expand(!expanded)}>Actions</button>}
        {!hasActions && open}
      </div>
      {hasActions && (expanded || marked) && <div className="ag-row-do ag-row-expanded">
        {i.canAssign && (assigning
          ? <PersonSelect aria-label={`Assign ${i.title}`} autoFocus disabled={busy} people={data.people[i.clientId] ?? []} value="" none="Choose a person" onChange={(v) => void assign(v)} />
          : <button className="btn sm" onClick={() => setAssigning(true)}>Assign</button>)}
        {i.kind === "task" && i.stage === "planned" && !i.canAssign && <button className="btn sm" disabled={busy} onClick={() => void task("in_progress", "Started.")}><Play size={13} aria-hidden /> Start</button>}
        {i.kind === "task" && <button className="btn sm" disabled={busy} aria-label={`Mark ${i.title} done`} onClick={() => void task("complete", `Done: ${i.title}`)}><Check size={14} aria-hidden /> Done</button>}
        {i.kind === "chase_brief" && <button className="btn sm" disabled={busy} onClick={() => void save(`/api/portal/agency/intake/${i.id}`, "POST", { action: "chase" }, "Reminder sent to the client.")}><BellRing size={14} aria-hidden /> Chase</button>}
        {i.kind === "chase_review" && <button className="btn sm" disabled={busy} onClick={() => void save(`/api/portal/agency/production/${i.id}`, "POST", { action: "remind" }, "Reminder sent to the client.")}><BellRing size={14} aria-hidden /> Remind</button>}
        {i.kind === "failed_notice" && <button className="btn sm" disabled={busy} onClick={() => void save(`/api/portal/agency/notices/${i.id}`, "POST", {}, "Marked as handled.")}><Check size={14} aria-hidden /> I told them another way</button>}
        {open}
      </div>}
    </li>
  );
}
