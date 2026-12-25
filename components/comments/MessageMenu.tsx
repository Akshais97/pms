"use client";
import { useEffect, useRef } from "react";
import { Copy, Forward, Link2, ListPlus, Reply } from "lucide-react";
import { plainText } from "@/lib/shared/rich-text";

export type MenuAt = { id: string; x: number; y: number; from: HTMLElement | null };

/** Everything a message can do, in one place: from the dots, a right click, or a long press. */
export function MessageMenu({ at, close, run }: { at: MenuAt; close: () => void; run: Partial<Record<"reply" | "assign" | "forward" | "text" | "link", () => void>> }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showPopover();
    // Kept inside the window, whichever corner it opened from.
    el.style.left = `${Math.max(8, Math.min(at.x, innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${at.y + el.offsetHeight + 8 > innerHeight ? Math.max(8, at.y - el.offsetHeight - 8) : at.y}px`;
    el.querySelector("button")?.focus({ preventScroll: true });
  }, [at]);
  const items = [["reply", "Reply", Reply], ["assign", "Make this a task", ListPlus], ["forward", "Forward", Forward], ["text", "Copy text", Copy], ["link", "Copy link", Link2]] as const;
  const leave = (back = true) => { close(); if (back) at.from?.focus({ preventScroll: true }); };
  return (
    <div ref={ref} popover="auto" className="cm-menu" role="menu" aria-label="Message actions" onToggle={(e) => { if (e.newState === "closed") close(); }}
      onKeyDown={(e) => {
        const all = [...e.currentTarget.querySelectorAll("button")], i = all.indexOf(document.activeElement as HTMLButtonElement), step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (step) { e.preventDefault(); all[(i + step + all.length) % all.length].focus(); }
        else if (e.key === "Home" || e.key === "End") { e.preventDefault(); all.at(e.key === "Home" ? 0 : -1)!.focus(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); leave(); }
        else if (e.key === "Tab") leave();
      }}>
      {items.map(([key, label, Icon]) => run[key] && (
        <button key={key} type="button" role="menuitem" tabIndex={-1} onClick={() => { leave(key === "text" || key === "link"); run[key]!(); }}><Icon size={16} aria-hidden />{label}</button>
      ))}
    </div>
  );
}

export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    // Older browsers, or a page without clipboard permission.
    const box = document.createElement("textarea");
    box.value = text; box.style.cssText = "position:fixed;opacity:0";
    document.body.append(box); box.select();
    const ok = document.execCommand("copy");
    box.remove();
    return ok;
  }
}
export const messageText = (body: string) => plainText(body);
