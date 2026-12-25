"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { BlockersPanel, DatesPanel } from "@/components/TimelineActions";
import { Empty, ErrorState, Loading, PageHead, SideBadge, STAGE_LABEL, When } from "@/components/ui";

type TL = { asOf: string; problem: string | null; timezone: string; tasks: { id: string; project: string; title: string; side: string; stage: string; owner: string | null; original: string | null; agreed: string | null; actual: string | null; forecast: string | null; provisional: boolean; atRisk: boolean }[]; blockers: { id: string; side: string; cause: string; next_action: string; due_at: string; opened_at: string; resolved_at: string | null; resolution: string | null; disputed_at: string | null; dispute_note: string | null; dispute_answer: string | null; dispute_closed_at: string | null; corrected_at: string | null }[] };

export default function TimelinePage() {
  const acct = useAccount();
  const sp = useSearchParams();
  const project = sp.get("project");
  const blocker = sp.get("blocker");
  const filters = new URLSearchParams();
  if (project) filters.set("project", project);
  if (blocker) filters.set("blocker", blocker);
  const q = useQuery({ queryKey: ["timeline", acct.accountId, project, blocker], queryFn: () => api<TL>(`/api/portal/clients/${acct.accountId}/timeline?${filters}`) });
  const selected = !!blocker && (q.data?.blockers.some(b => b.id === blocker) ?? false);
  useEffect(() => {
    if (!selected) return;
    const row = document.getElementById(`blocker-${blocker}`);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "center" });
  }, [blocker, selected]);
  const range = useMemo(() => {
    const ts = (q.data?.tasks ?? []).flatMap((t) => [t.original, t.agreed, t.forecast, t.actual]).filter(Boolean).map((x) => new Date(x!).getTime());
    if (!ts.length) return null;
    const min = Math.min(...ts) - 2 * 86400000, max = Math.max(...ts) + 2 * 86400000;
    return { min, max, pos: (d: string) => ((new Date(d).getTime() - min) / (max - min)) * 100 };
  }, [q.data]);
  return (
    <>
      <PageHead eyebrow="Projects" title="Timeline & Blockers"><Link className="btn sm" href={`/w/${acct.accountId}/gantt${project ? `?project=${project}` : ""}`}>Gantt Chart</Link>{q.data && <span className="small muted">Forecast as of <When at={q.data.asOf} tz={acct.timezone} /></span>}</PageHead>
      {q.isLoading && <Loading lines={6} />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (
        <div className="grid" style={{ gap: 20 }}>
          {q.data.problem && <div className="alert warn" role="status">{q.data.problem}</div>}
          <div className="row small"><span className="legend l-orig" /> Original (dashed) <span className="legend l-fc" /> Forecast <span className="legend l-agr" /> Agreed revision <span className="legend l-act" /> Actual</div>
          {q.data.tasks.length === 0 ? <Empty>No shared tasks with dates yet.</Empty> : (
            <div className="card table-wrap">
              <table className="table">
                <thead><tr><th style={{ width: "28%" }}>Task</th><th>Original</th><th>Forecast</th><th>Agreed</th><th>Actual</th><th style={{ width: "28%" }}>Schedule</th></tr></thead>
                <tbody>
                  {q.data.tasks.map((t) => (
                    <tr key={t.id}>
                      <td><strong>{t.title}</strong><div className="row small" style={{ marginTop: 4 }}><SideBadge side={t.side} /><span className="muted">{STAGE_LABEL[t.stage]} · {t.project}</span>{t.atRisk && <span className="badge red">At risk</span>}</div></td>
                      <td><When at={t.original} tz={acct.timezone} /></td>
                      <td>{t.forecast ? <><When at={t.forecast} tz={acct.timezone} />{t.provisional && <div className="badge warn">Provisional</div>}</> : <span className="muted">—</span>}</td>
                      <td><When at={t.agreed} tz={acct.timezone} /></td>
                      <td><When at={t.actual} tz={acct.timezone} /></td>
                      <td>
                        {range && (
                          <div className="track" aria-hidden>
                            {t.original && <span className="mk orig" style={{ left: `${range.pos(t.original)}%` }} />}
                            {t.forecast && <span className="mk fc" style={{ left: `${range.pos(t.forecast)}%` }} />}
                            {t.agreed && <span className="mk agr" style={{ left: `${range.pos(t.agreed)}%` }} />}
                            {t.actual && <span className="mk act" style={{ left: `${range.pos(t.actual)}%` }} />}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <DatesPanel tasks={q.data.tasks} />
          <BlockersPanel blockers={q.data.blockers} tasks={q.data.tasks} />
        </div>
      )}
      <style>{`
        .track{position:relative;height:22px;background:var(--surface-2);border-radius:6px}
        .mk{position:absolute;top:3px;width:4px;height:16px;border-radius:2px;transform:translateX(-50%)}
        .mk.orig{width:0;border-left:2px dashed var(--ink);background:none}
        .mk.fc{background:var(--agency)}.mk.agr{background:var(--client)}.mk.act{background:var(--green)}
        .legend{display:inline-block;width:14px;height:10px;border-radius:2px;margin-left:8px}
        .l-orig{border:2px dashed var(--ink)}.l-fc{background:var(--agency)}.l-agr{background:var(--client)}.l-act{background:var(--green)}
      `}</style>
    </>
  );
}
