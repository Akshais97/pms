"use client";
import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, errMsg, newRequestId } from "@/lib/client/api";

/** One short message and its button, opened in place. What was typed stays if sending fails. */
export function Ask({ open: openLabel, label, send, path, body, optional, sent, refresh }: {
  open: string; label: string; send: string; path: string; body: (text: string) => Record<string, unknown>; optional?: boolean; sent?: () => void; refresh: unknown[][];
}) {
  const qc = useQueryClient();
  const rid = useRef(newRequestId());
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const close = () => { setOpen(false); requestAnimationFrame(() => opener.current?.focus()); };
  const post = useMutation({
    mutationFn: () => api(path, { method: "POST", json: { requestId: rid.current, ...body(text) } }),
    onSuccess: () => { rid.current = newRequestId(); setText(""); close(); refresh.forEach((queryKey) => qc.invalidateQueries({ queryKey })); sent?.(); },
    // A new id after a refusal, so a corrected message isn't answered with the old result.
    onError: () => { rid.current = newRequestId(); },
  });
  if (!open) return <button ref={opener} type="button" className="btn sm" onClick={() => setOpen(true)}>{openLabel}</button>;
  return (
    <form className="stack" style={{ gap: 8, width: "100%" }} onSubmit={(e) => { e.preventDefault(); post.mutate(); }} onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
      <label className="field"><span className="label">{label}</span><textarea className="input" rows={2} autoFocus required={!optional} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} /></label>
      {post.isError && <span className="err" role="alert">{errMsg(post.error)}</span>}
      <div className="row"><button className="btn sm primary" disabled={post.isPending}>{post.isPending ? "Sending…" : send}</button><button type="button" className="btn sm" onClick={close}>Cancel</button></div>
    </form>
  );
}
