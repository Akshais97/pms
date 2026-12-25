"use client";

import { useState } from "react";
import { ScopeBars } from "../ScopeBars";
import { ScopeOverflow } from "./ScopeOverflow";
import { explain, ledger, overflows, type ScopeLine } from "./scope";

type MonthlyLine = ScopeLine & { period: string };
type Props = { records: MonthlyLine[]; timezone: string; month?: string; onMonth?: (month: string) => void };

function monthName(period: string) {
  return new Date(period + "-01T00:00:00Z").toLocaleDateString("en-GB", {
    month: "long", year: "numeric", timeZone: "UTC",
  });
}

// The ledger rows are the only source: the table, both charts and the assistant read the same numbers.
function displayLines(records: MonthlyLine[], month: string) {
  return records.filter(row => row.period === month).map(row => ({ ...row, ...ledger(row) }));
}

export function ScopeSummary({ records, timezone, month: controlled, onMonth }: Props) {
  const [own, setOwn] = useState("");
  const picked = controlled ?? own;
  const setPicked = onMonth ?? setOwn;
  const months = [...new Set(records.map(row => row.period))].sort().reverse();
  const current = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(new Date()).slice(0, 7);
  const month = months.includes(picked) ? picked : months.find(m => m <= current) ?? months.at(-1);
  if (!month) return null;
  const lines = displayLines(records, month);

  return (
    <>
      {months.length > 1 && (
        <div className="so-controls">
          <select className="input" aria-label="Month" value={month} onChange={e => setPicked(e.target.value)}>
            {months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
          </select>
        </div>
      )}
      {overflows(lines).map(alarm => (
        <section className="alert warn" key={alarm.line.id} aria-label="Work beyond approved scope">
          <div><strong>{alarm.line.category} · {alarm.units} delivered beyond approved scope</strong>
            <ul style={{ margin: "4px 0 0" }}>{explain(alarm).map(fact => <li key={fact}>{fact}</li>)}</ul>
            {!!alarm.line.pending && <a href="#change-requests">Review the pending quote</a>}
          </div>
        </section>
      ))}
      <ScopeBars lines={lines} timezone={timezone} />
      <div className="card so-ledger">
        <table className="table" aria-label={`Live deliveries, ${monthName(month)}`}>
          <thead><tr><th>Month</th><th>Type</th><th>Contracted</th><th>Approved extras</th><th>Authorised</th><th>Delivered</th><th>Remaining</th><th>Original fulfilment</th><th>Unauthorised</th></tr></thead>
          <tbody>
            {lines.map(line => (
              <tr key={line.id}>
                <td data-label="Month">{line.period}</td>
                <td data-label="Type" style={{ textTransform: "capitalize" }}>{line.category}</td>
                <td data-label="Contracted">{line.original === 0 ? "No contracted units" : line.original}</td>
                <td data-label="Approved extras">{line.approvedExtras}</td>
                <td data-label="Authorised">{line.authorised}</td>
                <td data-label="Delivered">{line.delivered}</td>
                <td data-label="Remaining">{line.remaining}</td>
                <td data-label="Original fulfilment">{line.fulfilment == null ? "No eligible items" : `${Math.round(line.fulfilment * 100)}%`}</td>
                <td data-label="Unauthorised">{line.unauthorised ? <span className="badge red">{line.unauthorised}</span> : 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ScopeOverflow lines={lines} />
    </>
  );
}
