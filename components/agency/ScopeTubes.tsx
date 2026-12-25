"use client";
// Copied from components/scope/ScopeOverflow.tsx (Client_Portal_Agent_Kit/workshop/components/scope) and adapted for the
// agency. The tubes also show units being made and extras still waiting for an answer, and each one opens its numbers.
// The look comes from components/scope/scope.css, unchanged. Money stays in the Extra work list above.
import Link from "next/link";
import { useState, type CSSProperties } from "react";
import { CircleAlert } from "lucide-react";
import { words } from "@/lib/shared/agency";
import "@/components/scope/scope.css";

export type Tube = { id: string; category: string; original: number; approvedExtras: number; authorised: number; delivered: number; making: number; waiting: number; remaining: number; unauthorised: number };
const TILT = [7, -5, 9, -8, 5, -6];
const n = (count: number) => `${count} ${count === 1 ? "unit" : "units"}`;
/** Units that will pass the contract once everything being made is delivered. */
export const beyond = (l: Pick<Tube, "delivered" | "making" | "authorised">) => Math.max(0, l.delivered + l.making - l.authorised);
const state = (l: Tube) => l.unauthorised > 0 ? `${l.unauthorised} over contract` : beyond(l) > 0 ? `${beyond(l)} too many being made` : !l.authorised ? "Nothing contracted" : l.remaining === 0 ? "All delivered" : `${l.remaining} left`;

export function ScopeTubes({ client, period, lines, onContract }: { client: string; period: string; lines: Tube[]; onContract: () => void }) {
  const worst = [...lines].sort((a, b) => b.unauthorised - a.unauthorised || beyond(b) - beyond(a))[0];
  const [picked, setPicked] = useState<string | null>(null);
  const line = lines.find((l) => l.id === picked) ?? (worst && beyond(worst) > 0 ? worst : lines[0]);
  const scale = Math.max(1, Math.ceil(Math.max(...lines.map((l) => Math.max(l.delivered + l.making, l.authorised) + l.waiting)) / 30));
  const tallest = Math.max(1, ...lines.map((l) => Math.ceil(Math.max(l.delivered + l.making, l.authorised) / scale) + Math.ceil(l.waiting / scale)));
  return (
    <div className="so at-tubes">
      <p className="so-key ag-meta"><span><i data-z="original" data-on="" /> Delivered</span><span><i data-z="original" data-making="" /> Being made</span><span><i data-z="extra" /> Approved extra</span>{lines.some((l) => l.waiting > 0) && <span><i data-z="ask" /> Extra waiting for an answer</span>}{lines.some((l) => beyond(l) > 0) && <span><i data-z="over" data-on="" /> Over contract</span>}{scale > 1 && <span>One block is up to {scale} units</span>}</p>
      <ul className="so-vessels" style={{ "--tallest": tallest } as CSSProperties}>
        {lines.map((l, c) => <Vessel key={l.id} l={l} c={c} scale={scale} on={line?.id === l.id} pick={() => setPicked(l.id)} />)}
      </ul>
      {line && (
        <div className="at-tube-facts" aria-live="polite" key={line.id}>
          <h3>{words(line.category)}{beyond(line) > 0 && <span className="ag-late"><CircleAlert size={14} aria-hidden /> {state(line)}</span>}</h3>
          <dl className="ag-facts">
            <div><dt>Delivered</dt><dd>{line.delivered} of {line.authorised}</dd></div>
            <div><dt>Being made</dt><dd>{line.making}</dd></div>
            <div><dt>Contracted</dt><dd>{line.original}{line.approvedExtras > 0 && ` + ${line.approvedExtras} extra`}</dd></div>
            <div><dt>Waiting for an answer</dt><dd>{line.waiting ? n(line.waiting) : "None"}</dd></div>
          </dl>
          <div className="ag-actions">
            <Link className="btn sm" href={`/agency/production?client=${client}`}>See the work</Link>
            <button type="button" className={`btn sm ${line.unauthorised > 0 ? "primary" : ""}`} onClick={onContract}>{line.unauthorised > 0 ? "Fix the contract or deliveries" : "Contract and deliveries"}</button>
            <Link className="btn sm ghost" href={`/w/${client}/scope?period=${period}`}>What the client sees</Link>
          </div>
        </div>
      )}
    </div>
  );
}

function Vessel({ l, c, scale, on, pick }: { l: Tube; c: number; scale: number; on: boolean; pick: () => void }) {
  const filled = l.delivered + l.making, height = Math.ceil(Math.max(filled, l.authorised) / scale), over = Math.floor(l.authorised / scale);
  return (
    <li className="so-vessel" data-alarm={l.unauthorised > 0 ? "over" : beyond(l) > 0 ? "coming" : undefined} data-picked={on || undefined} style={{ "--agreed": l.original / scale, "--authorised": l.authorised / scale, "--c": c } as CSSProperties}>
      <div className="so-stack" aria-hidden>
        {l.original > 0 && <span className="so-wall" />}
        {l.approvedExtras > 0 && <span className="so-collar" />}
        {Array.from({ length: height }, (_, i) => {
          const end = Math.min((i + 1) * scale, Math.max(filled, l.authorised)), zone = end <= l.original ? "original" : end <= l.authorised ? "extra" : "over", past = i - over;
          return <i key={i} data-z={zone} data-on={i * scale < l.delivered || undefined} data-making={(i * scale >= l.delivered && i * scale < filled) || undefined} style={{ "--i": i, ...(past >= 0 && { "--tilt": `${TILT[past % TILT.length]}deg`, "--slip": `${(past % 2 ? -1 : 1) * (4 + Math.min(past, 4) * 2)}px` }) } as CSSProperties} />;
        })}
        {Array.from({ length: Math.ceil(l.waiting / scale) }, (_, i) => <i key={`w${i}`} data-z="ask" style={{ "--i": height + i } as CSSProperties} />)}
        {l.authorised > 0 && <span className="so-rim" />}
      </div>
      <p className="so-count"><b key={l.delivered}>{l.delivered}</b> <span>of {l.authorised}</span></p>
      <p className="so-name"><button type="button" aria-pressed={on} onClick={pick}>{words(l.category)}<span className="sr-only">: {l.delivered} of {l.authorised} delivered, {l.making} being made, {state(l)}</span></button></p>
      <p className="so-state" aria-hidden>{state(l)}</p>
    </li>
  );
}
