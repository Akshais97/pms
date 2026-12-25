"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { VOICE_MAX_SECONDS } from "@/lib/shared/attachments";

type State = "idle" | "asking" | "recording";
const FORMATS = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
export const canRecord = () => typeof window !== "undefined" && typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

/** Records from the microphone until stopped or one minute is up. The microphone is released as soon as it ends. */
export function useRecorder(done: (file: File, seconds: number) => void) {
  const [state, setState] = useState<State>("idle"), [seconds, setSeconds] = useState(0), [problem, setProblem] = useState<string | null>(null);
  const rec = useRef<{ media: MediaRecorder; stream: MediaStream; audio: AudioContext | null; timer: number; keep: boolean; from: number } | null>(null);
  /** Loudness now, 0 to 1. Read by the drawing loop, so speaking doesn't re-render the page. */
  const level = useRef<() => number>(() => 0);
  const finish = useRef(done);
  useEffect(() => { finish.current = done; });

  const release = () => {
    const r = rec.current;
    if (!r) return;
    window.clearInterval(r.timer);
    r.stream.getTracks().forEach((t) => t.stop());
    void r.audio?.close().catch(() => {});
    level.current = () => 0;
    rec.current = null;
  };
  const stop = useCallback((keep = true) => {
    const r = rec.current;
    if (!r || r.media.state === "inactive") return;
    r.keep = keep;
    r.media.stop();
  }, []);
  useEffect(() => () => { if (rec.current) { rec.current.keep = false; if (rec.current.media.state !== "inactive") rec.current.media.stop(); release(); } }, []);

  const start = useCallback(async () => {
    if (rec.current) return;
    setProblem(null); setSeconds(0);
    if (!canRecord()) { setProblem("This browser can't record. You can type instead."); return; }
    setState("asking");
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (e) {
      setState("idle");
      setProblem((e as DOMException).name === "NotFoundError" ? "No microphone was found. Connect one, or type instead." : "The microphone is blocked. Allow it in your browser's site settings, or type instead.");
      return;
    }
    const type = FORMATS.find((f) => MediaRecorder.isTypeSupported(f)), media = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 48_000 } : undefined), parts: Blob[] = [];
    let audio: AudioContext | null = null;
    try {
      audio = new AudioContext();
      const meter = audio.createAnalyser(), data = new Uint8Array(256);
      meter.fftSize = 256;
      audio.createMediaStreamSource(stream).connect(meter);
      level.current = () => { meter.getByteTimeDomainData(data); let sum = 0; for (const v of data) sum += ((v - 128) / 128) ** 2; return Math.min(1, Math.sqrt(sum / data.length) * 4); };
    } catch { /* the meter is only a picture */ }
    const from = performance.now();
    const r = { media, stream, audio, keep: true, from, timer: window.setInterval(() => {
      const s = (performance.now() - from) / 1000;
      setSeconds(s);
      if (s >= VOICE_MAX_SECONDS) stop();
    }, 200) };
    rec.current = r;
    media.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    media.onstop = () => {
      const length = (performance.now() - from) / 1000, mime = (media.mimeType || "audio/webm").split(";")[0];
      release();
      setState("idle");
      if (!r.keep) return;
      if (length < 0.7 || !parts.length) { setProblem("That was too short to hear. Hold on a moment longer."); return; }
      finish.current(new File(parts, `Voice note.${mime === "audio/mp4" ? "m4a" : mime === "audio/ogg" ? "ogg" : "webm"}`, { type: mime }), length);
    };
    media.start(250);
    setState("recording");
  }, [stop]);
  return { state, seconds, problem, level, start, stop, clear: () => setProblem(null) };
}

/** The voice as moving bars. With reduced motion it is one steady line and the time still counts. */
export function Voice({ level, seconds, mark }: { level: React.RefObject<() => number>; seconds: number; mark?: number }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const bars = [...(box.current?.children ?? [])] as HTMLElement[], past = bars.map(() => 0.06);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0, last = 0;
    const draw = (t: number) => {
      if (t - last > 55) { last = t; past.push(Math.max(0.06, level.current())); past.shift(); bars.forEach((b, i) => { b.style.transform = `scaleY(${past[i]})`; }); }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [level]);
  const s = Math.floor(seconds);
  return (
    <span className="cm-voice" data-long={mark && seconds > mark ? "" : undefined}>
      <span ref={box} aria-hidden>{Array.from({ length: 28 }, (_, i) => <i key={i} />)}</span>
      <time aria-live="off">{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</time>
    </span>
  );
}
