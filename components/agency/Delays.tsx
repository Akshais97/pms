"use client";
import { useEffect, useRef, useState } from "react";
import { DELAY_LABEL, type DelayKind } from "@/lib/shared/delays";
import type { Reply } from "@/lib/shared/json";
import { zonedToIso } from "@/lib/shared/zoned";
import type { listDelays } from "@/lib/server/services/agency/delays";
import { SideBadge, When } from "@/components/ui";
import { DateTime, Drawer, Field, local, Problem, Seg, useDraft, useSave } from "./ui";

export type Delay = Reply<typeof listDelays>[number];
type Side = "client" | "agency" | "external";
const SIDE: Record<string, string> = { client: "Client", agency: "Agency", external: "Someone else" };
const open = (d: Delay) => !d.resolved_at && !d.voided_at;
/** Plain elapsed time. The time that counts in reports is in working hours and comes from the server. */
function since(from: string, now: string) { const h = Math.floor((Date.parse(now) - Date.parse(from)) / 36e5); return h < 1 ? "under an hour" : h < 48 ? `${h} ${h === 1 ? "hour" : "hours"}` : `${Math.floor(h / 24)} days`; }
const asked = (d: Delay) => !!d.disputed_at && !d.dispute_closed_at;

/** Every recorded delay with who caused it. A project manager can correct one; what it said before stays in view. */
export function DelayList({ delays, tz, now, isPM, marked }: { delays: Delay[]; tz: string; now: string; isPM: boolean; marked?: string | null }) {
  const [side, setSide] = useState<Side | "all">("all");
  const [state, setState] = useState<"open" | "all">(marked || !delays.some(open) ? "all" : "open");
  const [edit, setEdit] = useState<Delay | null>(null);
  const at = useRef<HTMLLIElement>(null);
  useEffect(() => { at.current?.scrollIntoView({ block: "center" }); }, []);
  const rows = delays.filter((d) => (side === "all" || d.side === side) && (state === "all" || open(d) || asked(d)));
  return (
    <section className="ag-stack" aria-label="Delays">
      <div className="ag-bar">
        <Seg label="Which delays" value={state} onChange={setState} options={[{ id: "open", label: "Open", count: delays.filter((d) => open(d) || asked(d)).length }, { id: "all", label: "All", count: delays.length }]} />
        <Seg label="Whose side" value={side} onChange={setSide} options={[{ id: "all", label: "Any side" }, { id: "client", label: "Client" }, { id: "agency", label: "Agency" }, { id: "external", label: "Someone else" }]} />
      </div>
      {rows.length === 0 ? <div className="empty">{state === "open" ? "No open delays." : "No delays recorded."}</div> : (
        <ul className="ag-delays">
          {rows.map((d) => (
            <li key={d.id} ref={d.id === marked ? at : undefined} data-marked={d.id === marked || undefined} data-void={d.voided_at ? "" : undefined}>
              <div className="ag-card-top"><SideBadge side={d.side} /><span className="badge">{DELAY_LABEL[d.kind as DelayKind]}</span>{d.voided_at ? <span className="badge">Not a delay</span> : open(d) ? <span className="badge red">Open</span> : <span className="badge green">Closed</span>}{asked(d) && <span className="badge pink">Client questions this</span>}</div>
              <strong>{d.cause}</strong>
              <span className="ag-meta">{d.project && <span>{d.project}</span>}<span>From <When at={d.opened_at} tz={tz} />{d.resolved_at ? <> to <When at={d.resolved_at} tz={tz} /></> : `, ${since(d.opened_at, now)} so far`}</span></span>
              {open(d) && d.next_action && <span className="ag-meta">Next: {d.next_action}</span>}
              {d.dispute_note && <blockquote><b>Client:</b> {d.dispute_note}{d.dispute_answer && <><br /><b>Agency:</b> {d.dispute_answer}</>}</blockquote>}
              {d.corrections.map((c, n) => <p key={n} className="ag-meta">Corrected by {c.by}, <When at={c.corrected_at} tz={tz} />{c.before.side !== c.after.side && `: ${SIDE[c.before.side]} to ${SIDE[c.after.side]}`}{c.after.notADelay && !c.before.notADelay && ": not a delay"}. {c.reason}</p>)}
              {isPM && <div className="ag-actions"><button className="btn sm" onClick={() => setEdit(d)}>{asked(d) ? "Answer or correct" : "Correct"}</button></div>}
            </li>
          ))}
        </ul>
      )}
      {edit && <FixDelay d={edit} tz={tz} onClose={() => setEdit(null)} />}
    </section>
  );
}

function FixDelay({ d, tz, onClose }: { d: Delay; tz: string; onClose: () => void }) {
  const { save, busy, error, fields } = useSave();
  const [mode, setMode] = useState<"answer" | "fix" | "resolve">(asked(d) ? "answer" : "fix");
  const from = { side: d.side as Side, start: local(d.opened_at, tz), end: local(d.resolved_at, tz), not: !!d.voided_at };
  const [f, setF] = useState(from);
  const [text, setText, clear] = useDraft(`delay:${d.id}:${mode}`, "");
  const url = `/api/portal/agency/delays/${d.id}`;
  const options = [...(asked(d) ? [{ id: "answer" as const, label: "Keep it and reply" }] : []), { id: "fix" as const, label: "Correct it" }, ...(open(d) ? [{ id: "resolve" as const, label: "Close it" }] : [])];
  async function submit() {
    const ok = mode === "answer" ? await save(url, "POST", { answer: text }, "Reply sent to the client.")
      : mode === "resolve" ? await save(`/api/portal/clients/${d.account_id}/blockers/${d.id}/resolve`, "POST", { resolution: text }, "Delay closed.")
        : await save(url, "PATCH", { side: f.side, startedAt: f.start !== from.start ? zonedToIso(f.start, tz) ?? undefined : undefined, endedAt: f.end !== from.end ? (f.end ? zonedToIso(f.end, tz) : null) : undefined, notADelay: f.not, reason: text }, "Delay corrected. The original stays on record.");
    if (ok) { clear(""); onClose(); }
  }
  return (
    <Drawer title={d.cause} eyebrow="Delay" onClose={onClose}>
      <form className="ag-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {asked(d) && <blockquote><b>Client:</b> {d.dispute_note}</blockquote>}
        {options.length > 1 && <Seg label="What to do" value={mode} onChange={setMode} options={options} />}
        {mode === "fix" && (
          <>
            <Field label="Whose side was it?"><select className="input" value={f.side} onChange={(e) => setF({ ...f, side: e.target.value as Side })}>{Object.entries(SIDE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <div className="ag-cols"><Field label="Started" error={fields.startedAt}><DateTime required tz={tz} value={f.start} onChange={(start) => setF({ ...f, start })} /></Field><Field label="Ended" hint="Empty while it is still open" error={fields.endedAt}><DateTime tz={tz} value={f.end} onChange={(end) => setF({ ...f, end })} /></Field></div>
            <label className="ag-check"><input type="checkbox" checked={f.not} onChange={(e) => setF({ ...f, not: e.target.checked })} /> This was not a delay. Leave it out of the figures.</label>
          </>
        )}
        <Field label={mode === "answer" ? "Reply" : mode === "resolve" ? "How it was resolved" : "Why you are correcting it"} hint={d.client_sees ? "The client can read this." : "Only the agency can see this delay."} error={fields.reason ?? fields.answer ?? fields.resolution}><textarea className="input" required maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <Problem text={error} />
        <div className="ag-actions"><button className="btn primary" disabled={busy}>{mode === "answer" ? "Send reply" : mode === "resolve" ? "Close delay" : "Save correction"}</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Drawer>
  );
}
