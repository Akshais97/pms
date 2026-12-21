"use client";
// Adapted from Marketerp/files/app/landing/charts.tsx (the "Scope of work" chart) and its rules in landing/landing.css.
// The sample numbers are replaced by the scope ledger, and the tracks share one width so the bars can be compared.
import { useState } from "react";
import styles from "./scope-bars.module.css";

export type ScopeBarLine = { id: string; period: string; category: string; authorised: number; delivered: number; remaining: number; unauthorised: number };

const VIEWS = [["delivered", "Delivered"], ["remaining", "Remaining"]] as const;
const monthName = (period: string) => new Date(`${period}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** Agreed work for one month: contracted units plus approved extras. `lines` arrive newest month first. */
export function ScopeBars({ lines, timezone }: { lines: ScopeBarLine[]; timezone: string }) {
  const [view, setView] = useState<(typeof VIEWS)[number][0]>("delivered");
  const [picked, setPicked] = useState("");
  const months = [...new Set(lines.map((l) => l.period))];
  const thisMonth = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(new Date()).slice(0, 7);
  // This month, else the latest one before it, else the next one planned.
  const month = months.includes(picked) ? picked : months.find((m) => m <= thisMonth) ?? months.at(-1);
  if (!month) return null;

  return (
    <section className={styles.visual} aria-label={`Agreed work, ${monthName(month)}`}>
      <div className={styles.controls}>
        {months.length > 1 ? (
          <select className={styles.month} aria-label="Month" value={month} onChange={(e) => setPicked(e.target.value)}>
            {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
          </select>
        ) : <span className={styles.month}>{monthName(month)}</span>}
        <div className={styles.segments} role="group" aria-label="Quantity shown">
          {VIEWS.map(([key, label]) => <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>{label}</button>)}
        </div>
      </div>
      <ul className={styles.bars}>
        {lines.filter((l) => l.period === month).map((l) => {
          const value = l[view];
          const share = l.authorised > 0 ? Math.min(100, (value / l.authorised) * 100) : value > 0 ? 100 : 0;
          return (
            <li key={l.id}>
              <span className={styles.name}>{l.category.replace(/_/g, " ")}{l.unauthorised > 0 && <em>{l.unauthorised} beyond the agreement</em>}</span>
              <strong>
                <span aria-hidden>{value}/{l.authorised}</span>
                <span className="sr-only">{value} of {l.authorised} {view}</span>
              </strong>
              <div className={styles.track} aria-hidden><div style={{ width: `${share}%` }} /></div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
