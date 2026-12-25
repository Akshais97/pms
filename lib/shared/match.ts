/** Finds what someone meant by a name they typed or said. Close is good enough to suggest, and the person confirms. */
const SKIP = new Set("a an the of for to in on at by and or with my our your their all every any task tasks piece pieces work job jobs item items card cards creative creatives client account project please".split(" "));
const plain = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’]s\b/g, "").replace(/[^\p{L}\p{N}%]+/gu, " ").trim();
const stem = (w: string) => (w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
const words_ = (s: string) => plain(s).split(" ").filter(Boolean).map(stem);
/** The words that carry meaning. "Client A" has none left, so all of it counts. */
export function tokens(s: string) { const all = words_(s), kept = all.filter((w) => !SKIP.has(w)); return kept.length ? kept : all; }

/** 1 for the same word, less for each slip. Two letters swapped count as one slip. */
export function alike(a: string, b: string): number {
  if (a === b) return 1;
  if (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a))) return 0.85;
  if (/^\d+$/.test(a) || /^\d+$/.test(b)) return 0; // V2 is not nearly V3
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  const s = 1 - d[a.length][b.length] / Math.max(a.length, b.length);
  return s >= 0.5 ? s * 0.95 : 0;
}
/** How well a name fits the words, 0 to 1. Every word asked for has to be found somewhere; extra words in the name cost little. */
export function score(words: string, name: string): number {
  const a = tokens(words), b = words_(name);
  if (!a.length || !b.length) return 0;
  if (words_(words).join(" ") === b.join(" ") || a.join(" ") === tokens(name).join(" ")) return 1;
  const hit = a.map((w) => Math.max(...b.map((x) => alike(w, x))));
  const joined = alike(a.join(""), b.join("")) * 0.96; // "land mark" for "Landmark"
  return Math.max(joined, (hit.reduce((n, x) => n + x, 0) / a.length) * (0.88 + 0.11 * Math.min(1, a.length / b.length)));
}
export type Ranked<T> = { item: T; score: number };
export function rank<T>(words: string, items: T[], name: (t: T) => string): Ranked<T>[] {
  return items.map((item) => ({ item, score: score(words, name(item)) })).filter((x) => x.score >= 0.4).sort((x, y) => y.score - x.score);
}
/** The one clearly meant, or the few it might be. */
export function pick<T>(words: string, items: T[], name: (t: T) => string): { one: T | null; near: T[] } {
  const r = rank(words, items, name), [a, b] = r;
  const one = a && (a.score >= 0.995 ? !b || b.score < 0.995 : a.score >= 0.58 && (!b || a.score - b.score >= 0.1)) ? a.item : null;
  return { one, near: r.filter((x) => x.score >= Math.max(0.4, a.score - 0.3)).slice(0, 6).map((x) => x.item) };
}
