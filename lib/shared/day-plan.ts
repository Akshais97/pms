/** A working day as blocks of wall-clock time. Work flows over a break and never counts it. Minutes are minutes of the day. */
export type Blocks = [number, number][];
export type Taken = { start: number; minutes: number };
export const DEFAULT_DAY: Blocks = [[540, 780], [840, 1080]];
export const STEP = 15;

export const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** "45 min", "3 h", "5 h 45 min". */
export const spell = (m: number) => [m >= 60 && `${Math.floor(m / 60)} h`, (m % 60 || m < 60) && `${Math.round(m % 60)} min`].filter(Boolean).join(" ");
export const length = (b: Blocks) => b.reduce((n, [from, to]) => n + to - from, 0);

/** Stored blocks, or the usual 9 to 1 and 2 to 6 when nothing valid is stored. */
export function readBlocks(v: unknown): Blocks {
  const ok = (t: unknown): t is string => typeof t === "string" && /^([01]\d|2[0-3]):(00|15|30|45)$/.test(t);
  if (!Array.isArray(v) || !v.length || v.length > 4 || !v.every((x) => Array.isArray(x) && x.length === 2 && x.every(ok))) return DEFAULT_DAY;
  const b = (v as [string, string][]).map(([x, y]) => [mins(x), mins(y)] as [number, number]);
  return b.every(([x, y], i) => x < y && (!i || b[i - 1][1] <= x)) ? b : DEFAULT_DAY;
}

/** The pieces of the day this much work covers from a start, or null when it runs past the end or starts in a break. */
export function pieces(start: number, minutes: number, blocks: Blocks): Blocks | null {
  const out: Blocks = [];
  let left = minutes;
  for (const [from, to] of blocks) {
    if (left <= 0 || start >= to) continue;
    if (!out.length && start < from) return null;
    const s = Math.max(from, start), e = Math.min(to, s + left);
    out.push([s, e]);
    left -= e - s;
  }
  return left > 0 || !out.length ? null : out;
}
export const endOf = (start: number, minutes: number, blocks: Blocks) => pieces(start, minutes, blocks)?.at(-1)?.[1] ?? null;

export function clashes(start: number, minutes: number, taken: Taken[], blocks: Blocks) {
  const mine = pieces(start, minutes, blocks) ?? [];
  return taken.find((t) => (pieces(t.start, t.minutes, blocks) ?? []).some(([a, b]) => mine.some(([x, y]) => x < b && a < y)));
}
/** Free stretches of the day from a moment on. */
export function free(taken: Taken[], blocks: Blocks, from = 0): Blocks {
  let out = blocks.map(([a, b]) => [Math.max(a, from), b] as [number, number]).filter(([a, b]) => a < b);
  for (const t of taken) for (const [a, b] of pieces(t.start, t.minutes, blocks) ?? []) out = out.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y]] : [[x, a], [b, y]]) as Blocks).filter(([x, y]) => x < y);
  return out;
}
/** The first start with room for all of it. */
export function nextFree(minutes: number, taken: Taken[], blocks: Blocks, from = 0): number | null {
  for (const [a, b] of free(taken, blocks, from)) for (let s = Math.ceil(a / STEP) * STEP; s < b; s += STEP) if (pieces(s, minutes, blocks) && !clashes(s, minutes, taken, blocks)) return s;
  return null;
}

/** Work in the order given, laid into the free time. Long work takes what is left of the day; crumbs are not used. */
export function suggest<T extends { minutes: number }>(work: T[], taken: Taken[], blocks: Blocks, from = 0): { work: T; start: number; minutes: number }[] {
  const out: { work: T; start: number; minutes: number }[] = [], busy = [...taken];
  for (const w of work) {
    const room = free(busy, blocks, from).filter(([a, b]) => b - Math.ceil(a / STEP) * STEP >= 30);
    if (!room.length) break;
    let start = nextFree(w.minutes, busy, blocks, from), minutes = w.minutes;
    if (start === null) { start = Math.ceil(room[0][0] / STEP) * STEP; minutes = Math.min(minutes, Math.floor((room[0][1] - start) / STEP) * STEP); }
    out.push({ work: w, start, minutes });
    busy.push({ start, minutes });
  }
  return out;
}

/** Two pieces of work trade places. Side by side they simply change order; elsewhere each must fit where the other was. */
export function trade(a: Taken, b: Taken, samePerson: boolean, blocks: Blocks): { a: number; b: number } {
  if (!samePerson) return { a: b.start, b: a.start };
  const [first, second, flip] = a.start <= b.start ? [a, b, false] : [b, a, true];
  const end = endOf(first.start, second.minutes, blocks) ?? second.start, touching = endOf(first.start, first.minutes, blocks);
  const gap = touching !== null && !free([], blocks, touching).some(([x]) => x < second.start && x >= touching);
  // Skip the break when the next start would fall inside it.
  const resume = (m: number) => { for (const [x, y] of blocks) if (m < y) return Math.max(x, m); return m; };
  const later = gap || end > second.start ? resume(end) : second.start;
  return flip ? { b: later, a: first.start } : { a: later, b: first.start };
}
