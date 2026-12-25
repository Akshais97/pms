/** What a delay is about, read from its episode key. Anything a person raised is "manual". */
export type DelayKind = "brief" | "review" | "intake" | "revision" | "task" | "manual";
export const DELAY_LABEL: Record<DelayKind, string> = {
  brief: "Late brief", review: "Late client review", intake: "Late brief review", revision: "Late revision", task: "Late task", manual: "Reported",
};
export function delayKind(episodeKey: string): DelayKind {
  const k = episodeKey.split(":", 1)[0];
  return k in DELAY_LABEL ? (k as DelayKind) : "manual";
}
export const isAutomatic = (episodeKey: string) => delayKind(episodeKey) !== "manual";

/** Total length of possibly overlapping spans: two delays at once count the clock once. */
export function mergeSpans(spans: { from: number; to: number }[]) {
  const out: { from: number; to: number }[] = [];
  for (const s of spans.filter((x) => x.to > x.from).sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && s.from <= last.to) last.to = Math.max(last.to, s.to);
    else out.push({ ...s });
  }
  return out;
}
