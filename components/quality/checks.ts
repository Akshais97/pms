// Adapted from Client_Portal_Agent_Kit/workshop/components/quality/checks.ts.
// The measurable half of quality control (Features.md: product distortion, spelling, scope, logo; TRD sections 4 and
// 11). Everything here is counted or compared, never guessed, so the same files always give the same answer. What can't
// be measured stays "needs a person". The six keys and three results are the portal's own (reviews.ts#QA_CHECKS).

export const CHECKS = ["dimensions", "spelling", "offer", "palette", "logo", "product"] as const;
export type Check = (typeof CHECKS)[number];
export type Result = "pass" | "fail" | "needs_review";
export const CHECK_LABEL: Record<Check, string> = { dimensions: "Scope and size", spelling: "Spelling and names", offer: "Offer", palette: "Brand colours", logo: "Logo", product: "Product shape" };

export type Brief = {
  scope: { name: string; files: number; formats: { name: string; width: number; height: number }[]; types: string[] };
  /** Names that must be written exactly like this. */
  names: string[];
  /** Every number the client approved: discounts, prices, dates, claims. */
  offer: string[];
  palette: { name: string; hex: string }[];
};
export type Measured = { name: string; type: string; width: number; height: number };
/** `slide`: the one to look at first, counted from 1. */
export type Finding = { result: Result; evidence: string[]; slide?: number };

/** Are we meeting the scope: the number of files, their sizes and their types. */
export function checkScope(files: Measured[], { scope }: Brief): Finding {
  const wrong: string[] = [];
  if (files.length !== scope.files) wrong.push(`${files.length} files. ${scope.name} needs ${scope.files}.`);
  for (const f of files) {
    if (!scope.formats.some((x) => x.width === f.width && x.height === f.height)) wrong.push(`${f.name} is ${f.width} × ${f.height}. Agreed: ${scope.formats.map((x) => `${x.width} × ${x.height} (${x.name})`).join(" or ")}.`);
    if (!scope.types.includes(f.type)) wrong.push(`${f.name} is ${f.type || "an unknown type"}. Agreed: ${scope.types.join(", ")}.`);
  }
  return wrong.length ? { result: "fail", evidence: wrong } : { result: "pass", evidence: [`${files.length} of ${scope.files} files, every one ${scope.formats.map((x) => `${x.width} × ${x.height}`).join(" or ")}.`] };
}

export type Slip = { /** Position in the text. */ at: number; text: string; why: string; fix?: string };

const COMMON = new Map("accomodate:accommodate adress:address availible:available avaliable:available beautifull:beautiful begining:beginning beleive:believe buisness:business calender:calendar comming:coming commited:committed definately:definitely dissapear:disappear embarass:embarrass enviroment:environment exclusivly:exclusively finaly:finally foriegn:foreign garantee:guarantee gaurantee:guarantee goverment:government immediatly:immediately independant:independent knowlege:knowledge maintainance:maintenance neccessary:necessary noticable:noticeable occassion:occasion occured:occurred offical:official priviledge:privilege publically:publicly qualtiy:quality reccomend:recommend recieve:receive refered:referred relevent:relevant seperate:separate succesful:successful suprise:surprise tommorrow:tomorrow tommorow:tomorrow truely:truly untill:until wich:which wierd:weird".split(" ").map((p) => p.split(":") as [string, string]));

/** How many single-letter edits turn one word into another. */
export function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}
const plain = (s: string) => s.toLowerCase().replace(/\band\b/g, "&").replace(/\s+/g, " ");

/** Known names written differently, words typed twice, and common misspellings. It doesn't judge grammar or tone. */
export function checkWords(text: string, names: string[]): Slip[] {
  const words = [...text.matchAll(/[^\s.,;:!?()"“”·]+/g)].map((m) => ({ at: m.index, text: m[0] }));
  const slips: Slip[] = [], taken = new Set<number>();
  for (const name of names) {
    const size = name.split(/\s+/).length;
    for (let i = 0; i + size <= words.length; i++) {
      const last = words[i + size - 1], found = text.slice(words[i].at, last.at + last.text.length);
      // A name in capitals is a style, not a slip. Short names are too close to ordinary words to guess at.
      if (found === name || found === name.toUpperCase()) { for (let k = i; k < i + size; k++) taken.add(k); continue; }
      const a = plain(found), b = plain(name);
      if (a === b || (name.length >= 8 && distance(a, b) <= Math.max(1, Math.floor(name.length / 8)))) {
        if (Array.from({ length: size }, (_, k) => i + k).some((k) => taken.has(k))) continue;
        for (let k = i; k < i + size; k++) taken.add(k);
        slips.push({ at: words[i].at, text: found, why: "Not how the name is written", fix: name });
      }
    }
  }
  words.forEach((w, i) => {
    if (taken.has(i)) return;
    const word = w.text.toLowerCase(), fix = COMMON.get(word), before = words[i - 1];
    if (fix) slips.push({ ...w, why: "Misspelled", fix: w.text[0] === w.text[0].toUpperCase() ? fix[0].toUpperCase() + fix.slice(1) : fix });
    // "the. The" starts a new sentence, so only a space may sit between the two.
    else if (before && before.text.toLowerCase() === word && /^\s+$/.test(text.slice(before.at + before.text.length, w.at)) && /\p{L}/u.test(word)) slips.push({ at: before.at, text: text.slice(before.at, w.at + w.text.length), why: "Typed twice", fix: before.text });
  });
  return slips.sort((a, b) => a.at - b.at);
}

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";
const NUMBERS = new RegExp(`\\d{1,3}(?:\\.\\d+)?\\s?%|(?:₹|rs\\.?|inr|\\$|€|£)\\s?\\d[\\d,]*(?:\\.\\d{1,2})?|\\d{1,2}(?:st|nd|rd|th)?\\s(?:${MONTHS})[a-z]*`, "gi");
const value = (s: string) => s.toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/rs\.?|inr/g, "₹").replace(/[\s,]/g, "").replace(new RegExp(`(${MONTHS})[a-z]*`), "$1");
/** Discounts, prices and dates that the client hasn't approved. */
export function checkOffer(text: string, approved: string[]): { slips: Slip[]; /** Approved numbers found in the text. */ found: string[] } {
  const ok = new Map(approved.map((a) => [value(a), a])), all = [...text.matchAll(NUMBERS)];
  return { slips: all.filter((m) => !ok.has(value(m[0]))).map((m) => ({ at: m.index, text: m[0], why: "Not in the approved offer" })), found: [...new Set(all.flatMap((m) => ok.get(value(m[0])) ?? []))] };
}

export type Lab = [number, number, number];
export function lab(r: number, g: number, b: number): Lab {
  const [R, G, B] = [r, g, b].map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const [x, y, z] = [(0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, 0.2126 * R + 0.7152 * G + 0.0722 * B, (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883].map((t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116));
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
export const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Lab;
/** Lab distance up to which a colour still reads as the approved one with a little light or texture on it. At 10 and
 *  more, a cool grey-blue already counts as white. */
const CLOSE = 7;
/** At least this share of the pixels has to be near an approved colour. */
export const SHARE = 0.9;

export type Colours = { /** 0 to 1. */ near: number; /** The largest colours that aren't approved. */ off: { hex: string; share: number }[]; /** One per pixel: 1 is off the palette. */ mask: Uint8Array };
/** Compares every pixel with the approved palette. `data` is RGBA, as a canvas gives it. */
export function checkColours(data: Uint8ClampedArray, palette: Brief["palette"]): Colours {
  const approved = palette.map((p) => lab(...rgb(p.hex))), mask = new Uint8Array(data.length / 4), known = new Map<number, boolean>(), piles = new Map<number, { n: number; sum: Lab }>();
  let off = 0, seen = 0;
  for (let i = 0; i < mask.length; i++) {
    const [r, g, b, a] = data.subarray(i * 4, i * 4 + 4);
    if (a < 128) continue;
    seen++;
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    if (!known.has(key)) { const c = lab(r, g, b); known.set(key, approved.some((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) <= CLOSE)); }
    if (known.get(key)) continue;
    off++; mask[i] = 1;
    const pile = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5), p = piles.get(pile) ?? { n: 0, sum: [0, 0, 0] as Lab };
    p.n++; p.sum = [p.sum[0] + r, p.sum[1] + g, p.sum[2] + b]; piles.set(pile, p);
  }
  const hex = (p: { n: number; sum: Lab }) => `#${p.sum.map((v) => Math.round(v / p.n).toString(16).padStart(2, "0")).join("")}`;
  return { near: seen ? 1 - off / seen : 1, off: [...piles.values()].sort((a, b) => b.n - a.n).slice(0, 3).map((p) => ({ hex: hex(p), share: p.n / seen })).filter((o) => o.share >= 0.01), mask };
}

/** How far a product had to be stretched for the approved photo to cover it: 0.12 is 12% too wide. */
export const stretch = (frame: { width: number; height: number }, product: { width: number; height: number }) => frame.width / frame.height / (product.width / product.height) - 1;
/** Fitting a frame by hand is good to about two percent. */
export const FIT = 0.02;
export function checkShape(by: number): Finding {
  const n = Math.round(Math.abs(by) * 100);
  return Math.abs(by) <= FIT ? { result: "pass", evidence: [`The proportions match the approved photo${n ? `, within ${n}%` : ""}.`] } : { result: "fail", evidence: [`${n}% too ${by > 0 ? "wide" : "narrow"} for its height, compared with the approved photo.`] };
}
