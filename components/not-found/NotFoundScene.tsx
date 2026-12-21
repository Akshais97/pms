"use client";
// Adapted from Client_Portal_Agent_Kit/workshop/components/not-found/NotFoundScene.tsx.
// Missing page. Reference: the 404 clip in Features.md. The digits rise (4, 4, then 0), the cat drops onto the 0 and
// falls asleep and dreams. It peeks when the way home is hovered or focused. Come near the digits and the dream pops,
// it wakes, follows the pointer, and the digits lean away. Left alone it goes back to sleep.
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowRight, BadgeCheck, CalendarCheck2, Fish } from "lucide-react";
import RollLabel from "@/components/kit/roll-label";
import { Cat, type Mood } from "@/components/mascot/Cat";
import { motionOk } from "@/lib/motion";
import "./not-found.css";

const DREAMS = [Fish, BadgeCheck, CalendarCheck2];
const TITLE = "Page not found";
// The portal's wording: it never hints whether a page exists (TRD section 8).
const TEXT = "This page doesn't exist, or you don't have access to it.";
const clamp = (n: number) => Math.max(-1, Math.min(1, n));

export function NotFoundScene({ home }: { home: { href: string; label: string } }) {
  const [awake, setAwake] = useState<"no" | "startled" | "yes">("no");
  const [peek, setPeek] = useState(false);
  const [dream, setDream] = useState<number | null>(null);
  const [burst, setBurst] = useState(0);
  const digits = useRef<HTMLDivElement>(null), cat = useRef<SVGSVGElement>(null), dot = useRef<HTMLElement>(null);
  const state = useRef({ awake: false, dreaming: false });
  useEffect(() => { state.current = { awake: awake !== "no", dreaming: dream !== null }; });

  useEffect(() => {
    if (!motionOk()) return;
    const numbers = [...digits.current!.querySelectorAll<HTMLElement>(".nf-lean")];
    let calm = 0, doze = 0, frame = 0;
    const dotAt = { x: 0, y: 0, tx: 0, ty: 0, shown: false };

    const trail = () => {
      dotAt.x += (dotAt.tx - dotAt.x) * 0.16; dotAt.y += (dotAt.ty - dotAt.y) * 0.16;
      dot.current?.style.setProperty("transform", `translate3d(${dotAt.x}px, ${dotAt.y}px, 0)`);
      frame = Math.hypot(dotAt.tx - dotAt.x, dotAt.ty - dotAt.y) > 0.3 ? requestAnimationFrame(trail) : 0;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === "mouse") {
        if (!dotAt.shown) { dotAt.x = e.clientX; dotAt.y = e.clientY; dotAt.shown = true; dot.current?.setAttribute("data-on", ""); }
        dotAt.tx = e.clientX; dotAt.ty = e.clientY;
        if (!frame) frame = requestAnimationFrame(trail);
      }
      const box = digits.current!.getBoundingClientRect();
      const near = Math.hypot(Math.max(box.left - e.clientX, 0, e.clientX - box.right), Math.max(box.top - e.clientY, 0, e.clientY - box.bottom)) < 70;
      if (near && !state.current.awake) {
        if (state.current.dreaming) setBurst((n) => n + 1);
        setDream(null);
        setAwake("startled");
        calm = window.setTimeout(() => setAwake("yes"), 620);
      }
      if (near || state.current.awake) {
        clearTimeout(doze);
        doze = window.setTimeout(() => { setAwake("no"); numbers.forEach((n) => n.removeAttribute("style")); }, 4200);
        const eyes = cat.current!.getBoundingClientRect();
        cat.current!.style.setProperty("--lx", clamp((e.clientX - eyes.left - eyes.width / 2) / 240).toFixed(3));
        cat.current!.style.setProperty("--ly", clamp((e.clientY - eyes.top - eyes.height * 0.33) / 200).toFixed(3));
      }
      for (const n of numbers) {
        const r = n.parentElement!.getBoundingClientRect();
        const dx = r.left + r.width / 2 - e.clientX, dy = r.top + r.height / 2 - e.clientY;
        const d = Math.hypot(dx, dy) || 1, push = Math.max(0, 1 - d / (r.height * 1.15));
        n.style.translate = `${((dx / d) * push * 15).toFixed(1)}px ${((dy / d) * push * 11).toFixed(1)}px`;
        n.style.rotate = `${((dx / d) * push * -7).toFixed(2)}deg`;
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerdown", move);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerdown", move); clearTimeout(calm); clearTimeout(doze); cancelAnimationFrame(frame); };
  }, []);

  // One dream after another, for as long as it sleeps.
  const asleep = awake === "no";
  useEffect(() => {
    if (!asleep || !motionOk()) return;
    let i = 0;
    const next = () => { setDream(i++ % DREAMS.length); timer = window.setTimeout(() => { setDream(null); timer = window.setTimeout(next, 1500); }, 3400); };
    let timer = window.setTimeout(next, 2600);
    return () => clearTimeout(timer);
  }, [asleep]);

  const mood: Mood = awake === "startled" ? "wide" : awake === "yes" ? "awake" : peek ? "peek" : "asleep";
  const Dream = dream === null ? null : DREAMS[dream];
  return (
    <section className="nf">
      <div className="nf-digits" ref={digits} aria-hidden>
        {["4", "0", "4"].map((n, i) => (
          <span key={i} className="nf-digit" data-n={n}>
            <span className="nf-lean"><span className="nf-mask"><span>{n}</span></span></span>
            {n === "0" && (
              <span className="nf-perch">
                <Cat ref={cat} mood={mood} tail="none" />
                <svg className="nf-tail" viewBox="0 0 60 120" aria-hidden><path className="edge" d="M14 8 C34 10 34 40 30 62 C27 82 30 96 40 106" /><path d="M14 8 C34 10 34 40 30 62 C27 82 30 96 40 106" /></svg>
                {asleep && <span className="nf-zzz"><i>z</i><i>z</i></span>}
                {Dream && <span className="nf-dream" key={dream}><i /><i /><b><Dream size={22} strokeWidth={1.6} /></b></span>}
                {burst > 0 && <span className="nf-burst" key={`b${burst}`}>{Array.from({ length: 10 }, (_, k) => <i key={k} style={{ "--a": `${k * 36}deg` } as CSSProperties} />)}</span>}
              </span>
            )}
          </span>
        ))}
      </div>
      <h1><span className="sr-only">{TITLE}</span><span aria-hidden>{TITLE.split(" ").map((word, i) => <span key={i} className="nf-word" style={{ "--i": i } as CSSProperties}><span>{word}</span></span>)}</span></h1>
      <p><span className="sr-only">{TEXT}</span><span aria-hidden>{[...TEXT].map((c, i) => <span key={i} className="nf-char" style={{ "--d": `${(i * 37) % 29}` } as CSSProperties}>{c}</span>)}</span></p>
      <Link href={home.href} className="nf-home" aria-label={home.label} onPointerEnter={() => setPeek(true)} onPointerLeave={() => setPeek(false)} onFocus={() => setPeek(true)} onBlur={() => setPeek(false)}>
        <RollLabel label={home.label} /><ArrowRight size={17} aria-hidden />
      </Link>
      <i className="nf-dot" ref={dot} aria-hidden />
    </section>
  );
}
