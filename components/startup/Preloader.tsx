"use client";
// Adapted from Client_Portal_Agent_Kit/workshop/components/startup/Preloader.tsx.
// Startup screen. Reference: the preloader clip in Features.md. A small cat on a dark field looks right, then left,
// and a word rises where it looks. The words close up into the product name, the dark floods with pink, and a ragged
// tear opens from the centre line onto the page.
// It covers real startup only (TECH_STACK, section 4): the tear waits for `ready`, a click or key skips ahead, and a
// slow start says so and offers a reload. With reduced motion the still mark simply goes away when the app is ready.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Cat } from "@/components/mascot/Cat";
import { motionOk } from "@/lib/motion";
import { tear } from "./tear";
import "./preloader.css";

type Stage = "watch" | "join" | "tear" | "gone";
type Props = {
  /** The two halves of the product name, and of the small tag above it. */
  words?: [string, string];
  tag?: [string, string];
  /** False while the app is still starting. */
  ready?: boolean;
  onDone?: () => void;
};

export function Preloader({ words = ["Client", "Portal"], tag = ["", ""], ready = true, onDone }: Props) {
  const [stage, setStage] = useState<Stage>("watch");
  /** 0 nothing yet · 1 right word · 2 both words · 3 the introduction is over */
  const [beat, setBeat] = useState(0);
  const [slow, setSlow] = useState(false);
  const cat = useRef<SVGSVGElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });

  const finish = useCallback(() => { setStage("gone"); done.current?.(); }, []);

  // The introduction, then an idle look-around for as long as startup really takes.
  useEffect(() => {
    if (!motionOk()) { const t = setTimeout(() => setBeat(3), 0); return () => clearTimeout(t); }
    const timers: number[] = [];
    const at = (ms: number, run: () => void) => timers.push(window.setTimeout(run, ms));
    const look = (x: number, y = 0) => { cat.current?.style.setProperty("--lx", `${x}`); cat.current?.style.setProperty("--ly", `${y}`); };
    const blink = (ms: number) => { at(ms, () => cat.current?.setAttribute("data-blink", "")); at(ms + 110, () => cat.current?.removeAttribute("data-blink")); };
    blink(260);
    at(380, () => look(1, 0.2)); at(470, () => setBeat(1));
    blink(780);
    at(860, () => look(-1, 0.2)); at(950, () => setBeat(2));
    blink(1260);
    at(1330, () => look(0)); at(1620, () => setBeat(3));
    let side = 1;
    const idle = window.setInterval(() => { look(side * 0.8, -0.2); side = -side; }, 1100);
    return () => { timers.forEach(clearTimeout); clearInterval(idle); };
  }, []);

  useEffect(() => {
    if (ready || stage !== "watch") return;
    const t = window.setTimeout(() => setSlow(true), 7000);
    return () => clearTimeout(t);
  }, [ready, stage]);

  useEffect(() => {
    if (stage !== "watch" || beat < 3 || !ready) return;
    const t = setTimeout(() => (motionOk() ? setStage("join") : finish()), 0);
    return () => clearTimeout(t);
  }, [stage, beat, ready, finish]);

  useEffect(() => {
    if (stage !== "join") return;
    const t = setTimeout(() => setStage("tear"), 560);
    return () => clearTimeout(t);
  }, [stage]);

  useLayoutEffect(() => {
    if (stage !== "tear") return;
    document.documentElement.dataset.revealing = "";
    const stop = tear(canvas.current!, finish);
    return () => { stop(); delete document.documentElement.dataset.revealing; };
  }, [stage, finish]);

  // Nobody should have to sit through it.
  useEffect(() => {
    if (!ready || stage === "tear" || stage === "gone") return;
    const skip = () => (motionOk() ? setStage("tear") : finish());
    window.addEventListener("pointerdown", skip);
    window.addEventListener("keydown", skip);
    return () => { window.removeEventListener("pointerdown", skip); window.removeEventListener("keydown", skip); };
  }, [ready, stage, finish]);

  if (stage === "gone") return null;
  return (
    <div className="pre" data-stage={stage} data-beat={beat} role="status">
      <span className="sr-only">Loading {words.join(" ")}</span>
      <canvas ref={canvas} aria-hidden />
      <div className="pre-mark" aria-hidden>
        <span className="pre-word left"><small><span>{tag[0]}</span></small><b><span>{words[0]}</span></b></span>
        <Cat ref={cat} mood={stage === "join" ? "wide" : "awake"} />
        <span className="pre-word right"><small><span>{tag[1]}</span></small><b><span>{words[1]}</span></b></span>
      </div>
      {slow && !ready && (
        <p className="pre-slow">This is taking longer than usual. <button type="button" onClick={() => location.reload()}>Reload the page</button></p>
      )}
    </div>
  );
}
