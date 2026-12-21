"use client";
// Adapted from Client_Portal_Agent_Kit/workshop/components/quality/QualityCheck.tsx.
/* eslint-disable @next/next/no-img-element -- the checks need the file itself, not an optimised copy */
// Quality control before a version goes to the client (Features.md: product distortion, spelling, scope, logo). What
// can be measured is measured on the real files; the rest is put side by side for a person. The logo can also be
// compared by a vision model (logo.ts). It only suggests, and without one the check says so. A person always signs,
// and a changed file cancels the signature. Agency only. Rules: components/quality/checks.ts.
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { BadgePercent, Check as Tick, CircleAlert, CircleDashed, ExternalLink, Palette, Ruler, Scaling, ScanSearch, SpellCheck, X, type LucideIcon } from "lucide-react";
import { startDrag } from "@/components/drag/startDrag";
import { errMsg } from "@/lib/client/api";
import { CHECK_LABEL, CHECKS, checkColours, checkOffer, checkScope, checkShape, checkWords, SHARE, stretch, type Brief, type Check, type Colours, type Finding, type Measured, type Result, type Slip } from "./checks";
import "./quality.css";

export type Creative = {
  id: string; title: string; seq: number;
  files: { id: string; name: string; type: string; url: string }[];
  caption: string;
  /** The words on the artwork, from the designer. Reading them off the image would need the vision model. */
  words: string;
  /** The server's hash of the files and words. It changes whenever any of them does. */
  manifest: string;
};
export type References = { logo: { name: string; url: string } | null; product: { name: string; url: string; width: number; height: number } | null };
export type SignOff = { by: string; at: string; manifest: string; exceptionReason: string | null; checks: Partial<Record<Check, Result>>; evidence?: Partial<Record<Check, string[]>> };
export type SignInput = { checks: Record<Check, Result>; exceptionReason?: string; evidence: Record<Check, string[]> };
type Props = {
  creative: Creative; brief: Brief; references: References; signed: SignOff | null;
  /** Project and brand managers sign. Everyone else on the agency side can still run the checks. */
  maySign: boolean;
  /** Asks the server to run logo.ts on this version's files. Leave it out while no vision model is connected. */
  inspectLogo?: (creative: Creative) => Promise<Finding>;
  onSignOff: (input: SignInput) => Promise<void>;
};
type Reading = { file: Measured | null; colours: (Colours & { width: number; height: number }) | null };
type Frame = { x: number; y: number; w: number; h: number };

const ICON: Record<Check, LucideIcon> = { dimensions: Ruler, spelling: SpellCheck, offer: BadgePercent, palette: Palette, logo: ScanSearch, product: Scaling };
const RESULT: Record<Result, { label: string; tone: string; icon: LucideIcon }> = { pass: { label: "Pass", tone: "green", icon: Tick }, needs_review: { label: "Needs review", tone: "warn", icon: CircleAlert }, fail: { label: "Fail", tone: "red", icon: X } };
const percent = (n: number) => `${Math.round(n * 100)}%`;
const STAMP = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** The file's real size, and how its pixels compare with the approved colours. Null where the file can't be read. */
async function read(file: Creative["files"][number], palette: Brief["palette"]): Promise<Reading> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = file.url;
  try { await img.decode(); } catch { return { file: null, colours: null }; }
  const size = { name: file.name, type: file.type, width: img.naturalWidth, height: img.naturalHeight };
  if (!palette.length) return { file: size, colours: null };
  try {
    const width = 108, height = Math.max(1, Math.round((width * size.height) / size.width));
    const ctx = Object.assign(document.createElement("canvas"), { width, height }).getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, width, height);
    return { file: size, colours: { ...checkColours(ctx.getImageData(0, 0, width, height).data, palette), width, height } };
  } catch { return { file: size, colours: null }; }
}

export function QualityCheck(props: Props) {
  // A changed file starts every check again, so nothing recorded about the old one can carry over.
  return <Checks key={props.creative.manifest} {...props} />;
}

function Checks({ creative, brief, references, signed, maySign, inspectLogo, onSignOff }: Props) {
  const [readings, setReadings] = useState<Reading[] | null>(null), [logo, setLogo] = useState<Finding | "failed" | null>(null), [checkingLogo, setCheckingLogo] = useState(false);
  /** Undefined: nobody has chosen yet, so the first check that needs attention opens by itself. */
  const [chosen, setOpen] = useState<Check | null>(), [picked, setPicked] = useState<number | null>(null);
  const [right, setRight] = useState<string[]>([]), [choice, setChoice] = useState<Partial<Record<Check, Result>>>({});
  const [frame, setFrame] = useState<Frame | null>(null), [shape, setShape] = useState<number | null>(null);
  const [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const uid = useId(), files = creative.files;

  useEffect(() => {
    let live = true;
    Promise.all(files.map((f) => read(f, brief.palette))).then((r) => { if (live) setReadings(r); });
    return () => { live = false; };
  }, [files, brief]);


  const texts = useMemo(() => [{ name: "Caption", text: creative.caption }, { name: "Words on the artwork", text: creative.words }], [creative]);
  const ok = (s: Slip) => right.includes(s.text.toLowerCase());
  const words = texts.map((t) => checkWords(t.text, brief.names).filter((s) => !ok(s)));
  const offers = texts.map((t) => brief.offer.length ? checkOffer(t.text, brief.offer) : { slips: [], found: [] }), offerSlips = offers.map((o) => o.slips.filter((s) => !ok(s)));
  const said = (slips: Slip[][]) => slips.flatMap((list, i) => list.map((s) => `${texts[i].name}: “${s.text}”. ${s.why}${s.fix ? `, should be “${s.fix}”` : ""}.`));
  const sizes = readings?.map((r) => r.file), unread = readings?.flatMap((r, i) => (r.file ? [] : [files[i].name])) ?? [];
  const low = readings?.flatMap((r, i) => (r.colours && r.colours.near < SHARE ? [{ i, near: r.colours.near }] : [])) ?? [];

  /** What the measurements say. Null: there is nothing to go on until a person looks. */
  const found: Record<Check, Finding | null> = {
    dimensions: !sizes ? null : unread.length ? { result: "needs_review", evidence: [`${unread.join(" and ")} couldn't be opened here. Check it by hand.`] } : !brief.scope.formats.length || !brief.scope.files ? null : checkScope(sizes as Measured[], brief),
    spelling: words.flat().length ? { result: "fail", evidence: said(words) } : null,
    offer: offerSlips.flat().length ? { result: "fail", evidence: said(offerSlips) }
      : offers.some((o) => o.found.length) ? { result: "pass", evidence: [`Every number is approved: ${[...new Set(offers.flatMap((o) => o.found))].join(", ")}.`] }
        : null,
    palette: !readings || !brief.palette.length ? null : readings.some((r) => !r.colours) ? { result: "needs_review", evidence: ["The pixels of at least one file couldn't be read here. Compare the colours by eye."] }
      : low.length ? { result: "needs_review", evidence: low.map((l) => `Slide ${l.i + 1}: ${percent(l.near)} of it is close to an approved colour. The minimum is ${percent(SHARE)}.`) }
        : { result: "pass", evidence: [`At least ${percent(Math.min(...readings.map((r) => r.colours!.near)))} of every slide is close to an approved colour.`] },
    logo: logo === "failed" ? null : logo,
    product: shape === null ? null : checkShape(shape),
  };
  const valid = signed?.manifest === creative.manifest;
  const result = (c: Check): Result | undefined => valid ? signed?.checks[c] : found[c]?.result === "fail" && c !== "logo" ? (choice[c] === "needs_review" ? "needs_review" : "fail") : choice[c] ?? found[c]?.result;
  const missing = CHECKS.filter((c) => !result(c)), short = CHECKS.filter((c) => result(c) && result(c) !== "pass");
  const open = chosen !== undefined ? chosen : !valid ? CHECKS.find((c) => result(c) !== "pass") ?? null : null;
  /** The slide that shows the problem, until someone picks another. */
  const bad = open === "palette" ? low[0]?.i : open === "logo" ? (found.logo?.slide ?? 1) - 1 : open === "dimensions" ? sizes?.findIndex((s) => s && !brief.scope.formats.some((f) => f.width === s.width && f.height === s.height)) : 0;
  const slide = picked ?? Math.max(0, bad ?? 0);
  const pick = (c: Check) => { setOpen(open === c ? null : c); setPicked(null); };

  async function runLogoCheck() {
    if (!inspectLogo || checkingLogo) return;
    setCheckingLogo(true);
    try { setLogo(await inspectLogo(creative)); }
    catch { setLogo("failed"); }
    finally { setCheckingLogo(false); }
  }

  function sign() {
    const measured = sizes?.flatMap((file, i) => file ? [`Slide ${i + 1}: ${file.width} × ${file.height} px.`] : []) ?? [];
    const supplemental = {
      dimensions: measured,
      spelling: brief.names.length ? [`Approved names: ${brief.names.join(", ")}.`] : [],
      offer: brief.offer.length ? [`Approved offer terms: ${brief.offer.join(", ")}.`] : [],
      palette: brief.palette.length ? [`Approved palette: ${brief.palette.map(item => item.hex).join(", ")}.`] : [],
      logo: references.logo ? [`Reference logo: ${references.logo.name}.`] : [],
      product: references.product ? [`Product reference: ${references.product.name}.`] : [],
    };
    setBusy(true); setError("");
    onSignOff({
      checks: Object.fromEntries(CHECKS.map((c) => [c, result(c)!])) as Record<Check, Result>, exceptionReason: short.length ? reason.trim() : undefined,
      evidence: Object.fromEntries(CHECKS.map((c) => [c, [...supplemental[c], ...(found[c]?.evidence ?? ["Checked manually."]), ...(found[c] && choice[c] && choice[c] !== found[c].result ? [`Set to ${RESULT[choice[c]].label} by hand.`] : [])]])) as Record<Check, string[]>,
    }).catch((e) => setError(errMsg(e))).finally(() => setBusy(false));
  }

  return (
    <div className="qc">
      <section className="card qc-left" aria-label="Artwork">
        <Stage key={slide} {...{ creative, brief, references, slide, view: open, frame }} reading={readings?.[slide]} onFrame={setFrame}>
          {valid && <div className="qc-stamp" aria-hidden><b>Checked</b><span>{signed!.by}</span><span>{STAMP.format(new Date(signed!.at))}</span></div>}
        </Stage>
        <div className="qc-strip" role="group" aria-label="Slides">
          {files.map((f, i) => <button key={f.id} type="button" aria-pressed={slide === i} aria-label={`Slide ${i + 1}`} onClick={() => setPicked(i)}>{f.type.startsWith("image/") ? <img src={f.url} alt="" /> : <span>PDF</span>}<span>{i + 1}</span></button>)}
          <a className="small" href={files[slide].url} target="_blank" rel="noreferrer">Open full size <ExternalLink size={13} aria-hidden /></a>
        </div>
      </section>

      <div className="qc-right">
        {signed && !valid && <p className="alert warn" role="status">The files changed after {signed.by} signed off on {STAMP.format(new Date(signed.at))}. That signature no longer counts. Check this version again.</p>}
        <p className="sr-only" role="status">{readings ? `Measured. ${CHECKS.filter((c) => result(c) === "pass").length} of ${CHECKS.length} checks pass.` : "Measuring the files."}</p>
        <section className="card qc-list" aria-label="Checks">
          {CHECKS.map((c, i) => {
            const r = result(c), auto = found[c], on = open === c, Icon = ICON[c], shown = r && RESULT[r];
            // A measurement can't be argued with. A model's opinion about the logo can.
            const firm = auto?.result === "fail" && c !== "logo";
            return (
              <div key={c} className="qc-check" data-on={on || undefined} data-result={r}>
                <button type="button" id={`${uid}-${c}`} aria-expanded={on} onClick={() => pick(c)}>
                  <Icon size={19} strokeWidth={1.7} aria-hidden />
                  <span>{CHECK_LABEL[c]}</span>
                  <em key={r ?? "none"} className={`badge ${shown?.tone ?? ""}`} style={{ "--i": i } as CSSProperties}>{shown ? <shown.icon size={12} aria-hidden /> : <CircleDashed size={12} aria-hidden />} {shown?.label ?? (readings || c === "logo" || c === "product" ? "To check" : "Measuring")}</em>
                </button>
                <div className="qc-more" inert={!on}><div>
                  {c === "spelling" || c === "offer" ? <Copy texts={texts} slips={c === "spelling" ? words : offerSlips} onRight={(s) => { setRight([...right, s.text.toLowerCase()]); setOpen(c); }} /> : null}
                  {(valid ? signed?.evidence?.[c] : auto?.evidence)?.length ? <ul className="qc-facts">{(valid ? signed?.evidence?.[c] : auto?.evidence)?.map((e, i) => <li key={i}>{e}</li>)}</ul> : null}
                  {c === "dimensions" && sizes?.[slide] && <p>Measured {sizes[slide]!.width} × {sizes[slide]!.height} px on slide {slide + 1}. {brief.scope.formats.length ? "" : "Enter the approved size and file count to compare."}</p>}
                  {c === "palette" && <Swatches approved={brief.palette} off={readings?.[slide]?.colours?.off ?? []} slide={slide + 1} />}
                  {c === "logo" && (
                    <>
                      <p>{logo === "failed" ? "The logo check didn't finish. Compare it yourself, or try again." : inspectLogo ? (logo ? "This is an AI's opinion, so look for yourself: move over the artwork to magnify it." : "Looking for the logo…") : "Move over the artwork to magnify the logo and compare it with the approved reference."}</p>
                      {inspectLogo && !valid && <button type="button" className="btn sm" disabled={checkingLogo} onClick={() => void runLogoCheck()}>{logo === "failed" ? "Try AI comparison again" : "Compare logo with AI"}</button>}
                      {references.logo ? <figure className="qc-ref"><img src={references.logo.url} alt="The approved logo" /><figcaption className="small muted">Approved: {references.logo.name}</figcaption></figure> : <p>There is no approved logo on file. Ask the client for it before you pass this check.</p>}
                    </>
                  )}
                  {c === "product" && (references.product ? (
                    <>
                      <p>Drag the corners until the see-through approved photo covers the product in the artwork. How far it has to stretch is how far the product is distorted.</p>
                      <div className="row"><button type="button" className="btn sm" disabled={!frame || !sizes?.[slide]} onClick={() => { setOpen(c); setShape(measureFrame(frame!, sizes![slide]!, references.product!)); }}>Use this measurement</button>{frame && sizes?.[slide] && <span className="small" aria-live="polite">{shapeText(measureFrame(frame, sizes[slide]!, references.product))}</span>}</div>
                    </>
                  ) : <p>There is no approved product photo to compare with. Ask the client for one, or check the proportions by eye.</p>)}
                  <fieldset className="qc-choose" disabled={!maySign || valid}>
                    <legend className="sr-only">Result for {CHECK_LABEL[c]}</legend>
                    {(["pass", "needs_review", "fail"] as const).map((v) => (
                      <label key={v} data-tone={RESULT[v].tone}><input type="radio" name={`${uid}-${c}-r`} checked={r === v} disabled={v === "pass" && firm} onChange={() => { setChoice({ ...choice, [c]: v }); setOpen(c); }} /><span>{RESULT[v].label}</span></label>
                    ))}
                  </fieldset>
                  {firm && <p className="small muted">{c === "spelling" || c === "offer" ? "Pass is available once every point above is fixed or marked as right." : "The measurement failed, so this can't be passed. Fix the file, or sign off with a reason."}</p>}
                </div></div>
              </div>
            );
          })}
        </section>

        <section className="card qc-sign" aria-label="Sign-off">
          {valid ? (
            <p><b>Signed off by {signed!.by}</b>, {STAMP.format(new Date(signed!.at))}.{signed!.exceptionReason && <> Exception: {signed!.exceptionReason}</>} Version {creative.seq} can go to the client.</p>
          ) : !maySign ? <p className="muted">A project manager signs this off. You can run every check before you hand it over.</p> : (
            <form onSubmit={(e) => { e.preventDefault(); sign(); }}>
              <p>{missing.length ? <>Still needs a person: <b>{missing.map((c) => CHECK_LABEL[c]).join(", ")}</b>.</> : short.length ? <>Not passed: <b>{short.map((c) => CHECK_LABEL[c]).join(", ")}</b>. Fix the files, or say why this can go out anyway.</> : "Every check passes."}</p>
              {!missing.length && short.length > 0 && <div className="field"><label htmlFor={`${uid}-why`}>Reason for the exception</label><textarea id={`${uid}-why`} className="input" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></div>}
              <button type="submit" className="btn primary" disabled={busy || !!missing.length || (!!short.length && !reason.trim())}>{busy ? "Signing…" : "Sign off QA"}</button>
              {error && <p className="err" role="alert">{error}</p>}
            </form>
          )}
        </section>
      </div>
    </div>
  );
}

const measureFrame = (f: Frame, file: { width: number; height: number }, product: { width: number; height: number }) => stretch({ width: f.w * file.width, height: f.h * file.height }, product);
const shapeText = (by: number) => (Math.abs(by) < 0.005 ? "Same proportions" : `${Math.abs(by * 100).toFixed(0)}% too ${by > 0 ? "wide" : "narrow"}`);

/** The text as written, with each slip marked where it is. */
function Copy({ texts, slips, onRight }: { texts: { name: string; text: string }[]; slips: Slip[][]; onRight: (s: Slip) => void }) {
  return <>{texts.map(({ name, text }, i) => {
    let at = 0;
    const parts = slips[i].map((s) => { const before = text.slice(at, s.at); at = Math.max(at, s.at + s.text.length); return <span key={s.at}>{before}<mark>{s.text}</mark></span>; });
    return (
      <div key={name} className="qc-copy">
        <p className="small muted">{name}</p>
        <blockquote>{parts}{text.slice(at)}</blockquote>
        {slips[i].length > 0 && <ul>{slips[i].map((s) => <li key={s.at}><span><b>{s.text}</b>{s.fix && <> → <b>{s.fix}</b></>} <small className="muted">{s.why}</small></span><button type="button" className="btn sm ghost" onClick={() => onRight(s)} aria-label={`“${s.text}” is right`}>It&apos;s right</button></li>)}</ul>}
      </div>
    );
  })}</>;
}

function Swatches({ approved, off, slide }: { approved: Brief["palette"]; off: Colours["off"]; slide: number }) {
  const row = (title: string, list: { hex: string; note: string }[]) => <div><p className="small muted">{title}</p><ul className="qc-swatches">{list.map((c) => <li key={c.hex + c.note}><i style={{ background: c.hex }} /><small>{c.note}</small></li>)}</ul></div>;
  return <>{row("Approved", approved.map((p) => ({ hex: p.hex, note: p.name })))}{off.length > 0 && row(`Not approved, on slide ${slide}`, off.map((o) => ({ hex: o.hex, note: `${o.hex} · ${percent(o.share)}` })))}</>;
}

type StageProps = { creative: Creative; brief: Brief; references: References; slide: number; view: Check | null; reading?: Reading; frame: Frame | null; onFrame: (f: Frame) => void; children: React.ReactNode };
/** The artwork at its true size inside the agreed format, with the overlay of the open check. */
function Stage({ creative, brief, references, slide, view, reading, frame, onFrame, children }: StageProps) {
  const art = useRef<HTMLDivElement>(null), file = creative.files[slide], size = reading?.file, want = brief.scope.formats[0] ?? size ?? { width: 1, height: 1 };
  const fits = !size || !brief.scope.formats.length || brief.scope.formats.some((f) => f.width === size.width && f.height === size.height);
  const k = size ? Math.min(1, want.width / size.width, want.height / size.height) : 1;
  return (
    <div className="qc-stage" data-view={view ?? undefined} style={{ aspectRatio: `${want.width} / ${want.height}`, "--ratio": want.width / want.height } as CSSProperties}>
      <div ref={art} className="qc-art creative" style={size ? { width: percent3((size.width * k) / want.width), height: percent3((size.height * k) / want.height) } : undefined}>
        
        {file.type.startsWith("image/") ? <img src={file.url} alt={`${creative.title}, slide ${slide + 1}`} draggable={false} /> : <a className="btn sm" href={file.url} target="_blank" rel="noreferrer">Open {file.name}</a>}
        {view === "palette" && reading?.colours && <Mask colours={reading.colours} />}
        {view === "logo" && <Loupe url={file.url} area={art} />}
        {view === "product" && references.product && size && <Fit area={art} product={references.product} size={size} frame={frame} onFrame={onFrame} />}
        {!reading && <span className="qc-scan" aria-hidden />}
      </div>
      {view === "dimensions" && size && <div className="qc-rule" data-bad={!fits || undefined} aria-hidden><span>{size.width}</span><span>{size.height}</span></div>}
      {children}
    </div>
  );
}
const percent3 = (n: number) => `${(n * 100).toFixed(3)}%`;

/** Every pixel that isn't close to an approved colour, in pink. */
function Mask({ colours }: { colours: NonNullable<Reading["colours"]> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current!.getContext("2d")!, out = ctx.createImageData(colours.width, colours.height);
    colours.mask.forEach((m, i) => { if (m) out.data.set([255, 63, 142, 200], i * 4); });
    ctx.putImageData(out, 0, 0);
  }, [colours]);
  return <canvas ref={canvas} className="qc-mask" width={colours.width} height={colours.height} aria-hidden />;
}

/** Shows what is under the pointer, but stays inside the artwork. It starts in the corner where logos usually are. */
function Loupe({ url, area }: { url: string; area: RefObject<HTMLDivElement | null> }) {
  const lens = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = area.current!;
    const move = (e: globalThis.PointerEvent) => { const b = el.getBoundingClientRect(); lens.current?.style.setProperty("--x", String((e.clientX - b.left) / b.width)); lens.current?.style.setProperty("--y", String((e.clientY - b.top) / b.height)); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerdown", move);
    return () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerdown", move); };
  }, [area]);
  return <span ref={lens} className="qc-loupe" aria-hidden><i style={{ backgroundImage: `url("${url}")` }} /></span>;
}

const CORNERS = [{ id: "top left", x: 0, y: 0 }, { id: "top right", x: 1, y: 0 }, { id: "bottom left", x: 0, y: 1 }, { id: "bottom right", x: 1, y: 1 }] as const;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** The approved photo, see-through, stretched by hand over the product in the artwork. */
function Fit({ area, product, size, frame, onFrame }: { area: RefObject<HTMLDivElement | null>; product: NonNullable<References["product"]>; size: Measured; frame: Frame | null; onFrame: (f: Frame) => void }) {
  const h = 0.45, w = (h * size.height * product.width) / product.height / size.width;
  const f = frame ?? { x: 0.5 - w / 2, y: 0.5 - h / 2, w, h };
  /** Moves one corner by a share of the artwork; the opposite corner stays. */
  const pull = (from: Frame, c: (typeof CORNERS)[number], dx: number, dy: number): Frame => {
    const x1 = c.x ? from.x : clamp(from.x + dx, 0, from.x + from.w - 0.05), x2 = c.x ? clamp(from.x + from.w + dx, from.x + 0.05, 1) : from.x + from.w;
    const y1 = c.y ? from.y : clamp(from.y + dy, 0, from.y + from.h - 0.05), y2 = c.y ? clamp(from.y + from.h + dy, from.y + 0.05, 1) : from.y + from.h;
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  };
  const slideTo = (from: Frame, dx: number, dy: number): Frame => ({ ...from, x: clamp(from.x + dx, 0, 1 - from.w), y: clamp(from.y + dy, 0, 1 - from.h) });
  const drag = (e: PointerEvent, next: (dx: number, dy: number) => Frame) => {
    e.stopPropagation();
    const b = area.current!.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY, before = f;
    startDrag(e, { threshold: 1, onMove: (x, y) => onFrame(next((x - x0) / b.width, (y - y0) / b.height)), onEnd: (commit) => { if (!commit) onFrame(before); } });
  };
  const keys = (next: (dx: number, dy: number) => Frame) => (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.025 : 0.0025, way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
    if (way) { e.preventDefault(); onFrame(next(way[0] * step, way[1] * step)); }
  };
  return (
    <div className="qc-fit" style={{ left: percent3(f.x), top: percent3(f.y), width: percent3(f.w), height: percent3(f.h) }}>
      <button type="button" className="qc-fit-body" data-grab aria-label="Approved photo. Move it with the arrow keys" onPointerDown={(e) => drag(e, (dx, dy) => slideTo(f, dx, dy))} onKeyDown={keys((dx, dy) => slideTo(f, dx, dy))}>
        
        {/* Stretched with a transform: object-fit can't stretch an SVG, which keeps its own proportions. */}
        <img src={product.url} alt="" draggable={false} style={{ aspectRatio: `${product.width} / ${product.height}`, transform: `scaleY(${1 / (1 + measureFrame(f, size, product))})` }} />
      </button>
      {CORNERS.map((c) => <button key={c.id} type="button" className="qc-corner" style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%`, cursor: c.x === c.y ? "nwse-resize" : "nesw-resize" }} aria-label={`${c.id} corner. Move it with the arrow keys`} onPointerDown={(e) => drag(e, (dx, dy) => pull(f, c, dx, dy))} onKeyDown={keys((dx, dy) => pull(f, c, dx, dy))} />)}
      <output>{shapeText(measureFrame(f, size, product))}</output>
    </div>
  );
}
