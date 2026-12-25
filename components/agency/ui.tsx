"use client";
// Shared pieces of the agency workspace: client filter, side panel, fields, dates and saving.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { motionOk } from "@/lib/motion";
import { Building2, X } from "lucide-react";
import { api, ApiClientError, errMsg, newRequestId } from "@/lib/client/api";
import { isoToZoned } from "@/lib/shared/zoned";
import { PageHead, When } from "@/components/ui";
import { useAgency } from "./AgencyShell";
import { PER_CLIENT } from "./ClientSwitch";

gsap.registerPlugin(useGSAP);

/** Filters and open panels live in the address, so a link or the Back button brings the same view back. */
export function useParams() {
  const sp = useSearchParams();
  const path = usePathname();
  const set = useCallback((patch: Record<string, string | null>, push = false) => {
    const p = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k); }
    const url = p.size ? `${path}?${p}` : path;
    if (push) window.history.pushState(null, "", url); else window.history.replaceState(null, "", url);
  }, [path]);
  return [sp, set] as const;
}

/** Send one change. A retry of the same details reuses the same request ID, so nothing is saved twice. */
export function useSave() {
  const qc = useQueryClient();
  const { say } = useAgency();
  const last = useRef<{ sig: string; id: string } | null>(null);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const save = useCallback(async <T = Record<string, unknown>,>(path: string, method: "POST" | "PUT" | "PATCH" | "DELETE", payload: Record<string, unknown>, done?: string): Promise<T | null> => {
    if (running.current) return null;
    const sig = JSON.stringify([path, method, payload]);
    if (last.current?.sig !== sig) last.current = { sig, id: newRequestId() };
    running.current = true;
    setBusy(true); setError(null); setFields({});
    try {
      const r = await api<T>(path, { method, json: { requestId: last.current.id, ...payload } });
      last.current = null;
      void qc.invalidateQueries();
      if (done) say(done);
      return r;
    } catch (e) {
      const f = e instanceof ApiClientError ? e.fieldErrors ?? {} : {};
      setFields(f);
      setError(Object.values(f)[0] ?? errMsg(e));
      // Someone else changed it first: show the latest beside what was typed.
      if (e instanceof ApiClientError && e.status === 409) void qc.invalidateQueries({ queryKey: ["agency"] });
      return null;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [qc, say]);
  return { save, busy, error, fields, clear: useCallback(() => { setError(null); setFields({}); }, []) };
}

// Unsent text survives closing a panel, for as long as the tab stays open.
const drafts = new Map<string, unknown>();
export function useDraft<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => (drafts.has(key) ? (drafts.get(key) as T) : initial));
  const change = useCallback((next: T) => { drafts.set(key, next); setValue(next); }, [key]);
  const reset = useCallback((next: T) => { drafts.delete(key); setValue(next); }, [key]);
  return [value, change, reset] as const;
}

export function AgencyHead({ title, eyebrow, all = true, children }: { title: string; eyebrow?: string; all?: boolean; children?: ReactNode }) {
  return <PageHead eyebrow={eyebrow ?? "Agency workspace"} title={title}>{children}<ClientFilter all={all} /></PageHead>;
}

export function useClient(required = false) {
  const { clients } = useAgency();
  const [sp, set] = useParams();
  const picked = clients.find((c) => c.accountId === sp.get("client")) ?? (required ? clients[0] : undefined);
  return { client: picked, pick: (id: string | null) => set({ ...Object.fromEntries(PER_CLIENT.map((k) => [k, null])), client: id }, true) };
}
export function ClientFilter({ all }: { all: boolean }) {
  const { clients } = useAgency();
  const { client, pick } = useClient(!all);
  if (!clients.length) return null;
  return (
    <label className="ag-filter">
      <Building2 size={16} aria-hidden /><span className="sr-only">Client</span>
      <select value={client?.accountId ?? ""} onChange={(e) => pick(e.target.value || null)}>
        {all && <option value="">All clients</option>}
        {clients.map((c) => <option key={c.accountId} value={c.accountId}>{c.accountName}</option>)}
      </select>
    </label>
  );
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string; count?: number }[]; onChange: (v: T) => void; label: string }) {
  const root = useRef<HTMLDivElement>(null);
  const previous = useRef<string>(value);
  useGSAP(() => {
    const group = root.current;
    const current = group?.querySelector<HTMLButtonElement>("[aria-pressed=true]");
    const old = group?.querySelector<HTMLButtonElement>(`[data-id="${CSS.escape(previous.current)}"]`);
    previous.current = value;
    if (!group || !current || !old || current === old || !motionOk()) return;
    const slider = group.querySelector(".ag-selection");
    if (!slider) return;
    gsap.fromTo(slider, { x: old.offsetLeft, y: old.offsetTop, scaleX: old.offsetWidth, opacity: 1 },
      { x: current.offsetLeft, y: current.offsetTop, scaleX: current.offsetWidth, duration: 0.23,
        ease: "power3.out", onComplete: () => { gsap.set(slider, { opacity: 0 }); } });
  }, { scope: root, dependencies: [value], revertOnUpdate: true });
  return (
    <div ref={root} className="ag-seg" role="group" aria-label={label} onKeyDown={event => {
      const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
      const index = buttons.indexOf(event.target as HTMLButtonElement);
      if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const target = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
        : (index + (event.key === "ArrowLeft" ? -1 : 1) + buttons.length) % buttons.length;
      buttons[target]?.focus();
    }}>
      <i className="ag-selection" aria-hidden />
      {options.map((o) => <button key={o.id} data-id={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)}>{o.label}{o.count !== undefined && <span>{o.count}</span>}</button>)}
    </div>
  );
}

/** A panel beside the work. Escape, the close button and the backdrop close it, and focus goes back where it was. */
export function Drawer({ title, eyebrow, badge, onClose, children, wide }: { title: string; eyebrow?: ReactNode; badge?: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const el = ref.current!, from = document.activeElement as HTMLElement | null;
    el.showModal();
    return () => { el.close(); from?.focus?.({ preventScroll: true }); };
  }, []);
  return (
    <dialog ref={ref} className="ag-drawer" data-wide={wide || undefined} aria-labelledby={id} onCancel={(e) => { if (e.target === ref.current) { e.preventDefault(); onClose(); } }} onPointerDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="ag-drawer-in">
        <header><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h2 id={id}>{title}</h2>{badge}</div><button type="button" className="ag-x" aria-label="Close" onClick={onClose}><X size={20} aria-hidden /></button></header>
        <div className="ag-drawer-body">{children}</div>
      </div>
    </dialog>
  );
}

export function Field({ label, hint, error, children, className = "" }: { label: string; hint?: ReactNode; error?: string; children: ReactNode; className?: string }) {
  return <label className={`field ${className}`}><span className="label">{label}</span>{children}{hint && <span className="hint">{hint}</span>}{error && <span className="err">{error}</span>}</label>;
}
export const Problem = ({ text }: { text: string | null }) => (text ? <div className="alert error small" role="alert">{text}</div> : null);

/** Asks once more before something that is hard to undo. */
export function Sure({ children, ask, yes, onYes, busy, className = "btn sm ghost" }: { children: ReactNode; ask: string; yes: string; onYes: () => void; busy?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className={className} disabled={busy} onClick={() => setOpen(true)}>{children}</button>;
  return (
    <span className="ag-sure" role="group" aria-label={ask}>
      <span>{ask}</span>
      <button type="button" className="btn sm danger" disabled={busy} autoFocus onClick={() => { setOpen(false); onYes(); }}>{yes}</button>
      <button type="button" className="btn sm" onClick={() => setOpen(false)}>Keep</button>
    </span>
  );
}

const initials = (name: string) => {
  const w = name.replace(/\(.*?\)/g, "").trim().split(/\s+/).filter(Boolean);
  return !w.length ? "?" : (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase();
};
/** Initials and the person's name. Unassigned work gets a dashed ring. */
export function Who({ name, quiet }: { name: string | null | undefined; quiet?: boolean }) {
  const { user } = useAgency();
  const person = name === "You" ? user.displayName : name;
  const tone = [...(person ?? "")].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0) % 4;
  return <span className="ag-who-chip"><span className="ag-face" data-tone={name ? tone : "none"} aria-hidden>{person ? initials(person) : ""}</span><span className={quiet ? "sr-only" : undefined}>{name ?? "Unassigned"}</span></span>;
}

/** A deadline in plain words, measured against the server's clock. */
export function Due({ at, now, tz, done }: { at: string | null | undefined; now: string; tz?: string; done?: boolean }) {
  if (!at) return <span className="muted">No date</span>;
  const late = Date.parse(now) - Date.parse(at);
  if (done || late <= 0) return <When at={at} tz={tz} />;
  const h = Math.floor(late / 3600_000);
  return <span className="ag-late">{h < 1 ? "Just overdue" : h < 48 ? `${h} h overdue` : `${Math.floor(h / 24)} days overdue`}<span className="sr-only">, due <When at={at} tz={tz} /></span></span>;
}

export function DateTime({ value, onChange, tz, ...rest }: { value: string; onChange: (v: string) => void; tz: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  return <input type="datetime-local" className="input" value={value} title={`Time zone: ${tz}`} onChange={(e) => onChange(e.target.value)} {...rest} />;
}
export const local = (iso: string | null | undefined, tz: string) => (iso ? isoToZoned(iso, tz) : "");

export function PersonSelect({ people, value, onChange, none = "Unassigned", ...rest }: { people: { id: string; name: string; title?: string | null }[]; value: string; onChange: (v: string) => void; none?: string } & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "value" | "onChange">) {
  return <select className="input" value={value} onChange={(e) => onChange(e.target.value)} {...rest}><option value="">{none}</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.title ? ` (${p.title})` : ""}</option>)}</select>;
}

/** Hours typed as "1.5" become whole minutes. Empty stays "not estimated". */
export const toMinutes = (hours: string) => (hours.trim() === "" ? null : Math.round(Number(hours) * 60));
export const toHours = (m: number | null | undefined) => (m == null ? "" : String(Math.round((m / 60) * 100) / 100));
export const monthName = (period: string | null | undefined) => (period ? new Date(`${period}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) : "");
export { thisMonth } from "@/lib/client/agency-data";
export function money(minor: number, currency: string) {
  try { return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100); } catch { return `${currency} ${minor / 100}`; }
}

export function NoClients() {
  const { isManager } = useAgency();
  return <div className="empty">You aren’t on any client yet. {isManager ? "Add yourself to one in Admin." : "Ask a project manager to add you to one."}</div>;
}
