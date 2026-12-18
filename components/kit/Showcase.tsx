"use client";
// Adapted from Marketerp/files/app/landing/showcase.tsx (landing page cards and scroll animations).
// Headline and Features are unchanged. Library's cards open the real workspace page (through /go/<page>,
// which asks visitors to sign in first) instead of the demo routes.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CalendarCheck, CalendarDays, ChartNoAxesCombined, ClipboardList, FileCheck2, FolderOpen, ListChecks, MessagesSquare, PanelsTopLeft, Route, SquareCheck, Users } from "lucide-react";
import { Chart } from "./charts";

const words = ["Deliverables", "Approvals", "Campaigns", "Briefs"];
export function Headline() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches) setIndex((i) => (i + 1) % words.length);
    }, 3000);
    return () => clearInterval(timer);
  }, []);
  return (
    <h1 aria-label="One workspace for all your deliverables, approvals, campaigns and briefs">
      One workspace<br />for all your<br />
      <span className="switch" aria-hidden>
        {words.map((word, i) => <em key={word} className={index === i ? "present" : (i + 1) % words.length === index ? "past" : ""}>{word}</em>)}
      </span>
    </h1>
  );
}

const stories = [
  ["Scope of work", "See what’s left to deliver.", "Compare agreed quantities with delivered work. Separate additional requests from the original scope."],
  ["Campaign calendar", "Plan around the dates that matter.", "Follow the January campaign from the first brief to approval, publishing and the monthly report."],
  ["Creative briefs", "Give the team a clear starting point.", "Keep the offer, budget, collection details and reference material together. See which inputs are missing."],
  ["Reporting", "Follow progress as work comes in.", "Compare the daily delivery and review counts for the campaign. Switch metrics to see how revisions affect the schedule."],
] as const;

export function Features() {
  const list = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  useEffect(() => {
    const blocks = Array.from(list.current!.children);
    function sync() {
      const line = innerHeight * 0.46;
      setActive(Math.max(0, blocks.filter((el) => el.getBoundingClientRect().top <= line).length - 1));
    }
    sync();
    window.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    return () => {
      window.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
    };
  }, []);
  return (
    <section className="features" id="features">
      <div className="frame">
        <div className="intro split">
          <p>Campaign planning and production in one place</p>
          <h2>Built for teams,<br /><em>working together</em></h2>
        </div>
        <div className="feature-layout split">
          <div className="feature-index">
            <span className="kicker">Inside the workspace</span>
            {stories.map(([label], i) => <a key={label} aria-current={active === i ? "location" : undefined} href={"#story-" + i}>{label}</a>)}
          </div>
          <div ref={list}>
            {stories.map(([label, title, body], i) => (
              <article className="story" key={label} id={"story-" + i} data-visible={active === i}>
                <Chart index={i} />
                <h3>{title}</h3><p>{body}</p>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

type Card = { key: string; title: string; copy: string; icon: typeof SquareCheck };
const collections: Record<"Plan" | "Review" | "Track", Card[]> = {
  Plan: [
    { key: "briefs", title: "Briefs & Requests", copy: "Share the month’s inputs and see what’s missing.", icon: ClipboardList },
    { key: "calendar", title: "Overall Calendar", copy: "See shared dates and milestones.", icon: CalendarDays },
    { key: "campaigns", title: "Campaign Calendar", copy: "See when each creative goes live.", icon: CalendarCheck },
    { key: "scope", title: "Scope of Work", copy: "Compare agreed and delivered work.", icon: FileCheck2 },
  ],
  Review: [
    { key: "approvals", title: "Approval Studio", copy: "Review the latest creative versions.", icon: SquareCheck },
    { key: "pending-actions", title: "Pending Actions", copy: "Find decisions that need your input.", icon: ListChecks },
    { key: "files", title: "Files & Brand Hub", copy: "Check approved assets and references.", icon: FolderOpen },
    { key: "meetings", title: "Meetings & Decisions", copy: "Review commitments and follow-ups.", icon: Users },
  ],
  Track: [
    { key: "projects", title: "My Projects & Tasks", copy: "Track tasks and owners.", icon: PanelsTopLeft },
    { key: "timeline", title: "Timeline & Blockers", copy: "See what’s blocking delivery.", icon: Route },
    { key: "reports", title: "Reporting & Analytics", copy: "Read the monthly report and live delivery figures.", icon: ChartNoAxesCombined },
    { key: "inbox", title: "All chats", copy: "Catch up on project conversations.", icon: MessagesSquare },
  ],
};
type Mode = keyof typeof collections;

export function Library() {
  const [mode, setMode] = useState<Mode>("Plan");
  return (
    <section className="shortcuts frame" id="explore">
      <h2>Explore the workspace</h2>
      <div className="segments" role="group" aria-label="Workspace tools">
        {(Object.keys(collections) as Mode[]).map((name) => <button key={name} aria-pressed={mode === name} onClick={() => setMode(name)}>{name}</button>)}
      </div>
      <div className="cards" key={mode}>
        {collections[mode].map(({ key, title, copy, icon: Icon }) => (
          <Link href={`/go/${key}`} key={key}>
            <div><Icon size={40} strokeWidth={1.5} /></div>
            <section><h3>{title}</h3><p>{copy}</p><span>Open</span></section>
          </Link>
        ))}
      </div>
    </section>
  );
}
