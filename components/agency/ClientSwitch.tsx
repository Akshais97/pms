"use client";
import Link from "next/link";
import { ArrowRight, Briefcase, Check, LayoutGrid } from "lucide-react";
import "./client-switch.css";

/** Choices that belong to one client. They are dropped when another client is picked. */
export const PER_CLIENT = ["project", "owner", "item", "day", "creative", "brief", "task", "change", "delay", "draft"];

export type ClientRow = { id: string; name: string; href: string };

/** Top of the agency's account menu: the client being worked on, then the ones to switch to. */
export function ClientSwitch({ selected, rows, portal, onPick }: { selected?: string; rows: ClientRow[]; portal?: string; onPick: () => void }) {
  return (
    <section className="cs" aria-label="Client">
      <div className="cs-now">
        <span className="cs-mark" data-all={!selected || undefined} aria-hidden>{selected ? <Check size={22} /> : <LayoutGrid size={21} strokeWidth={1.5} />}</span>
        <p><small>Selected client</small><strong>{selected ?? "All clients"}</strong></p>
        {portal && <Link href={portal} onClick={onPick}>Client portal <ArrowRight size={14} aria-hidden /></Link>}
      </div>
      {rows.length > 0 && <>
        <h3 id="cs-switch">Switch to</h3>
        <ul className="options cs-list" aria-labelledby="cs-switch">
          {rows.map((r) => (
            <li key={r.id}><Link className="option" href={r.href} onClick={onPick}>
              <span className="tile" aria-hidden>{r.id === "all" ? <LayoutGrid size={18} strokeWidth={1.5} /> : <Briefcase size={18} strokeWidth={1.5} />}</span>
              <span className="text">{r.name}</span>
            </Link></li>
          ))}
        </ul>
      </>}
    </section>
  );
}
