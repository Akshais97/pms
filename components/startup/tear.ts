// Adapted from Client_Portal_Agent_Kit/workshop/components/startup/tear.ts.
// The ragged tear from the preloader clip, on a canvas: two coloured halves part from the centre line with a shaggy,
// restless edge and a few loose flecks, over a page that is already there.
const DURATION = 1150;
const STEP = 6; // pixels between teeth
const NIGHT = [16, 16, 16], FLOOD = [255, 95, 159];

const inOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** Runs once and calls `done`. Returns a function that stops it early. */
export function tear(canvas: HTMLCanvasElement, done: () => void): () => void {
  const g = canvas.getContext("2d");
  if (!g) { done(); return () => {}; }
  let w = 0, h = 0;
  const fit = () => {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    w = window.innerWidth; h = window.innerHeight;
    canvas.width = w * ratio; canvas.height = h * ratio;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
  };
  fit();
  window.addEventListener("resize", fit);

  const noise = Float32Array.from({ length: 1024 }, Math.random);
  const flecks = Array.from({ length: 70 }, (_, i) => ({ x: Math.random(), lag: 6 + Math.random() * 52, size: 1.4 + Math.random() * 4.6, side: i % 2 ? 1 : -1 }));
  const start = performance.now();
  let frame = 0;

  const draw = (now: number) => {
    const p = Math.min(1, Math.max(0, now - start) / DURATION);
    const colour = Math.min(1, p / 0.26);
    const open = inOut(Math.max(0, (p - 0.14) / 0.86));
    const gap = p < 0.05 ? 0 : 0.8 + open * (h / 2 + 64);
    const rough = open ? 3 + 34 * Math.sin(Math.PI * Math.min(1, open * 1.08)) : 0;
    const shake = Math.floor(now / 50) * 11; // the edge crawls instead of sliding
    const mid = h / 2;

    g.clearRect(0, 0, w, h);
    g.fillStyle = `rgb(${NIGHT.map((c, i) => Math.round(c + (FLOOD[i] - c) * colour)).join(" ")})`;
    for (const side of [-1, 1]) {
      const outer = side < 0 ? -2 : h + 2, seed = side < 0 ? 0 : 431;
      g.beginPath();
      g.moveTo(-STEP * 2, outer);
      for (let i = -2; i <= Math.ceil(w / STEP) + 2; i++) {
        const tooth = noise[(i * 7 + shake + seed + 2048) & 1023] ** 2.6;
        const wave = noise[((i >> 3) + (shake >> 3) + seed + 2048) & 1023] * 0.35;
        g.lineTo(i * STEP, mid + side * (gap - rough * (tooth + wave)));
      }
      g.lineTo(w + STEP * 2, outer);
      g.closePath();
      g.fill();
    }
    if (open > 0.02 && open < 0.97) {
      for (const f of flecks) {
        const away = gap - rough - f.lag * Math.sin(Math.PI * open);
        if (away < 4) continue;
        const s = f.size * (1 - open * 0.5);
        g.beginPath();
        g.ellipse(f.x * w, mid + f.side * away, s * 0.5, s, f.lag, 0, Math.PI * 2);
        g.fill();
      }
    }
    if (p < 1) frame = requestAnimationFrame(draw);
    else { stop(); done(); }
  };
  const stop = () => { cancelAnimationFrame(frame); window.removeEventListener("resize", fit); };
  draw(start);
  return stop;
}
