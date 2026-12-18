"use client";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import { ApiClientError, errMsg } from "@/lib/client/api";

export function PageHead({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div>
        {eyebrow && <div className="eyebrow wipe">{eyebrow}</div>}
        <h1 className="title wipe">{title}</h1>
      </div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

/** Safe error with one recovery action. Never shows raw server text, JSON or stacks. */
export function ErrorState({ error, onRetry, homeHref }: { error: unknown; onRetry?: () => void; homeHref?: string }) {
  const notFound = error instanceof ApiClientError && error.status === 404;
  return (
    <div className="alert error" role="alert">
      <AlertTriangle size={18} aria-hidden />
      <div className="stack" style={{ gap: 8 }}>
        <span>{notFound ? "We couldn't find that, or you don't have access to it." : errMsg(error)}</span>
        <div className="row">
          {onRetry && !notFound && (
            <button className="btn sm" onClick={onRetry}>
              <RefreshCw size={14} aria-hidden /> Try again
            </button>
          )}
          {homeHref && notFound && (
            <Link className="btn sm" href={homeHref}>
              Back to Overview
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

export function Loading({ lines = 3, label = "Loading" }: { lines?: number; label?: string }) {
  return (
    <div className="stack" aria-busy="true" aria-live="polite">
      <span className="sr-only">{label}…</span>
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton" style={{ height: 20, width: `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}

export function Empty({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="empty">
      <div>{children}</div>
      {action && <div style={{ marginTop: 12 }}>{action}</div>}
    </div>
  );
}

export function Success({ children }: { children: React.ReactNode }) {
  return (
    <div className="alert ok" role="status">
      <CheckCircle2 size={18} aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export function FieldError({ id, msg }: { id: string; msg?: string }) {
  return msg ? (
    <div id={id} className="err">
      {msg}
    </div>
  ) : null;
}

const fmtOpts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };
export function When({ at, tz, dateOnly }: { at: string | Date | null | undefined; tz?: string; dateOnly?: boolean }) {
  if (!at) return <span className="muted">—</span>;
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return <span className="muted">—</span>;
  const opts: Intl.DateTimeFormatOptions = dateOnly ? { day: "numeric", month: "short", year: "numeric", timeZone: tz } : { ...fmtOpts, timeZone: tz };
  return <time dateTime={d.toISOString()}>{d.toLocaleString("en-IN", opts)}</time>;
}

export function Ratio({ r, suffix = "%" }: { r: { value: number; numerator: number; denominator: number } | null; suffix?: string }) {
  if (!r) return <span className="value na">No eligible items</span>;
  return (
    <span className="value">
      {Math.round(r.value * 1000) / 10}
      {suffix} <span className="small muted">({r.numerator}/{r.denominator})</span>
    </span>
  );
}

export const STAGE_LABEL: Record<string, string> = { planned: "Planned", in_progress: "In progress", awaiting_client: "Awaiting client", in_review: "In review", complete: "Complete", cancelled: "Cancelled" };
export const VERSION_LABEL: Record<string, string> = { draft: "Preparing", qa_passed: "QA cleared", in_review: "Awaiting review", changes_requested: "Changes requested", approved: "Approved", superseded: "Superseded" };
export function SideBadge({ side }: { side: string }) {
  return <span className={`badge ${side === "client" ? "client" : side === "agency" ? "agency" : ""}`}>{side === "client" ? "Client" : side === "agency" ? "Agency" : side}</span>;
}
