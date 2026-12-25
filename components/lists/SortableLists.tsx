"use client";
// Copied from Client_Portal_Agent_Kit/workshop/components/lists/SortableLists.tsx. Change it there, then copy it again.
// Lists you can rearrange, within a list and between lists. Motion reference: SortableJS (movability only). Siblings
// glide out of the way while a lifted copy follows the pointer under the glove cursor (components/drag).
// Nothing needs dragging: press a grip for move buttons, or use Space and the arrow keys. The component only reorders.
// What an order means, and saving it, belongs to the page.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, GripVertical } from "lucide-react";
import { startDrag } from "@/components/drag/startDrag";
import { motionOk } from "@/lib/motion";
import "./lists.css";

export type Order = Record<string, string[]>;
export type ListDef = { id: string; title: string; hint?: string };
type Place = { list: string; index: number };

type Props<T> = {
  lists: ListDef[];
  order: Order;
  items: Record<string, T>;
  /** Short name used in labels and announcements. */
  name: (item: T) => string;
  render: (item: T) => ReactNode;
  onChange: (next: Order, moved: string) => void;
  empty?: string;
};

const EASE = "cubic-bezier(.2,.8,.2,1)";

function find(order: Order, id: string): Place {
  for (const list of Object.keys(order)) {
    const index = order[list].indexOf(id);
    if (index >= 0) return { list, index };
  }
  return { list: Object.keys(order)[0], index: 0 };
}
function moveTo(order: Order, id: string, to: Place): Order {
  const next = Object.fromEntries(Object.entries(order).map(([k, ids]) => [k, ids.filter((x) => x !== id)]));
  next[to.list] = [...next[to.list].slice(0, to.index), id, ...next[to.list].slice(to.index)];
  return next;
}
const same = (a: Order, b: Order) => JSON.stringify(a) === JSON.stringify(b);

export function SortableLists<T>({ lists, order, items, name, render, onChange, empty = "Nothing here yet. Drop something in." }: Props<T>) {
  /** The order while something is being moved. Null when nothing is. */
  const [draft, setDraft] = useState<Order | null>(null);
  const [held, setHeld] = useState<{ id: string; how: "pointer" | "buttons"; from?: { left: number; top: number; width: number; height: number } } | null>(null);
  const [said, setSaid] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const lifted = useRef<HTMLDivElement>(null);
  const before = useRef<Map<string, DOMRect> | null>(null);
  const live = useRef<Order>(order);
  const refocus = useRef<string | null>(null);
  const box = useRef({ left: 0, top: 0, width: 0, height: 0, dx: 0, dy: 0 });
  const shown = draft ?? order;

  const card = useCallback((id: string) => root.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`) ?? null, []);

  /** Apply an order and let every card glide from where it was. */
  const apply = useCallback((next: Order | null, current: Order) => {
    before.current = new Map([...(root.current?.querySelectorAll<HTMLElement>("[data-item]") ?? [])].map((el) => [el.dataset.item!, el.getBoundingClientRect()]));
    live.current = current;
    setDraft(next);
  }, []);

  useLayoutEffect(() => {
    const was = before.current;
    before.current = null;
    if (refocus.current) { card(refocus.current)?.querySelector<HTMLElement>(".sl-grip")?.focus({ preventScroll: true }); refocus.current = null; }
    if (!was || !motionOk()) return;
    for (const el of root.current!.querySelectorAll<HTMLElement>("[data-item]")) {
      const a = was.get(el.dataset.item!);
      if (!a) continue;
      el.getAnimations().forEach((x) => x.cancel());
      const b = el.getBoundingClientRect();
      const dx = a.left - b.left, dy = a.top - b.top;
      if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 240, easing: EASE });
    }
  }, [draft, order, card]);

  const label = (p: Place, o: Order) => `Position ${p.index + 1} of ${o[p.list].length} in ${lists.find((l) => l.id === p.list)!.title}`;

  /** Where a lifted card would land: the slot whose centre is nearest, worked out as if the card weren't in any list,
   *  so the answer never depends on the gap it has already opened. */
  function target(id: string): Place {
    const cx = box.current.left + box.current.dx + box.current.width / 2;
    const cy = box.current.top + box.current.dy + box.current.height / 2;
    const columns = [...root.current!.querySelectorAll<HTMLElement>("[data-list]")];
    const gap = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return [cx < r.left ? r.left - cx : cx > r.right ? cx - r.right : 0, cy < r.top ? r.top - cy : cy > r.bottom ? cy - r.bottom : 0]; };
    const column = columns.reduce((best, el) => { const [a, b] = gap(el), [c, d] = gap(best); return Math.hypot(a, b) < Math.hypot(c, d) ? el : best; });
    const ul = column.querySelector<HTMLElement>("ul")!;
    const space = parseFloat(getComputedStyle(ul).rowGap) || 0;
    let edge = ul.getBoundingClientRect().top + parseFloat(getComputedStyle(ul).paddingTop);
    let best = 0, distance = Math.abs(edge + box.current.height / 2 - cy);
    const others = [...ul.querySelectorAll<HTMLElement>("[data-item]")].filter((el) => el.dataset.item !== id);
    others.forEach((el, i) => {
      edge += el.offsetHeight + space;
      const d = Math.abs(edge + box.current.height / 2 - cy);
      if (d < distance) { distance = d; best = i + 1; }
    });
    return { list: column.dataset.list!, index: best };
  }

  function press(id: string, e: PointerEvent<HTMLElement>) {
    const onGrip = !!(e.target as Element).closest(".sl-grip");
    // Touch scrolls the page from a card, so a finger drags by the grip only.
    if (!onGrip && (e.pointerType !== "mouse" || (e.target as Element).closest("a,button,input,select,textarea"))) return;
    const x0 = e.clientX, y0 = e.clientY;
    startDrag(e, {
      onTap: () => { if (onGrip) toggle(id); },
      onStart: () => {
        const r = card(id)!.getBoundingClientRect();
        const from = { left: r.left, top: r.top, width: r.width, height: r.height };
        box.current = { ...from, dx: 0, dy: 0 };
        live.current = order;
        setHeld({ id, how: "pointer", from });
        setDraft(order);
        setSaid(`Picked up ${name(items[id])}.`);
      },
      onMove: (x, y) => {
        box.current.dx = x - x0; box.current.dy = y - y0;
        if (lifted.current) lifted.current.style.transform = `translate3d(${box.current.dx}px, ${box.current.dy}px, 0)`;
        const to = target(id), at = find(live.current, id);
        if (to.list !== at.list || to.index !== at.index) { const next = moveTo(live.current, id, to); apply(next, next); }
      },
      onEnd: (commit) => {
        if (!commit) apply(order, order);
        const final = commit ? live.current : order;
        const done = () => { setHeld(null); setDraft(null); if (!same(final, order)) onChange(final, id); };
        setSaid(commit ? `Dropped ${name(items[id])}. ${label(find(final, id), final)}.` : `Cancelled. ${name(items[id])} is back where it was.`);
        // Fly the lifted copy into its slot, then swap it for the real card.
        requestAnimationFrame(() => {
          const el = card(id), ghost = lifted.current;
          if (!el || !ghost || !motionOk()) return done();
          el.getAnimations().forEach((a) => a.cancel());
          const r = el.getBoundingClientRect();
          const fly = ghost.animate([{ transform: ghost.style.transform }, { transform: `translate3d(${r.left - box.current.left}px, ${r.top - box.current.top}px, 0)` }], { duration: 200, easing: EASE, fill: "forwards" });
          fly.onfinish = done; fly.oncancel = done;
        });
      },
    });
  }

  function toggle(id: string) {
    if (held?.id === id) return drop();
    live.current = order;
    setHeld({ id, how: "buttons" });
    setDraft(order);
    const at = find(order, id);
    setSaid(`Picked up ${name(items[id])}. ${label(at, order)}. Use the arrow keys or the move buttons, then press Space to drop or Escape to cancel.`);
  }
  function drop() {
    if (!held) return;
    const final = live.current, id = held.id;
    setHeld(null); setDraft(null);
    setSaid(`Dropped ${name(items[id])}. ${label(find(final, id), final)}.`);
    if (!same(final, order)) onChange(final, id);
  }
  function cancel() {
    if (!held) return;
    refocus.current = held.id;
    apply(null, order);
    setHeld(null);
    setSaid(`Cancelled. ${name(items[held.id])} is back where it was.`);
  }
  function step(dir: "up" | "down" | "prev" | "next", keepFocus = true) {
    if (!held) return;
    const at = find(live.current, held.id);
    const l = lists.findIndex((x) => x.id === at.list);
    let to: Place | null = null;
    if (dir === "up" && at.index > 0) to = { list: at.list, index: at.index - 1 };
    if (dir === "down" && at.index < live.current[at.list].length - 1) to = { list: at.list, index: at.index + 1 };
    if (dir === "prev" && l > 0) to = { list: lists[l - 1].id, index: Math.min(at.index, live.current[lists[l - 1].id].length) };
    if (dir === "next" && l < lists.length - 1) to = { list: lists[l + 1].id, index: Math.min(at.index, live.current[lists[l + 1].id].length) };
    if (!to) return setSaid("That's as far as it goes.");
    const next = moveTo(live.current, held.id, to);
    if (keepFocus) refocus.current = held.id;
    apply(next, next);
    setSaid(`${label(to, next)}.`);
  }
  function keys(id: string, e: KeyboardEvent) {
    const map = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "prev", ArrowRight: "next" } as const;
    if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(id); }
    else if (held?.id === id && e.key in map) { e.preventDefault(); step(map[e.key as keyof typeof map]); }
    else if (held?.id === id && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
  }

  // Leaving a picked-up card with the keyboard or a tap elsewhere drops it where it stands.
  const settle = useRef(drop);
  useEffect(() => { settle.current = drop; });
  const buttonsFor = held?.how === "buttons" ? held.id : null;
  useEffect(() => {
    if (!buttonsFor) return;
    const away = (e: Event) => { if (!(e.target as Element).closest?.(`[data-item="${CSS.escape(buttonsFor)}"]`)) settle.current(); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("focusin", away); };
  }, [buttonsFor]);

  const over = held ? find(shown, held.id).list : null;
  return (
    <div className="sl" ref={root} data-moving={held ? held.how : undefined}>
      {lists.map((l) => (
        <section key={l.id} className="sl-list" data-list={l.id} data-over={over === l.id || undefined} aria-label={l.title}>
          <header><h2>{l.title}</h2><span className="sl-count" key={shown[l.id].length}>{shown[l.id].length}</span>{l.hint && <p>{l.hint}</p>}</header>
          <ul>
            {shown[l.id].map((id) => {
              const mine = held?.id === id;
              return (
                <li key={id} data-item={id} data-grab="" data-held={mine ? held.how : undefined} onPointerDown={(e) => press(id, e)}>
                  <button type="button" className="sl-grip" aria-label={`Move ${name(items[id])}`} aria-pressed={mine} onKeyDown={(e) => keys(id, e)}>
                    <GripVertical size={16} aria-hidden />
                  </button>
                  <div className="sl-body">{render(items[id])}</div>
                  {mine && held.how === "buttons" && (
                    <div className="sl-moves" role="group" aria-label={`Move ${name(items[id])}`} data-no-grab="">
                      <button type="button" aria-label="Move up" onClick={() => step("up")}><ArrowUp size={15} aria-hidden /></button>
                      <button type="button" aria-label="Move down" onClick={() => step("down")}><ArrowDown size={15} aria-hidden /></button>
                      <button type="button" aria-label="Previous list" onClick={() => step("prev")}><ArrowLeft size={15} aria-hidden /></button>
                      <button type="button" aria-label="Next list" onClick={() => step("next")}><ArrowRight size={15} aria-hidden /></button>
                      <button type="button" className="done" onClick={drop}><Check size={15} aria-hidden /> Done</button>
                    </div>
                  )}
                </li>
              );
            })}
            {shown[l.id].length === 0 && <li className="sl-empty">{empty}</li>}
          </ul>
        </section>
      ))}
      {held?.from && (
        <div className="sl-lifted" ref={lifted} aria-hidden style={held.from}>
          <div className="sl-lifted-in"><span className="sl-grip"><GripVertical size={16} /></span><div className="sl-body">{render(items[held.id])}</div></div>
        </div>
      )}
      <p className="sr-only" aria-live="assertive">{said}</p>
    </div>
  );
}
