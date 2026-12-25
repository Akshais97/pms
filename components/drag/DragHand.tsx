"use client";
// Adapted from Client_Portal_Agent_Kit/workshop/components/drag/DragHand.tsx.
// The big glove cursor for drag and drop (Features.md: "like kaneo.app"). Behaviour follows their demo hand: about
// 64px across, open over something you can grab, closed while you hold it, a soft shadow and a 160ms ease-out. The drawing
// is our own. Drag handles use the open hand and Overview links use the pointing hand. Touch, keyboard and
// reduced motion keep the native behaviour (TECH_STACK, section 4).
import { useEffect, useRef, useState } from "react";
import "./hand.css";

type Pose = "open" | "closed" | "point";
// Each digit is one stroke from knuckle to tip, so the same stroke can curl when the hand closes.
const DIGITS: Record<Pose, string[]> = {
  //       thumb            little           ring             middle           index
  open: ["M25 51 L11 41", "M49 45 L59 28", "M43 40 L47 16", "M35 39 L34 11", "M28 41 L21 17"],
  closed: ["M25 51 L19 45", "M50 44 L51 37", "M43 41 L43 33", "M35 40 L35 32", "M27 42 L27 35"],
  point: ["M25 51 L17 44", "M50 44 L51 37", "M43 41 L43 33", "M35 40 L35 31", "M27 42 L27 12"],
};
const PALM = "M22 44 C22 35 54 35 54 46 L51 59 C50 65 26 65 25 59 Z";
const LINES: Record<Pose, string[]> = {
  open: ["M31 46 L31 55", "M38 45 L38 55", "M45 46 L45 55"],
  closed: ["M31 49 L31 56", "M38 48 L38 56", "M45 49 L45 56"],
  point: ["M31 49 L31 56", "M38 48 L38 56", "M45 49 L45 56"],
};

export function DragHand() {
  const el = useRef<HTMLDivElement>(null);
  const [pose, setPose] = useState<Pose | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let held = false, over: "open" | "point" | null = null, lastX = 0, tilt = 0, frame = 0;

    const show = () => {
      const next: Pose | null = held ? "closed" : over;
      if (next) root.dataset.hand = next;
      else delete root.dataset.hand;
      setPose(next);
    };
    // Leans into the direction of travel, then settles.
    const settle = () => {
      tilt *= 0.86;
      el.current?.style.setProperty("--tilt", `${tilt.toFixed(2)}deg`);
      frame = Math.abs(tilt) > 0.1 ? requestAnimationFrame(settle) : 0;
    };
    const follow = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || (!over && !held)) { lastX = e.clientX; return; }
      el.current?.style.setProperty("transform", `translate3d(${e.clientX}px, ${e.clientY}px, 0)`);
      tilt = Math.max(-16, Math.min(16, tilt + (e.clientX - lastX) * 0.5));
      lastX = e.clientX;
      if (!frame) frame = requestAnimationFrame(settle);
    };
    const targetPose = (target: EventTarget | null, pointerType: string) => {
      if (pointerType !== "mouse" || reducedMotion.matches || !(target instanceof Element)) return null;
      if (target.closest("[data-hand-link]")) return "point";
      return target.closest("[data-grab]") && !target.closest("[data-no-grab]") ? "open" : null;
    };
    const enter = (e: PointerEvent) => {
      const next = targetPose(e.target, e.pointerType);
      if (next === over) return;
      over = next;
      follow(e);
      show();
    };
    const press = (e: PointerEvent) => {
      if (over !== "open" || e.button !== 0 || e.pointerType !== "mouse") return;
      held = true;
      show();
    };
    const release = (e: PointerEvent) => {
      if (!held) return;
      held = false;
      over = targetPose(document.elementFromPoint(e.clientX, e.clientY), e.pointerType);
      show();
    };
    const leave = () => { if (!held) { over = null; show(); } };
    const move = (e: PointerEvent) => { enter(e); follow(e); };

    document.addEventListener("pointerover", enter);
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    root.addEventListener("pointerleave", leave);
    document.addEventListener("keydown", leave);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerover", enter);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      root.removeEventListener("pointerleave", leave);
      document.removeEventListener("keydown", leave);
      delete root.dataset.hand;
    };
  }, []);

  return <div ref={el} className="hand" data-pose={pose ?? "none"} aria-hidden><Glove pose={pose ?? "open"} /></div>;
}

export function Glove({ pose }: { pose: Pose }) {
  return (
    <svg viewBox="0 0 72 78" width="78" height="84" aria-hidden>
      <path className="hand-edge" d={PALM} strokeWidth={5.4} />
      {DIGITS[pose].map((d, i) => (
        <g key={i}>
          <path className="hand-edge" d={d} strokeWidth={15.6} />
          <path className="hand-fill" d={d} strokeWidth={10.4} />
        </g>
      ))}
      <path className="hand-palm" d={PALM} />
      {LINES[pose].map((d, i) => <path key={i} className="hand-edge" d={d} strokeWidth={2.4} />)}
      <rect className="hand-cuff" x="23" y="62" width="30" height="10" rx="5" />
    </svg>
  );
}
