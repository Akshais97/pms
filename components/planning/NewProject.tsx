"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, errMsg, newRequestId } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";

/** PM only: a blank project, or one month of the recurring 8-step campaign. */
export function NewProject() {
  const acct = useAccount();
  const router = useRouter();
  const qc = useQueryClient();
  const [kind, setKind] = useState<"campaign" | "blank">("campaign");
  const [form, setForm] = useState({ name: "", period: "", published: true, additional: false });
  const [err, setErr] = useState<{ text: string; existing?: string } | null>(null);
  // One identity per attempt: a double click or retry returns the same project.
  const rid = useRef(newRequestId());
  const m = useMutation({
    mutationFn: () => api<{ id: string }>(`/api/portal/clients/${acct.accountId}/projects`, { method: "POST", json: kind === "campaign"
      ? { kind, requestId: rid.current, period: form.period, name: form.name || undefined, published: form.published, additional: form.additional }
      : { kind, requestId: rid.current, name: form.name, period: form.period || null, published: form.published } }),
    onSuccess: (r) => { rid.current = newRequestId(); qc.invalidateQueries({ queryKey: ["projects", acct.accountId] }); router.push(`/w/${acct.accountId}/projects/${r.id}?tab=plan`); },
    onError: (e) => setErr({ text: errMsg(e), existing: e instanceof ApiClientError ? (e.extra?.projectId as string | undefined) : undefined }),
  });
  const change = (patch: Partial<typeof form>) => { setForm({ ...form, ...patch }); setErr(null); rid.current = newRequestId(); };
  return (
    <details className="card">
      <summary className="btn primary">New project</summary>
      <form className="stack" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <div className="radio-row" role="radiogroup" aria-label="Project type">
          <label><input type="radio" checked={kind === "campaign"} onChange={() => { setKind("campaign"); change({}); }} /> Monthly campaign (8-step template)</label>
          <label><input type="radio" checked={kind === "blank"} onChange={() => { setKind("blank"); change({}); }} /> Blank project</label>
        </div>
        <div className="grid cols-3">
          <label className="field"><span className="label">{kind === "campaign" ? "Campaign month" : "Month (optional)"}</span><input className="input" type="month" required={kind === "campaign"} value={form.period} onChange={(e) => change({ period: e.target.value })} /></label>
          <label className="field"><span className="label">Name{kind === "campaign" ? " (optional)" : ""}</span><input className="input" required={kind === "blank"} maxLength={200} value={form.name} onChange={(e) => change({ name: e.target.value })} /></label>
        </div>
        <label><input type="checkbox" checked={form.published} onChange={(e) => change({ published: e.target.checked })} /> Share with the client now</label>
        {kind === "campaign" && <label><input type="checkbox" checked={form.additional} onChange={(e) => change({ additional: e.target.checked })} /> This is an additional project for a month that already has a campaign</label>}
        {err && <div className="alert error" role="alert">{err.text} {err.existing && <Link href={`/w/${acct.accountId}/projects/${err.existing}`}>Open the existing project</Link>}</div>}
        <div><button className="btn primary" disabled={m.isPending}>{m.isPending ? "Creating…" : kind === "campaign" ? "Create campaign and tasks" : "Create project"}</button></div>
      </form>
    </details>
  );
}
