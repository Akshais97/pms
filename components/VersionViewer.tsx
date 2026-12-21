"use client";

// Adapted from Client_Portal_Agent_Kit/workshop/components/review/VersionViewer.tsx.
import { useEffect, useId, useRef, type ReactNode } from "react";
import { Columns2, ChevronDown } from "lucide-react";
import type { Version, Slide } from "./ReviewTypes";
import { VERSION_LABEL, When } from "./ui";
import "./version-viewer.css";

export type ViewerEntry = (Version & { exampleTitle?: string }) | { id: string; draft: string; slides: Slide[]; pins: []; change_note: string };
export const entryLabel = (entry: ViewerEntry) => "draft" in entry ? entry.draft : `V${entry.seq}`;

export function VersionViewer({ versions, active, timezone, onOpen, onCompare, children }: {
  versions: ViewerEntry[];
  active: ViewerEntry;
  timezone: string;
  onOpen: (id: string) => void;
  onCompare: (id: string) => void;
  children: ReactNode;
}) {
  const heading = useId();
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = list.current;
    if (!el || versions.length < 2) return;
    const index = versions.findIndex(item => item.id === active.id);
    let distance = 0, last = 0;
    function step(event: WheelEvent) {
      if (event.ctrlKey || event.shiftKey || window.matchMedia("(max-width: 900px)").matches ||
          Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const next = versions[index + Math.sign(event.deltaY)];
      if (!next) return;
      event.preventDefault();
      if (event.timeStamp - last > 180) distance = 0;
      last = event.timeStamp;
      distance += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1);
      if (Math.abs(distance) >= 36) {
        distance = 0;
        onOpen(next.id);
      }
    }
    el.addEventListener("wheel", step, { passive: false });
    return () => el.removeEventListener("wheel", step);
  }, [active.id, versions, onOpen]);
  return (
    <section className="studio-viewer" aria-labelledby={heading}>
      <h2 id={heading}>Version Viewer</h2>
      {versions.length > 1 && <p className="small muted studio-wheel-hint">Scroll over the versions or use ↑ and ↓ to switch.</p>}
      <ol ref={list} className="studio-versions">
        {versions.map((version, index) => {
          const selected = version.id === active.id;
          return <li key={version.id} data-current={selected}>
            <div className="studio-version-row">
              <button type="button" className="studio-select" aria-pressed={selected}
                ref={el => { rows.current[index] = el; }} onClick={() => onOpen(version.id)}
                onKeyDown={event => {
                  const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: versions.length - 1 }[event.key];
                  if (next === undefined) return;
                  event.preventDefault();
                  const target = Math.max(0, Math.min(versions.length - 1, next));
                  rows.current[target]?.focus();
                  onOpen(versions[target].id);
                }}>
                <span className="studio-seq">{"draft" in version ? version.draft : entryLabel(version)}</span>
                <span className="studio-version-name">{"draft" in version ? version.change_note : version.exampleTitle || version.change_note || (version.seq === 1 ? "First version" : "Version update")}</span>
                <span className="small">{"draft" in version ? "Preview only" : VERSION_LABEL[version.status] || version.status}</span>
                <span className="small muted studio-version-date">{"draft" in version ? null : <When at={version.published_at ?? version.created_at} tz={timezone} />}</span>
                <ChevronDown size={16} aria-hidden />
              </button>
              {!selected && <button type="button" className="btn sm ghost studio-compare" aria-label={`Compare ${entryLabel(version)} with ${entryLabel(active)}`} onClick={() => onCompare(version.id)}><Columns2 size={15} aria-hidden /> Compare with {entryLabel(active)}</button>}
            </div>
          </li>;
        })}
      </ol>
      <div key={active.id} className="studio-version-content">{children}</div>
    </section>
  );
}
