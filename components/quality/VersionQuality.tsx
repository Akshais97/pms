"use client";

import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, newRequestId } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import type { Version } from "@/components/ReviewTypes";
import { QualityCheck, type SignInput } from "./QualityCheck";
import { AutoChecks } from "./AutoChecks";
import type { SignOff } from "./QualityCheck";
import type { Finding } from "./checks";

type StoredChecks = SignOff["checks"] & { evidence?: SignOff["evidence"]; exceptionReason: string | null };
export type QualityVersion = Version & { manifest_hash: string; qa_at: string | null; qa_name: string | null; qa_checks: StoredChecks | null };
type ReferenceFile = { id: string; filename: string; mime: string; purpose: string };
const entries = (value: string) => value.split(/[\n;]/).map(x => x.trim()).filter(Boolean);

export function VersionQuality({ title, version, onSigned }: { title: string; version: QualityVersion; onSigned: () => void }) {
  const account = useAccount();
  const [words, setWords] = useState("");
  const [formats, setFormats] = useState("");
  const [count, setCount] = useState("");
  const [names, setNames] = useState("");
  const [offer, setOffer] = useState("");
  const [colours, setColours] = useState("");
  const [logoId, setLogo] = useState("");
  const [product, setProduct] = useState<SignOffProduct | null>(null);
  const productSelection = useRef("");
  const [referenceError, setReferenceError] = useState("");
  const [request, setRequest] = useState<{ input: string; id: string } | null>(null);
  const base = `/api/portal/clients/${account.accountId}`;
  const files = useQuery({ queryKey: ["quality-files", account.accountId], queryFn: () => api<{ items: ReferenceFile[] }>(`${base}/files`) });
  const fileUrl = (id: string) => `${base}/files/${id}/download?inline=1`;
  const library = files.data?.items.filter(f => ["brand", "reference"].includes(f.purpose) && f.mime.startsWith("image/")) ?? [];
  const logo = library.find(f => f.id === logoId);
  const creative = useMemo(() => ({
    id: version.id, title, seq: version.seq, caption: version.caption, words, manifest: version.manifest_hash,
    files: version.slides.map(f => ({ id: f.file_id, name: f.filename, type: f.mime, url: `${base}/files/${f.file_id}/download?inline=1` })),
  }), [version, title, words, base]);
  const brief = useMemo(() => ({
    scope: {
      name: title, files: Number(count),
      formats: entries(formats).flatMap(value => {
        const match = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(value);
        return match ? [{ name: value, width: Number(match[1]), height: Number(match[2]) }] : [];
      }),
      types: ["image/png", "image/jpeg", "image/webp", "image/gif"],
    },
    names: entries(names), offer: entries(offer),
    palette: colours.split(/[\s,;]+/).filter(value => /^#[\da-f]{6}$/i.test(value)).map(hex => ({ name: hex, hex })),
  }), [title, count, formats, names, offer, colours]);
  const signed = version.qa_at && version.qa_checks ? {
    by: version.qa_name ?? "Project manager", at: version.qa_at, manifest: version.manifest_hash,
    exceptionReason: version.qa_checks.exceptionReason, checks: version.qa_checks, evidence: version.qa_checks.evidence,
  } : null;

  async function pickProduct(id: string) {
    productSelection.current = id;
    setProduct(null);
    setReferenceError("");
    const file = library.find(f => f.id === id);
    if (!file) return;
    const image = new Image();
    image.src = fileUrl(id);
    try {
      await image.decode();
      if (productSelection.current !== id) return;
      setProduct({ name: file.filename, url: image.src, width: image.naturalWidth, height: image.naturalHeight });
    } catch {
      setReferenceError("We couldn't open that reference. Choose another product photo.");
    }
  }

  async function sign(input: SignInput) {
    const evidence = Object.fromEntries(Object.entries(input.evidence).map(([check, values]) => [check, values.slice(0, 60).map(v => v.slice(0, 500))]));
    const payload = { ...input, evidence };
    const serialized = JSON.stringify(payload);
    const requestId = request?.input === serialized ? request.id : newRequestId();
    setRequest({ input: serialized, id: requestId });
    await api(`${base}/versions/${version.id}/qa`, { method: "POST", json: { requestId, ...payload } });
    onSigned();
  }

  return <section className="stack" aria-label={`Quality Check for V${version.seq}`}>
    <h3>Quality Check for V{version.seq}</h3>
    {account.isAgency && <AutoChecks versionId={version.id} />}
    {!signed && <details className="card flat">
      <summary>Approved specifications and references</summary>
      <div className="grid cols-2" style={{ marginTop: 12 }}>
        <label className="field"><span className="label">Approved file count</span><input className="input" type="number" min={1} max={30} value={count} onChange={e => setCount(e.target.value)} /></label>
        <label className="field"><span className="label">Approved sizes in pixels</span><input className="input" value={formats} placeholder="1080 × 1350; 1080 × 1920" onChange={e => setFormats(e.target.value)} /></label>
        <label className="field"><span className="label">Approved names</span><input className="input" value={names} onChange={e => setNames(e.target.value)} /></label>
        <label className="field"><span className="label">Approved dates, prices and discounts</span><input className="input" value={offer} onChange={e => setOffer(e.target.value)} /></label>
        <label className="field"><span className="label">Artwork copy</span><textarea className="input" value={words} onChange={e => setWords(e.target.value)} /></label>
        <label className="field"><span className="label">Approved brand colours (hex)</span><input className="input" value={colours} onChange={e => setColours(e.target.value)} placeholder="#000000, #FFFFFF" /></label>
        <label className="field"><span className="label">Approved logo</span><select className="input" value={logoId} onChange={e => setLogo(e.target.value)}><option value="">Choose a brand file</option>{library.map(f => <option value={f.id} key={f.id}>{f.filename}</option>)}</select></label>
        <label className="field"><span className="label">Approved product photo</span><select className="input" onChange={e => void pickProduct(e.target.value)}><option value="">Choose a brand file</option>{library.map(f => <option value={f.id} key={f.id}>{f.filename}</option>)}</select></label>
      </div>
      {(files.isError || referenceError) && <p className="small" role="alert">{referenceError || "The brand files couldn't load."} {files.isError && <button className="btn sm" onClick={() => files.refetch()}>Retry</button>}</p>}
    </details>}
    <QualityCheck key={logoId} creative={creative} brief={brief} references={{ logo: logo ? { name: logo.filename, url: fileUrl(logo.id) } : null, product }}
      inspectLogo={logo ? () => api<Finding>(`${base}/versions/${version.id}/qa/logo`, { method: "POST", json: { logoId } }) : undefined}
      signed={signed} maySign={account.isPM && version.status === "draft"} onSignOff={sign} />
  </section>;
}

type SignOffProduct = { name: string; url: string; width: number; height: number };
