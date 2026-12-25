"use client";
// An invitation and its answers: Going, Can't, or another time. The organiser sees who said what, takes a suggested time
// with one press, and can put the old time back.
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CalendarClock, Check, CircleHelp, Crown, Undo2, X } from "lucide-react";
import { api, ApiClientError, errMsg, newRequestId } from "@/lib/client/api";
import { isoToZoned, zonedToIso } from "@/lib/shared/zoned";
import type { Json } from "@/lib/shared/json";
import type { Invitation } from "@/lib/server/services/invites";
import "./calendar.css";

export type Invite = Json<Invitation>;
const ICON = { organiser: Crown, accepted: Check, declined: X, suggested: CalendarClock, waiting: CircleHelp };
const SAID = { organiser: "organised it", accepted: "is going", declined: "can't make it", suggested: "suggests another time", waiting: "hasn't answered" };

export function InviteCard({ id, accountId, timezone, invite, onChange, compact }: { id: string; accountId: string; timezone: string; invite: Invite; onChange: () => void; compact?: boolean }) {
  const [form, setForm] = useState<"suggest" | "move" | null>(null), [at, setAt] = useState(""), [note, setNote] = useState("");
  const rid = useRef(newRequestId());
  const url = `/api/portal/clients/${accountId}/meetings/${id}`;
  const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: timezone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
  const act = useMutation({
    mutationFn: (v: { answer?: "accepted" | "declined" | "suggested"; move?: string }) => api(`${url}/${v.move ? "time" : "answer"}`, { method: "PUT", json: v.move
      ? { requestId: rid.current, expectedRevision: invite.revision, startsAt: v.move }
      : { requestId: rid.current, answer: v.answer, forStartsAt: invite.startsAt, ...(v.answer === "suggested" ? { suggestedAt: zonedToIso(at, timezone) ?? "" } : {}), ...(note.trim() ? { note: note.trim() } : {}) } }),
    onSuccess: () => { rid.current = newRequestId(); setForm(null); setNote(""); onChange(); },
    // A refused answer usually means the time moved: show the new one.
    onError: (e) => { if (e instanceof ApiClientError && e.status < 500) rid.current = newRequestId(); if (e instanceof ApiClientError && e.status === 409) onChange(); },
  });
  const open = invite.status === "scheduled", guest = open && invite.mine !== null && invite.mine !== "organiser", busy = act.isPending;
  const fe = act.error instanceof ApiClientError ? act.error.fieldErrors ?? {} : {};
  const show = (f: "suggest" | "move") => { act.reset(); setAt(isoToZoned(invite.startsAt, timezone)); setForm(form === f ? null : f); };
  return (
    <div className="ci" data-compact={compact || undefined}>
      <ul className="ci-guests" aria-label="People and their answers">
        {invite.guests.map((g) => {
          const Icon = ICON[g.answer];
          return (
            <li key={g.id} data-answer={g.answer}>
              <span aria-hidden><Icon size={13} /></span>
              <div><b>{g.name}</b> {SAID[g.answer]}{g.suggestedAt && <>: <b>{when(g.suggestedAt)}</b></>}{g.note && <q>{g.note}</q>}</div>
              {g.suggestedAt && invite.canEdit && open && <button type="button" className="btn sm" disabled={busy} onClick={() => act.mutate({ move: g.suggestedAt! })}>Move to this time</button>}
            </li>
          );
        })}
      </ul>
      {guest && (
        <div className="ci-answer" role="group" aria-label="Can you make it?">
          <button type="button" aria-pressed={invite.mine === "accepted"} disabled={busy} onClick={() => act.mutate({ answer: "accepted" })} data-kind="yes"><Check size={16} aria-hidden />{invite.mine === "accepted" ? "Going" : "Accept"}</button>
          <button type="button" aria-pressed={invite.mine === "suggested"} aria-expanded={form === "suggest"} disabled={busy} onClick={() => show("suggest")} data-kind="time"><CalendarClock size={16} aria-hidden />Another time</button>
          <button type="button" aria-pressed={invite.mine === "declined"} disabled={busy} onClick={() => act.mutate({ answer: "declined" })} data-kind="no"><X size={16} aria-hidden />{invite.mine === "declined" ? "Declined" : "Decline"}</button>
        </div>
      )}
      {invite.canEdit && open && (
        <div className="ci-own">
          <button type="button" className="btn sm" aria-expanded={form === "move"} disabled={busy} onClick={() => show("move")}><CalendarClock size={15} aria-hidden /> Change time</button>
          {invite.previousStartsAt && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => act.mutate({ move: invite.previousStartsAt! })}><Undo2 size={15} aria-hidden /> Back to {when(invite.previousStartsAt)}</button>}
        </div>
      )}
      {form && (
        <form className="ci-form" onSubmit={(e) => { e.preventDefault(); if (!busy) act.mutate(form === "suggest" ? { answer: "suggested" } : { move: zonedToIso(at, timezone) ?? "" }); }}>
          <label className="field"><span className="label">{form === "suggest" ? "Which time works?" : "New time"}</span><input className="input" type="datetime-local" required value={at} title={`Time zone: ${timezone}`} onChange={(e) => setAt(e.target.value)} />{(fe.suggestedAt ?? fe.startsAt) && <span className="err">{fe.suggestedAt ?? fe.startsAt}</span>}</label>
          {form === "suggest" && <label className="field"><span className="label">Note (optional)</span><input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>}
          <div className="ci-own"><button className="btn sm primary" disabled={busy}>{form === "suggest" ? "Suggest this time" : "Move and tell everyone"}</button><button type="button" className="btn sm ghost" onClick={() => setForm(null)}>Cancel</button></div>
        </form>
      )}
      {act.error && !Object.keys(fe).length && <p className="err" role="alert">{errMsg(act.error)}</p>}
    </div>
  );
}
