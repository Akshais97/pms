// Adapted from Client_Portal_Agent_Kit/workshop/components/theme/theme.ts.
// The smooth light/dark switch. Reference: the dark-mode clip in Features.md. The page frame changes first, then each
// panel blends through the greys on its own short delay, the panel furthest from the switch first.
//
// Colours are blended as design tokens, not as a filter or a screenshot: every custom property that the dark theme
// redefines is registered as a colour and animated on the page and on each visible panel. Text, borders, gradients and
// icons therefore stay in step, the page stays live, and artwork keeps its true colours because it isn't a token.
import { motionOk } from "@/lib/motion";
import "./theme.css";

export type Theme = "light" | "dark";
const DARK_RULE = ':root[data-theme="dark"]';
const DURATION = 460, SPREAD = 340, STEP = 85;

export const currentTheme = (): Theme => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

/** The tokens the dark theme changes, read from the stylesheet so this list can't fall out of date. */
let tokens: string[] | undefined;
function themeTokens(): string[] {
  if (tokens) return tokens;
  const found = new Set<string>();
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; } // a stylesheet from another origin
    for (const rule of rules) {
      if (!(rule instanceof CSSStyleRule) || rule.selectorText.replaceAll("'", '"') !== DARK_RULE) continue;
      for (const name of rule.style) if (name.startsWith("--") && CSS.supports("color", rule.style.getPropertyValue(name).trim())) found.add(name);
    }
  }
  for (const name of found) {
    // Already registered is fine: hot reload, or a second copy of this module.
    try { CSS.registerProperty({ name, syntax: "<color>", inherits: true, initialValue: "transparent" }); } catch {}
  }
  return (tokens = [...found]);
}

let running: Animation[] = [];

/**
 * Switch the theme. `from` is the control that was pressed; panels nearest to it change last, as in the clip.
 * Safe to call again mid-blend: it carries on from the colours on screen.
 */
export function switchTheme(next: Theme, { from, panels = ".main .card, .main [data-panel]" }: { from?: Element | null; panels?: string } = {}) {
  const root = document.documentElement;
  if (currentTheme() === next) return;
  const names = motionOk() && "registerProperty" in CSS ? themeTokens() : [];
  if (!names.length) { root.dataset.theme = next; return; }

  const origin = from?.getBoundingClientRect();
  const distance = (r: DOMRect) => (origin ? Math.hypot(r.left + r.width / 2 - origin.left, r.top + r.height / 2 - origin.top) : -r.top);
  const visible = [...document.querySelectorAll<HTMLElement>(panels)]
    .filter((el) => !el.parentElement?.closest(panels))
    .map((el) => ({ el, box: el.getBoundingClientRect() }))
    .filter(({ box }) => box.bottom > 0 && box.top < window.innerHeight && box.width > 0)
    .sort((a, b) => distance(b.box) - distance(a.box));
  const step = Math.min(STEP, SPREAD / Math.max(1, visible.length));
  const targets = [{ el: root as HTMLElement, delay: 0 }, ...visible.map(({ el }, i) => ({ el, delay: 70 + i * step }))];

  const read = (el: HTMLElement) => { const style = getComputedStyle(el); return names.map((n) => style.getPropertyValue(n)); };
  const before = targets.map(({ el }) => read(el));
  for (const a of running) a.cancel();
  // Elements with their own colour transitions would trail behind the blend, so they wait until it has finished.
  root.classList.add("theme-blend");
  root.dataset.theme = next;
  const after = targets.map(({ el }) => read(el));

  const batch = targets.map(({ el, delay }, i) => {
    const frames: PropertyIndexedKeyframes = {};
    names.forEach((n, k) => { if (before[i][k] !== after[i][k]) frames[n] = [before[i][k], after[i][k]]; });
    return el.animate(frames, { duration: DURATION, delay, easing: "cubic-bezier(.45, 0, .25, 1)", fill: "backwards" });
  });
  running = batch;
  Promise.allSettled(batch.map((a) => a.finished)).then(() => { if (running === batch) { running = []; root.classList.remove("theme-blend"); } });
}

/** For useSyncExternalStore: tells a component when the theme changes, whoever changed it. */
export function subscribeTheme(notify: () => void) {
  const watch = new MutationObserver(notify);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => watch.disconnect();
}
