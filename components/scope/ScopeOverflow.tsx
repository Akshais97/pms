"use client";
// Adapted from Client_Portal_Agent_Kit/workshop/components/scope/ScopeOverflow.tsx.
// The existing change-request forms remain the only place to decide or price a quote.
import type { CSSProperties } from "react";
import { BellRing, CircleCheck } from "lucide-react";
import { explain, ledger, overflows, units, type Overflow, type ScopeLine } from "./scope";
import "./scope.css";

const TILT = [7, -5, 9, -8, 5, -6];
export function ScopeOverflow({ lines }: { lines: ScopeLine[] }) {
  const delivered = lines.reduce((sum, line) => sum + line.delivered, 0);
  const authorised = lines.reduce((sum, line) => sum + ledger(line).authorised, 0);
  const alarms = overflows(lines);
  const excess = alarms.reduce((sum, alarm) => sum + alarm.units, 0);
  const peak = Math.max(1, ...lines.map(line => Math.max(line.delivered, ledger(line).authorised)));
  const scale = Math.max(1, Math.ceil(peak / 36));
  const tallest = Math.ceil(peak / scale);
  return (
    <section id="scope-overflow" aria-labelledby="overflow-title">
      <h2 className="so-heading" id="overflow-title">Delivery by category</h2>
      <div className="so">
        <section className="card so-board" aria-label="Units delivered against the agreed scope">
          <div className="so-top">
            <p><b>{delivered} of {authorised}</b> delivered{excess > 0 && <> · {units(excess)} beyond scope</>}<br /><span className="small muted">Extras in one category never make up for another. {scale > 1 && <>Each block represents up to {scale} units.</>}</span></p>
            <p className="so-key small muted"><span><i data-z="original" /> Agreed</span><span><i data-z="extra" /> Approved extra</span><span><i data-z="over" /> Beyond scope</span></p>
          </div>
          <ul className="so-vessels" style={{ "--tallest": tallest } as CSSProperties}>
            {lines.map((line, i) => <Vessel key={line.id} line={line} scale={scale} column={i} alarm={alarms.find((a) => a.line.id === line.id)} />)}
          </ul>
        </section>
        <div className="so-alarms" aria-live="polite">
          {!alarms.length && <div className="card so-calm"><CircleCheck size={22} aria-hidden />
            <div><h3>Everything is within scope</h3><p className="muted">Pink blocks appear when deliveries exceed the agreed units and approved extras.</p></div>
          </div>}
          {alarms.map(alarm => <article key={alarm.line.id} className="card so-alarm">
            <span className="so-bell"><BellRing size={18} aria-hidden /></span>
            <div>
              <h3>{alarm.line.category} · {units(alarm.units)} beyond scope</h3>
              <ul className="so-facts">{explain(alarm).map(fact => <li key={fact}>{fact}</li>)}</ul>
              {<a className="btn sm" href="#change-requests">{alarm.line.pending ? "View pending quote" : "View change requests"}</a>}
            </div>
          </article>)}
        </div>
      </div>
    </section>
  );
}

function Vessel({ line, column, alarm, scale }: { line: ScopeLine; scale: number; column: number; alarm?: Overflow }) {
  const l = ledger(line), height = Math.ceil(Math.max(line.delivered, l.authorised) / scale);
  const status = alarm ? `${alarm.units} ${alarm.kind === "over" ? "beyond scope" : "too many coming"}` : !l.authorised ? "No contracted units" : l.remaining ? `${l.remaining} left` : "All delivered";
  return (
    <li className="so-vessel" data-alarm={alarm?.kind} style={{ "--agreed": line.original / scale, "--authorised": l.authorised / scale, "--c": column } as CSSProperties}>
      <div className="so-stack" aria-hidden>
        {line.original > 0 && <span className="so-wall" />}
        {line.approvedExtras > 0 && <span className="so-collar" />}
        {Array.from({ length: height }, (_, i) => {
          const end = Math.min((i + 1) * scale, Math.max(line.delivered, l.authorised));
          const zone = end <= line.original ? "original" : end <= l.authorised ? "extra" : "over", past = i - Math.floor(l.authorised / scale);
          return <i key={i} data-z={zone} data-on={i * scale < line.delivered || undefined} style={{ "--i": i, ...(past >= 0 && { "--tilt": `${TILT[past % TILT.length]}deg`, "--slip": `${(past % 2 ? -1 : 1) * (4 + Math.min(past, 4) * 2)}px` }) } as CSSProperties} />;
        })}
        {l.authorised > 0 && <span className="so-rim" />}
      </div>
      <p className="so-count"><b key={line.delivered}>{line.delivered}</b> <span>of {l.authorised}</span></p>
      <p className="so-name">{line.category}</p>
      <p className="so-state">{status}</p>
    </li>
  );
}

