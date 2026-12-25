// Canonical performance metric definitions and the pure comparison rules shared by the report viewer,
// Reports & Analytics, the CSV export and the assistant. One definition, so every consumer agrees.

export const PLATFORMS = ["Instagram", "Facebook", "LinkedIn", "TikTok", "YouTube", "Social media"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const METRIC_LABELS: Record<string, string> = {
  views: "Views", impressions: "Impressions", reach: "Reach", viewers: "Viewers", interactions: "Interactions",
  accountsEngaged: "Accounts engaged", profileVisits: "Profile visits", linkClicks: "Link clicks", followers: "Followers",
  netFollowers: "Net followers", follows: "Follows", unfollows: "Unfollows", engagementRate: "Engagement rate",
  organicViews: "Organic views", paidViews: "Paid views", nonFollowers: "Views from non-followers",
  viewsGrowth: "Monthly change in views", "format:posts": "Posts", "format:reels": "Reels", "format:stories": "Stories",
};

export type MetricStatus = "extracted" | "uncertain" | "confirmed" | "corrected" | "manual";
export type DraftMetric = {
  platform: string; key: string; label: string; value: number | null; unit: "count" | "percent";
  page: number | null; status: MetricStatus; source: "text" | "ai" | "manual";
};
export type MetricRow = DraftMetric & { id?: string; extractedValue?: number | null; note?: string };

/** A row still needs a person before it can be published. */
export const needsReview = (m: Pick<DraftMetric, "status" | "value">) => m.status === "uncertain" || m.value == null;

export type PublishedMetric = { reportId: string; period: string; platform: string; key: string; label: string; value: number; unit: "count" | "percent"; page: number | null };

export type Comparison = PublishedMetric & {
  previous: number | null;
  previousPeriod: string | null;
  /** Relative change. Null when there is no compatible previous value or it was zero (no percentage of zero). */
  change: number | null;
};

/** Compare like with like: same platform, metric and unit. Percent metrics compare in points, not relative change. */
export function compareMetrics(current: PublishedMetric[], previous: PublishedMetric[]): Comparison[] {
  return current.map(m => {
    const p = previous.find(x => x.platform === m.platform && x.key === m.key && x.unit === m.unit);
    const change = !p ? null : m.unit === "percent" ? m.value - p.value : p.value === 0 ? null : (m.value - p.value) / p.value;
    return { ...m, previous: p?.value ?? null, previousPeriod: p?.period ?? null, change };
  });
}

/** Months between two YYYY-MM values, inclusive. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while ((y < ty || (y === ty && m <= tm)) && out.length < 25) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

/** The same number of months immediately before [from, to]. */
export function previousWindow(from: string, to: string): { from: string; to: string } {
  const n = monthsBetween(from, to).length;
  const shift = (p: string, k: number) => { const [y, m] = p.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 - k, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
  return { from: shift(from, n), to: shift(from, 1) };
}
