"use client";
// Adapted from Marketerp/files/app/assistant/assistant.tsx and reply.tsx (AI assistant opening and conversation
// animations). Same dialog, launcher, Ctrl/⌘+K shortcut, "thinking" phases and ink-in reply. The demo answer
// table is replaced by the portal's own assistant: questions are answered from tested services, and requests to change
// something come back as a plan that the person checks and runs (components/assistant/PlanCard.tsx).
// Styles: components/kit/assistant.css, copied by scripts/sync-kit.mjs.
import Link from "next/link";
import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUp, Mic, X } from "lucide-react";
import { api, errMsg } from "@/lib/client/api";
import { canRecord, useRecorder, Voice } from "@/components/comments/Recorder";
import { PlanCard, planLine, type Plan } from "@/components/assistant/PlanCard";
import { parseAnswer, plainAnswer, type Part } from "@/lib/shared/answer-format";
import "@fontsource-variable/montserrat";
import "./assistant.css";

import type { Display } from "@/lib/server/services/assistant";
export type Answer = { ok: boolean; text: string; links: { label: string; href: string }[]; fallback?: { actions: { title: string; link: string }[] }; displays?: Display[]; plan?: Plan };

/** A view the server built from authorised records. Only these three shapes render; anything else is ignored. */
function DisplayBlock({ d, href, onNavigate }: { d: Display; href: string; onNavigate: () => void }) {
  const open = <Link href={href} onClick={onNavigate} className="small">Open</Link>;
  if (d.kind === "table") return <figure className="ask-display" aria-label={d.title}><figcaption className="spread"><strong>{d.title}</strong>{open}</figcaption>
    <div className="table-wrap"><table className="table"><thead><tr>{d.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
      <tbody>{d.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} data-label={d.columns[j]}>{v == null ? "—" : String(v)}</td>)}</tr>)}</tbody></table></div></figure>;
  if (d.kind === "kpis") return <figure className="ask-display" aria-label={d.title}><figcaption className="spread"><strong>{d.title}</strong>{open}</figcaption>
    <div className="grid cols-4">{d.items.map((k) => <div key={k.label} className="card stat"><span>{k.label}</span><strong>{k.value}</strong>{k.detail && <small>{k.detail}</small>}</div>)}</div></figure>;
  if (d.kind === "bars") {
    const max = Math.max(1, ...d.items.map((i) => i.value));
    return <figure className="ask-display" aria-label={d.title}><figcaption className="spread"><strong>{d.title}</strong>{open}</figcaption>
      <ul className="list">{d.items.map((i) => <li key={i.label}><div className="spread small"><span>{i.label}</span><strong>{i.display}</strong></div><div className="pbar" aria-hidden><span style={{ width: `${(i.value / max) * 100}%` }} /></div></li>)}</ul></figure>;
  }
  return null;
}
type Turn = { question: string; answer?: Answer };

const noop = () => () => {};
const OpenChat = createContext<(question?: string) => void>(() => {});
export const useAskAssistant = () => useContext(OpenChat);

const phases = ["Reading your workspace", "Finding the work and people", "Checking the details", "Writing it up"];

function Thinking() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setStep((i) => Math.min(i + 1, phases.length - 1)), 1600);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="thinking" role="status">
      <span aria-hidden><i /><i /><i /></span><span key={step}>{phases[step]}</span>
    </div>
  );
}

function Reply({ answer, home, onNavigate, onPlan }: { answer: Answer; home: string; onNavigate: () => void; onPlan: (p: Plan) => void }) {
  const [copy, setCopy] = useState("Copy");
  const reset = useRef<number>(undefined);
  useEffect(() => () => clearTimeout(reset.current), []);
  const inside = (href: string) => /^\/(w|agency)\/[\w-]/.test(href), safe = (href: string) => (inside(href) ? href : home);
  // Lists, **bold** and [title](link) in the reply become elements; a link outside the portal stays plain text.
  const blocks = parseAnswer(answer.plan && answer.plan.status !== "proposed" ? "Here is what I did." : answer.text, inside);
  const linked = new Set(blocks.flatMap((b) => b.items.flat().flatMap((p) => (p.href ? [p.href] : []))));
  const more = answer.links.filter((l) => !linked.has(l.href));
  async function copyText() {
    try {
      await navigator.clipboard.writeText(plainAnswer(blocks));
      setCopy("Copied");
    } catch {
      setCopy("Copy unavailable · Select text instead");
    }
    clearTimeout(reset.current);
    reset.current = window.setTimeout(() => setCopy("Copy"), 2200);
  }
  // Word-by-word timing, counted during this render only.
  const words = { n: 0 };
  const next = (count = 1) => {
    const style = { animationDelay: Math.min(words.n, 260) * 23 + "ms" };
    words.n += count;
    return style;
  };
  const ink = (text: string) => text.split(/(\s+)/).map((token, k) => (token.trim() ? <span className="ink" key={k} style={next()}>{token}</span> : token));
  // A link resolves as one piece so its underline stays continuous; it still advances the word-by-word timing.
  const line = (parts: Part[]) =>
    parts.map((p, j) =>
      p.href ? (
        <Link key={j} className="ink" href={p.href} onClick={onNavigate} style={next(p.text.split(/\s+/).filter(Boolean).length)}>{p.strong ? <strong>{p.text}</strong> : p.text}</Link>
      ) : p.strong ? <strong key={j}>{ink(p.text)}</strong> : <Fragment key={j}>{ink(p.text)}</Fragment>,
    );
  return (
    <div className="reply">
      {blocks.map((b, i) => {
        const gap = i > 0 && (b.list || blocks[i - 1].list) ? { marginTop: 14 } : undefined;
        if (!b.list) return <p key={i} style={gap}>{line(b.items[0])}</p>;
        const List = b.list;
        return (
          <List key={i} style={{ ...gap, paddingLeft: 20, listStyle: List === "ul" ? "disc" : "decimal" }}>
            {b.items.map((item, j) => <li key={j} style={j ? { marginTop: 8 } : undefined}>{line(item)}</li>)}
          </List>
        );
      })}
      {answer.fallback?.actions?.length ? (
        <ul style={{ margin: "12px 0 0", paddingLeft: 18 }}>
          {answer.fallback.actions.map((a) => <li key={a.link} className="ink" style={next()}><Link href={safe(a.link)} onClick={onNavigate}>{a.title}</Link></li>)}
        </ul>
      ) : null}
      {more.length > 0 && (
        <p style={answer.fallback?.actions?.length || blocks.at(-1)?.list ? { marginTop: 14 } : undefined}>
          {more.map((l, i) => (
            <span key={l.href}>{i > 0 && " · "}<Link className="ink" href={safe(l.href)} onClick={onNavigate} style={next()}>{l.label}</Link></span>
          ))}
        </p>
      )}
      {answer.displays?.map((d, i) => <DisplayBlock key={i} d={d} href={safe(d.link ?? home)} onNavigate={onNavigate} />)}
      {answer.plan ? <PlanCard start={answer.plan} onChange={onPlan} onNavigate={onNavigate} /> : <button className="copy ink" style={{ animationDelay: (Math.min(words.n, 260) + 2) * 23 + "ms" }} onClick={copyText} aria-live="polite">{copy}</button>}
    </div>
  );
}

export function AskProject({ label = "Ask about this account" }: { label?: string }) {
  const open = useContext(OpenChat);
  return (
    <button className="ask-project" onClick={() => open("What needs my attention right now, and what is blocked?")} aria-haspopup="dialog">
      <span className="ask-star" aria-hidden />{label}
    </button>
  );
}

/** Without an account it works across every client the agency person has. */
export function AssistantProvider({ accountId = "", accountName, agency = false, children, onOpenChange }: { accountId?: string; accountName: string; agency?: boolean; children: React.ReactNode; onOpenChange?: (open: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [chat, setChat] = useState<{ accountId: string; turns: Turn[] }>({ accountId, turns: [] });
  const turns = chat.accountId === accountId ? chat.turns : [];
  const setTurns = useCallback((fn: (t: Turn[]) => Turn[]) => setChat((c) => ({ accountId, turns: fn(c.accountId === accountId ? c.turns : []) })), [accountId]);
  const [draft, setDraft] = useState("");
  const mac = useSyncExternalStore(noop, () => /Mac|iPhone|iPad/.test(navigator.platform), () => false);
  const [isOpen, setIsOpen] = useState(false);
  const pending = !!turns.length && !turns.at(-1)?.answer;
  const base = accountId ? `/w/${accountId}` : "", home = accountId ? `${base}/overview` : "/agency/today", scope = accountId ? `?client=${accountId}` : "";
  const briefing = useQuery({ queryKey: ["briefing", accountId], queryFn: () => api<{ lines: string[]; top: { title: string; link: string }[] }>(`/api/portal/clients/${accountId}/briefing`), enabled: isOpen && !!accountId });
  const did = useQuery({ queryKey: ["operator", accountId], queryFn: () => api<{ runs: Plan[] }>(`/api/portal/operator${scope}`), enabled: isOpen && !turns.length });
  const [voice, setVoice] = useState(false), [mic, setMic] = useState(false), [note, setNote] = useState<string | null>(null);

  function reset() {
    setTurns(() => []);
    setDraft("");
    input.current?.focus({ preventScroll: true });
  }

  const before = useRef<Turn[]>([]);
  useEffect(() => { before.current = turns; });
  const send = useCallback(async (text: string, fresh = false, source: "text" | "voice" = "text") => {
    const question = text.trim();
    if (!question) return;
    setTurns((previous) => [...(fresh ? [] : previous), { question }]);
    setDraft(""); setNote(null);
    input.current?.focus({ preventScroll: true });
    const history = fresh ? [] : before.current.slice(-4).flatMap((t) => (t.answer ? [{ role: "user", text: t.question }, { role: "assistant", text: t.answer.plan ? planLine(t.answer.plan) : t.answer.text }] : [])).map((h) => ({ ...h, text: h.text.slice(0, 1500) }));
    let answer: Answer;
    try {
      answer = await api<Answer>("/api/portal/operator", { method: "POST", json: { text: question, source, client: accountId || null, history } });
    } catch (err) {
      setDraft(question); // keep the question so it can be retried
      answer = { ok: false, text: `${errMsg(err)} You can still open ${base ? "Pending Actions or Approvals" : "Today"} directly.`, links: base ? [{ label: "Open Pending Actions", href: `${base}/inbox?tab=actions` }, { label: "Open Approvals", href: `${base}/approvals` }] : [{ label: "Open Today", href: "/agency/today" }] };
    }
    setTurns((previous) => previous.map((t, i) => (i === previous.length - 1 && t.question === question && !t.answer ? { question, answer } : t)));
  }, [accountId, base, setTurns]);

  // Speech becomes text, and the text is sent as if it had been typed. The recording is dropped straight after.
  const rec = useRecorder(async (file) => {
    setVoice(true); setNote(null);
    try {
      const { text } = await api<{ text: string }>(`/api/portal/operator/listen${scope}`, { method: "POST", headers: { "Content-Type": file.type }, body: file });
      setVoice(false);
      void send(text, false, "voice");
    } catch (e) { setVoice(false); setNote(errMsg(e)); input.current?.focus({ preventScroll: true }); }
  });

  const open = useCallback((question?: string) => {
    setMic(canRecord());
    opener.current = document.activeElement?.closest(".kit-nav")
      ? document.querySelector<HTMLButtonElement>('.kit-nav [data-menu="Assistant"]')
      : document.activeElement as HTMLElement;
    if (!dialog.current?.open) dialog.current?.showModal();
    setIsOpen(true);
    onOpenChange?.(true);
    input.current?.focus({ preventScroll: true });
    if (question) send(question, true);
  }, [send, onOpenChange]);

  const close = () => dialog.current?.close();

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      const k = event.key.toLowerCase();
      if (!(event.metaKey || event.ctrlKey) || (k !== "k" && k !== "/") || event.repeat) return;
      event.preventDefault();
      if (dialog.current?.open) dialog.current.close();
      else open();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [open]);

  // A new question or answer comes into view. A change inside a card leaves the page where it is.
  const shown = `${turns.length}:${!!turns.at(-1)?.answer}`;
  useEffect(() => {
    const stream = log.current!;
    const latest = stream.lastElementChild as HTMLElement | null;
    if (shown.startsWith("0") || !latest) return;
    stream.scrollTop = Math.min(latest.offsetTop, stream.scrollHeight - stream.clientHeight);
  }, [shown]);


  const prompts = !accountId ? ["What is overdue across my clients?", "Who has the least booked this week?"] : ["What needs my attention right now?", "Which creatives are waiting for approval?", "What deadlines are coming up this week?", "Is anything blocked?"];
  // These fill the box, so the person puts in their own names and dates.
  const orders = agency ? ["Move … to Friday and tell the team why", "Give all overdue … work to whoever has the least booked", "Remind the client to approve …"] : ["Remind me about … tomorrow at 10 am", "Ask our agency for … by Monday", "Plan a call with … on Thursday at 4 pm"];
  const listening = rec.state !== "idle";

  return (
    <OpenChat.Provider value={open}>
      {children}
      <button className="ask-launch no-print" aria-label="Ask AI" aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" onClick={() => open()}>
        <span className="ask-star" aria-hidden />Ask AI <kbd>{mac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      <dialog
        className="ask-dialog" aria-labelledby="ask-heading" ref={dialog}
        onCancel={(e) => { if (listening) { e.preventDefault(); rec.stop(false); } }}
        onClose={() => { rec.stop(false); setIsOpen(false); onOpenChange?.(false); requestAnimationFrame(() => opener.current?.focus?.()); }}
        onClick={(e) => { if (e.target === e.currentTarget) close(); }}
      >
        <div className="ask-content">
          <header>
            <h2 id="ask-heading">Ask my AI</h2>
            <button onClick={reset}>New chat</button>
            <button onClick={close} aria-label="Close assistant">Esc</button>
          </header>
          <div className="ask-log" ref={log} role="log" aria-label="Conversation">
            {turns.length === 0 && (
              <section className="starters">
                <p>What would you like to know about {accountName}?</p>
                {briefing.data?.lines?.length ? (
                  <div style={{ margin: "14px 0 4px", color: "#bdbeba", fontSize: 15 }}>
                    {briefing.data.lines.slice(0, 4).map((l, i) => <div key={i} className="ink" style={{ animationDelay: i * 60 + "ms" }}>{l}</div>)}
                  </div>
                ) : null}
                <h3>Ask</h3>
                {prompts.map((prompt) => <button key={prompt} onClick={() => send(prompt)}>{prompt}</button>)}
                <h3>Or say what should happen. You check it before anything changes.</h3>
                {orders.map((o) => <button key={o} onClick={() => { setDraft(o); requestAnimationFrame(() => { const i = o.indexOf("…"); input.current?.focus(); input.current?.setSelectionRange(i, i + 1); }); }}>{o}</button>)}
                {!!did.data?.runs.length && <><h3>What you had me do</h3>{did.data.runs.slice(0, 3).map((r) => <div key={r.id} className="ask-did"><button onClick={() => setTurns(() => [{ question: "Show what you did", answer: { ok: true, text: planLine(r), links: [], plan: r } }])}>{r.steps[0]?.title}{r.steps.length > 1 ? ` and ${r.steps.length - 1} more` : ""}</button><small>{r.status === "undone" ? "Undone" : r.status === "partly" ? "Partly done" : "Done"} {new Date(r.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })}</small></div>)}</>}
              </section>
            )}
            {turns.map(({ question, answer }, i) => (
              <section className="turn" key={i}>
                <p className="question">{question}</p>
                <div className="response">{answer ? <Reply answer={answer} home={home} onNavigate={close} onPlan={(plan) => setTurns((all) => all.map((t, k) => (k === i && t.answer ? { ...t, answer: { ...t.answer, plan } } : t)))} /> : <Thinking />}</div>
              </section>
            ))}
          </div>
          <div className="ask-wide">
          {(note ?? rec.problem) && <p className="ask-note" role="alert">{note ?? rec.problem}</p>}
          <form onSubmit={(e) => { e.preventDefault(); if (listening) rec.stop(); else if (!pending) send(draft); }}>
            {listening ? <>
              <button type="button" className="ask-mic" aria-label="Discard the recording" onClick={() => { rec.stop(false); requestAnimationFrame(() => input.current?.focus()); }}><X size={20} aria-hidden /></button>
              <span className="ask-voice" role="status" aria-label="Listening">{rec.state === "asking" ? "Allow the microphone" : <Voice level={rec.level} seconds={rec.seconds} mark={15} />}</span>
            </> : <>
            <input ref={input} disabled={voice} aria-label="Ask or say what should happen" placeholder={voice ? "Turning your words into text…" : "Ask, or say what to do"} autoComplete="off" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1200} />
            {mic && <button type="button" className="ask-mic" aria-label="Speak instead" title="Speak instead" disabled={pending || voice} onClick={() => void rec.start()}><Mic size={20} strokeWidth={1.6} aria-hidden /></button>}</>}
            <button type="submit" aria-label={listening ? "Stop and send" : "Send question"} disabled={listening ? rec.state !== "recording" : pending || voice || !draft.trim()}><ArrowUp size={23} strokeWidth={1.35} aria-hidden /></button>
          </form></div>
          <footer>Nothing changes until you press Execute.{base && <> <Link href={`${base}/help`} onClick={close}>Help &amp; Support</Link></>}</footer>
        </div>
      </dialog>
    </OpenChat.Provider>
  );
}
