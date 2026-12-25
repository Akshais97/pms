import { Temporal } from "@js-temporal/polyfill";
/**
 * Reads the date words a person used. Nothing here guesses: words it doesn't know give null and the person picks a date.
 * "3 days later" counts from the date the work has now, "in 3 days" counts from today.
 */
export type WhenOptions = { now: Date; zone: string; /** The date the work has now. */ from?: Date | null; /** Minutes of the day a date without a time falls on. */ close?: number; workDays?: number[]; holidays?: string[] };
export type When = { at: Date; /** The words named a time, not only a day. */ timed: boolean };
const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"], MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const NUM: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", couple: "2" };
const index = (list: string[], w: string) => (w.length < 3 ? -1 : list.findIndex((x) => x.startsWith(w === "tues" ? "tue" : w === "thurs" || w === "thur" ? "thu" : w === "sept" ? "sep" : w)));

export function readWhen(said: string, o: WhenOptions): When | null {
  let s = " " + said.toLowerCase().replace(/[’']/g, "").replace(/(\d+)(st|nd|rd|th)\b/g, "$1").replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/g, (w) => NUM[w]).replace(/\b(a )?couple( of)?\b/g, "2").replace(/\ban? (day|week|month|hour)/g, "1 $1").replace(/[,.!?](?=\s|$)/g, " ").replace(/\s+/g, " ").trim() + " ";
  const now = Temporal.Instant.fromEpochMilliseconds(o.now.getTime()).toZonedDateTimeISO(o.zone), today = now.toPlainDate();
  const had = o.from ? Temporal.Instant.fromEpochMilliseconds(o.from.getTime()).toZonedDateTimeISO(o.zone) : null;
  const works = (d: Temporal.PlainDate) => (o.workDays ?? [1, 2, 3, 4, 5]).includes(d.dayOfWeek) && !(o.holidays ?? []).includes(d.toString());
  const step = (d: Temporal.PlainDate, n: number) => { for (let left = Math.abs(n), guard = 0; left > 0 && guard < 800; guard++) { d = d.add({ days: Math.sign(n) }); if (works(d)) left--; } return d; };

  let time: number | null = null;
  const take = (re: RegExp, fn: (m: RegExpMatchArray) => number | null) => { if (time !== null) return true; const m = s.match(re); if (!m) return true; const v = fn(m); if (v === null) return false; time = v; s = s.replace(m[0], " "); return true; };
  const ok = take(/ (?:at |by |before )?(\d{1,2})(?:[:.](\d{2}))? ?([ap])\.?m\.? /, (m) => { const h = Number(m[1]), x = Number(m[2] ?? 0); return h < 1 || h > 12 || x > 59 ? null : ((h % 12) + (m[3] === "p" ? 12 : 0)) * 60 + x; })
    && take(/ (?:at |by |before )?(\d{1,2}):(\d{2}) /, (m) => (Number(m[1]) > 23 || Number(m[2]) > 59 ? null : Number(m[1]) * 60 + Number(m[2])))
    && take(/ (?:at |by )?(?:noon|midday) /, () => 720);
  if (!ok) return null;
  const timed = time !== null;
  s = s.replace(/ (?:by |at )?(?:eod|cob|end of (?:the )?day|close of (?:business|play)) /, (m) => (s.trim() === m.trim() ? " today " : " ")).replace(/\s+/g, " ");
  const at = (d: Temporal.PlainDate): When | null => {
    const minute = time ?? (had ? had.hour * 60 + had.minute : (o.close ?? 18 * 60));
    try { return { at: new Date(d.toPlainDateTime({ hour: Math.floor(minute / 60), minute: minute % 60 }).toZonedDateTime(o.zone, { disambiguation: "later" }).epochMilliseconds), timed }; } catch { return null; }
  };

  // Counting: from today, or from the date it has when the words move it.
  let m = s.match(/(?: |^)(?:by |in |after |another )?(\d{1,3}) (?:more |extra )?(working |business |week )?(day|week|month|hour|hr|minute|min)s?( (?:later|more|earlier|sooner|ahead|before|early|forward|back|from now|from today))?(?= )/);
  if (m) {
    const n = Number(m[1]), tail = (m[4] ?? "").trim(), said_ = m[0].trim(), ahead = /earlier|sooner|ahead|before|early|forward/.test(tail);
    const moves = !!tail && !/from now|from today/.test(tail) || /^(by|another)/.test(said_) || /more|extra/.test(said_);
    const rest = s.replace(m[0], " ").replace(/ (?:push|move|delay|extend|shift|it|out|back|the|date|deadline|by|for|to) /g, " ").trim();
    if (rest) return null;
    if (moves && !had) return null;
    const unit = m[3], k = ahead ? -n : n;
    if (/hour|hr|min/.test(unit)) { const base = moves ? had! : now, z = base.add(/min/.test(unit) ? { minutes: k } : { hours: k }); return { at: new Date(z.epochMilliseconds), timed: true }; }
    const base = moves ? had!.toPlainDate() : today;
    const d = unit === "day" ? (m[2] ? step(base, k) : base.add({ days: k })) : unit === "week" ? base.add({ weeks: k }) : base.add({ months: k });
    return at(d);
  }
  s = s.replace(/ (?:by|on|to|for|until|till|before|due|coming|upcoming|of|the|at|from) /g, " ").replace(/ (?:by|on|to|for|until|till|before|due|coming|upcoming|of|the|at|from) /g, " ").replace(/\s+/g, " ").trim();
  if (!s) return timed && time! > now.hour * 60 + now.minute ? at(today) : null;
  if (/^(today|tonight|now|today itself)$/.test(s)) return at(today);
  if (/^(tomorrow|tmrw|tmr|tomorow|tommorow|tommorrow)$/.test(s)) return at(today.add({ days: 1 }));
  if (/^(day after( tomorrow)?|overmorrow)$/.test(s)) return at(today.add({ days: 2 }));
  if ((m = s.match(/^end (this |next )?(week|month)$/))) {
    if (m[2] === "month") return at(today.add({ months: m[1] === "next " ? 1 : 0 }).with({ day: 31 }, { overflow: "constrain" }));
    let d = today.add({ days: 7 - today.dayOfWeek + (m[1] === "next " ? 7 : 0) });
    while (!works(d) && d.dayOfWeek > 1) d = d.subtract({ days: 1 });
    return at(d);
  }
  if ((m = s.match(/^(this |next )?([a-z]+)(?: (this|next) week)?$/)) && index(DAYS, m[2]) >= 0) {
    const want = index(DAYS, m[2]) + 1, monday = today.subtract({ days: today.dayOfWeek - 1 }), next = m[1] === "next " || m[3] === "next";
    if (next) return at(monday.add({ days: 7 + want - 1 }));
    if (m[1] === "this " || m[3] === "this") return at(monday.add({ days: want - 1 }));
    return at(today.add({ days: ((want - today.dayOfWeek + 6) % 7) + 1 }));
  }
  // A weekday beside a date is only a check: "Friday 8 January" must be a Friday.
  let want = 0;
  const lead = s.match(/^([a-z]+) (?=\d|[a-z]+ \d)/);
  if (lead && index(DAYS, lead[1]) >= 0) { want = index(DAYS, lead[1]) + 1; s = s.slice(lead[0].length); }
  const make = (y: number | null, mo: number, d: number) => {
    try {
      let v = Temporal.PlainDate.from({ year: y ?? today.year, month: mo, day: d }, { overflow: "reject" });
      if (y === null && Temporal.PlainDate.compare(v, today) < 0) v = v.add({ years: 1 });
      return want && v.dayOfWeek !== want ? null : at(v);
    } catch { return null; }
  };
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return make(Number(m[1]), Number(m[2]), Number(m[3]));
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?$/))) return make(m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : null, Number(m[2]), Number(m[1]));
  if ((m = s.match(/^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/)) && index(MONTHS, m[2]) >= 0) return make(m[3] ? Number(m[3]) : null, index(MONTHS, m[2]) + 1, Number(m[1]));
  if ((m = s.match(/^([a-z]+) (\d{1,2})(?: (\d{4}))?$/)) && index(MONTHS, m[1]) >= 0) return make(m[3] ? Number(m[3]) : null, index(MONTHS, m[1]) + 1, Number(m[2]));
  if ((m = s.match(/^(\d{1,2})$/))) {
    const d = Number(m[1]);
    for (let i = 0; i < 3; i++) { const mo = today.with({ day: 1 }).add({ months: i }); if (d >= 1 && d <= mo.daysInMonth && Temporal.PlainDate.compare(mo.with({ day: d }), today) >= 0) return at(mo.with({ day: d })); }
  }
  return null;
}

const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}:]+/gu, " ").trim();
/** The words really came from the person. A date the model made up fails this and is asked for instead. */
export const wasSaid = (words: string, text: string) => { const w = flat(words); return !!w && ` ${flat(text)} `.includes(` ${w} `); };
