/** Agency rules kept per client in `accounts.settings.agency`. Every missing value falls back to the default here. */
export type AgencyPolicy = {
  /** Working minutes the agency has to review a complete brief. */
  briefReviewMinutes: number;
  /** A brand manager must pass a version before quality check and release. Nobody passes a version they prepared. */
  internalReview: boolean;
};
export const DEFAULT_POLICY: AgencyPolicy = { briefReviewMinutes: 120, internalReview: true };

export function agencyPolicy(raw: unknown): AgencyPolicy {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const minutes = r.briefReviewMinutes;
  return {
    briefReviewMinutes: typeof minutes === "number" && Number.isInteger(minutes) && minutes >= 30 && minutes <= 4800 ? minutes : DEFAULT_POLICY.briefReviewMinutes,
    internalReview: typeof r.internalReview === "boolean" ? r.internalReview : DEFAULT_POLICY.internalReview,
  };
}

/** The production board, left to right. The lane is worked out from the record; it is never stored on its own. */
export const LANES = [
  { id: "queued", title: "To make", hint: "Planned, not started" },
  { id: "making", title: "Making", hint: "In production or being revised" },
  { id: "internal", title: "Brand review", hint: "With a brand manager" },
  { id: "quality", title: "Quality & release", hint: "Final check, then to the client" },
  { id: "client", title: "With client", hint: "Waiting for their decision" },
] as const;
export type Lane = (typeof LANES)[number]["id"] | "approved";

export type LaneInput = { stage: string; version: { status: string } | null; review: { outcome: string | null } | null; needsReview: boolean };
export function laneOf({ stage, version, review, needsReview }: LaneInput): Lane {
  if (!version || version.status === "superseded") return stage === "making" ? "making" : "queued";
  if (version.status === "approved") return "approved";
  if (version.status === "in_review") return "client";
  if (version.status === "changes_requested") return "making";
  if (review && review.outcome === null) return "internal";
  if (needsReview && review?.outcome !== "approved") return "making";
  return "quality";
}

export const CATEGORIES = ["posts", "reels", "stories", "web_banners", "emailers", "in_store", "performance"] as const;
export const words = (key: string) => key.replace(/_/g, " ");
/** The same words, without the plural when there is one of them: "1 extra reel", "2 extra reels". */
export const unit = (n: number, key: string) => n === 1 ? words(key).replace(/ies$/, "y").replace(/s$/, "") : words(key);
/** The same words at the start of a label: "Web banners". */
export const typeName = (key: string) => { const w = words(key); return w.charAt(0).toUpperCase() + w.slice(1); };

/** "2 h", "1 h 30 min", "3 days" in working time. */
export function duration(minutes: number, dayMinutes = 480) {
  if (minutes < 60) return `${Math.round(minutes)} min`;
  if (minutes < dayMinutes * 2) {
    const h = Math.floor(minutes / 60), m = Math.round(minutes % 60);
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const d = Math.round((minutes / dayMinutes) * 10) / 10;
  return `${d} days`;
}
