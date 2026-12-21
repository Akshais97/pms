"use client";
// Adapted from Marketerp/files/app/assistant/assistant.tsx and reply.tsx (AI assistant opening and conversation
// animations). Same dialog, launcher, Ctrl/⌘+K shortcut, "thinking" phases and ink-in reply. The demo answer
// table is replaced by the portal's read-only assistant API, which answers from tested services only.
// Styles: components/kit/assistant.css, copied by scripts/sync-kit.mjs.
import Link from "next/link";
import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUp } from "lucide-react";
import { api, errMsg } from "@/lib/client/api";
import { parseAnswer, plainAnswer, type Part } from "@/lib/shared/answer-format";
import "@fontsource-variable/montserrat";
import "./assistant.css";

export type Answer = { ok: boolean; text: string; links: { label: string; href: string }[]; fallback?: { actions: { title: string; link: string }[] } };
type Turn = { question: string; answer?: Answer };

const noop = () => () => {};
const OpenChat = createContext<(question?: string) => void>(() => {});
export const useAskAssistant = () => useContext(OpenChat);

const phases = ["Reading your workspace", "Checking approvals and dates", "Checking the details", "Writing it up"];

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

function Reply({ answer, base, onNavigate }: { answer: Answer; base: string; onNavigate: () => void }) {
  const [copy, setCopy] = useState("Copy");
  const reset = useRef<number>(undefined);
  useEffect(() => () => clearTimeout(reset.current), []);
  const safe = (href: string) => (href.startsWith(base + "/") ? href : base + "/overview");
  // Lists, **bold** and [title](link) in the reply become elements; a link outside this workspace stays plain text.
  const blocks = parseAnswer(answer.text, (href) => href.startsWith(base + "/"));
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
  let word = 0;
  const next = (count = 1) => {
    const style = { animationDelay: Math.min(word, 260) * 23 + "ms" };
    word += count;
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
      <button className="copy ink" style={{ animationDelay: (Math.min(word, 260) + 2) * 23 + "ms" }} onClick={copyText} aria-live="polite">{copy}</button>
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

export function AssistantProvider({ accountId, accountName, children, onOpenChange }: { accountId: string; accountName: string; children: React.ReactNode; onOpenChange?: (open: boolean) => void }) {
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
  const base = `/w/${accountId}`;
  const briefing = useQuery({ queryKey: ["briefing", accountId], queryFn: () => api<{ lines: string[]; top: { title: string; link: string }[] }>(`/api/portal/clients/${accountId}/briefing`), enabled: isOpen });

  function reset() {
    setTurns(() => []);
    setDraft("");
    input.current?.focus({ preventScroll: true });
  }

  const send = useCallback(async (text: string, fresh = false) => {
    const question = text.trim();
    if (!question) return;
    setTurns((previous) => [...(fresh ? [] : previous), { question }]);
    setDraft("");
    input.current?.focus({ preventScroll: true });
    let answer: Answer;
    try {
      answer = await api<Answer>(`/api/portal/clients/${accountId}/assistant`, { method: "POST", json: { question } });
    } catch (err) {
      setDraft(question); // keep the question so it can be retried
      answer = { ok: false, text: `${errMsg(err)} You can still open Pending Actions or Approvals directly.`, links: [{ label: "Open Pending Actions", href: `${base}/inbox?tab=actions` }, { label: "Open Approvals", href: `${base}/approvals` }] };
    }
    setTurns((previous) => previous.map((t, i) => (i === previous.length - 1 && t.question === question && !t.answer ? { question, answer } : t)));
  }, [accountId, base, setTurns]);

  const open = useCallback((question?: string) => {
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

  useEffect(() => {
    const stream = log.current!;
    const latest = stream.lastElementChild as HTMLElement | null;
    if (!turns.length || !latest) return;
    stream.scrollTop = Math.min(latest.offsetTop, stream.scrollHeight - stream.clientHeight);
  }, [turns]);


  const prompts = ["What needs my attention right now?", "Which creatives are waiting for approval?", "What deadlines are coming up this week?", "Is anything blocked?"];

  return (
    <OpenChat.Provider value={open}>
      {children}
      <button className="ask-launch no-print" aria-label="Ask AI" aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" onClick={() => open()}>
        <span className="ask-star" aria-hidden />Ask AI <kbd>{mac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      <dialog
        className="ask-dialog" aria-labelledby="ask-heading" ref={dialog}
        onClose={() => { setIsOpen(false); onOpenChange?.(false); requestAnimationFrame(() => opener.current?.focus?.()); }}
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
                {prompts.map((prompt) => <button key={prompt} onClick={() => send(prompt)}>{prompt}</button>)}
              </section>
            )}
            {turns.map(({ question, answer }, i) => (
              <section className="turn" key={i}>
                <p className="question">{question}</p>
                <div className="response">{answer ? <Reply answer={answer} base={base} onNavigate={close} /> : <Thinking />}</div>
              </section>
            ))}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); if (!pending) send(draft); }}>
            <input ref={input} aria-label="Ask about your workspace" placeholder="Ask anything about your workspace" autoComplete="off" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1200} />
            <button type="submit" aria-label="Send question" disabled={pending || !draft.trim()}><ArrowUp size={23} strokeWidth={1.35} aria-hidden /></button>
          </form>
          <footer>Read-only. Answers come from your portal records and never change anything. <Link href={`${base}/help`} onClick={close}>Help &amp; Support</Link></footer>
        </div>
      </dialog>
    </OpenChat.Provider>
  );
}
