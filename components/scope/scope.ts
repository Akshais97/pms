// Adapted from Client_Portal_Agent_Kit/workshop/components/scope/scope.ts.
// Scope arithmetic and the overflow rules (TRD section 7). Pure functions, no dates and no money.
// `ledger` is the portal's own formula (portal/lib/server/services/scope.ts#ledger), so both always agree.

export type ScopeLine = {
  id: string;
  category: string;
  /** Units in the signed scope for the period. */
  original: number;
  /** Extra units the client approved. */
  approvedExtras: number;
  delivered: number;
  /** Accepted work that isn't delivered yet. */
  committed?: number;
  /** Extra units quoted and waiting for the client's decision. They add nothing until approved. */
  pending?: number;
  /** Extra units the client declined. The overdelivery stays on record. */
  declined?: number;
};

export function ledger({ original, approvedExtras, delivered }: Pick<ScopeLine, "original" | "approvedExtras" | "delivered">) {
  return {
    authorised: original + approvedExtras,
    remaining: Math.max(0, original + approvedExtras - delivered),
    originalCovered: Math.min(delivered, original),
    originalOverflow: Math.max(0, delivered - original),
    unauthorised: Math.max(0, delivered - original - approvedExtras),
    /** Null when nothing was contracted: there is no percentage of zero. */
    fulfilment: original > 0 ? Math.min(delivered, original) / original : null,
  };
}

/** Across categories. Each is capped at its own quota, so extra banners never make up for missing stories. */
export function fulfilment(lines: ScopeLine[]) {
  const contracted = lines.reduce((n, l) => n + l.original, 0);
  const covered = lines.reduce((n, l) => n + ledger(l).originalCovered, 0);
  return { contracted, covered, rate: contracted ? covered / contracted : null };
}

export type Overflow = {
  line: ScopeLine;
  /** over: delivered beyond what was authorised. coming: accepted work will pass it. */
  kind: "over" | "coming";
  units: number;
};

/** Lines that need a decision, worst first. Work inside approved extras is not an overflow. */
export function overflows(lines: ScopeLine[]): Overflow[] {
  return lines.flatMap((line): Overflow[] => {
    const { unauthorised, authorised } = ledger(line);
    if (unauthorised > 0) return [{ line, kind: "over", units: unauthorised }];
    const planned = line.delivered + (line.committed ?? 0) - authorised;
    return planned > 0 ? [{ line, kind: "coming", units: planned }] : [];
  }).sort((a, b) => Number(b.kind === "over") - Number(a.kind === "over") || b.units - a.units);
}

export const units = (n: number) => `${n} ${n === 1 ? "unit" : "units"}`;
/** The evidence behind an alarm. Facts only: who pays is for people to agree. */
export function explain({ line, kind, units: n }: Overflow): string[] {
  const agreed = line.approvedExtras ? `${line.original} agreed plus ${line.approvedExtras} approved extra` : line.original ? `${line.original} agreed` : "No contracted units";
  return [
    `${line.delivered} delivered`,
    agreed,
    kind === "coming" && `${line.committed} more accepted, ${n} too many`,
    line.pending ? `${line.pending} extra waiting for a decision` : line.declined ? `The client declined ${line.declined} extra` : kind === "over" && "No approval on record for the rest",
  ].filter((x): x is string => !!x);
}
