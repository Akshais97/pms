// Adapted from Client_Portal_Agent_Kit/workshop/components/drag/startDrag.ts.
// One pointer drag, from press to release. Used by the movable lists and the Gantt.
// A press that never passes the threshold is a tap, so the same handle can also open the move buttons.
import type { PointerEvent as ReactPointerEvent } from "react";

export type DragOptions = {
  /** Pixels before a press becomes a drag. */
  threshold?: number;
  /** Scrolls sideways when the pointer nears its left or right edge. */
  scroller?: HTMLElement | null;
  onStart?: () => void;
  /** Runs on every pointer move and on every edge-scroll frame. */
  onMove: (x: number, y: number) => void;
  /** `commit` is false when the drag was cancelled (Escape, or the browser took the pointer). */
  onEnd: (commit: boolean) => void;
  onTap?: () => void;
};

const EDGE = 64;
const speed = (distance: number) => Math.ceil(((EDGE - distance) / EDGE) * 16);

export function startDrag(event: ReactPointerEvent, o: DragOptions) {
  if (event.button !== 0 || !event.isPrimary) return;
  const id = event.pointerId;
  const x0 = event.clientX, y0 = event.clientY;
  let x = x0, y = y0, live = false, frame = 0;

  const tick = () => {
    const before = [window.scrollY, o.scroller?.scrollLeft ?? 0];
    if (y < EDGE) window.scrollBy(0, -speed(Math.max(0, y)));
    else if (y > window.innerHeight - EDGE) window.scrollBy(0, speed(Math.max(0, window.innerHeight - y)));
    if (o.scroller) {
      const box = o.scroller.getBoundingClientRect();
      if (x < box.left + EDGE) o.scroller.scrollLeft -= speed(Math.max(0, x - box.left));
      else if (x > box.right - EDGE) o.scroller.scrollLeft += speed(Math.max(0, box.right - x));
    }
    if (before[0] !== window.scrollY || before[1] !== (o.scroller?.scrollLeft ?? 0)) o.onMove(x, y);
    frame = requestAnimationFrame(tick);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    x = e.clientX; y = e.clientY;
    if (!live) {
      if (Math.hypot(x - x0, y - y0) < (o.threshold ?? 5)) return;
      live = true;
      o.onStart?.();
      frame = requestAnimationFrame(tick);
    }
    o.onMove(x, y);
  };
  const finish = (commit: boolean) => {
    cancelAnimationFrame(frame);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    document.removeEventListener("selectstart", hold);
    if (live) {
      // The release also fires a click on whatever is underneath; a finished drag must not press it.
      const swallow = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      o.onEnd(commit);
    } else if (commit) o.onTap?.();
  };
  const up = (e: PointerEvent) => { if (e.pointerId === id) finish(true); };
  const cancel = (e: PointerEvent) => { if (e.pointerId === id) finish(false); };
  const key = (e: KeyboardEvent) => { if (e.key === "Escape" && live) { e.preventDefault(); e.stopPropagation(); finish(false); } };
  const hold = (e: Event) => e.preventDefault();

  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
  document.addEventListener("selectstart", hold);
}
