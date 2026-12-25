"use client";
import { useRef, useState } from "react";
import { FileText, Loader2, RotateCcw, X } from "lucide-react";
import { errMsg, uploadFile } from "@/lib/client/api";
import { COMMENT_MAX_BYTES, COMMENT_MAX_FILES, COMMENT_TYPES, commentType, fileSize } from "@/lib/shared/attachments";

export type Attachment = { id: string; name: string; mime: string; bytes: number };
type Picked = { key: string; file: File; state: "sending" | "ready" | "failed"; id?: string; error?: string; preview?: string };

/** Files picked for one message. Each is sent and checked straight away, so Send is quick and a bad file is named early. */
export function useAttachments(accountId: string) {
  const [items, setItems] = useState<Picked[]>([]);
  const n = useRef(0);
  const set = (key: string, change: Partial<Picked>) => setItems((all) => all.map((i) => (i.key === key ? { ...i, ...change } : i)));
  const send = async (p: Picked) => {
    set(p.key, { state: "sending", error: undefined });
    try { set(p.key, { state: "ready", id: await uploadFile(accountId, p.file, "comment", commentType(p.file.name, p.file.type)) }); }
    catch (e) { set(p.key, { state: "failed", error: errMsg(e) }); }
  };
  return {
    items,
    ids: items.flatMap((i) => (i.state === "ready" && i.id ? [i.id] : [])),
    /** Still sending, or waiting for the person to retry or remove a file. */
    blocked: items.some((i) => i.state !== "ready"),
    add(list: Iterable<File>) {
      const fresh = [...list].slice(0, Math.max(0, COMMENT_MAX_FILES - items.length)).map((file): Picked => {
        const type = commentType(file.name, file.type), known = Object.hasOwn(COMMENT_TYPES, type), big = file.size > COMMENT_MAX_BYTES;
        return { key: `f${n.current++}`, file, state: known && !big ? "sending" : "failed", preview: type.startsWith("image/") && known ? URL.createObjectURL(file) : undefined,
          error: big ? `This is ${fileSize(file.size)}. The limit is 30 MB.` : known ? undefined : "This type can't be attached. Use an image, PDF, Word, Excel, PowerPoint, video or recording." };
      });
      setItems((all) => [...all, ...fresh]);
      for (const p of fresh) if (p.state === "sending") void send(p);
    },
    retry: (key: string) => { const p = items.find((i) => i.key === key); if (p) void send(p); },
    remove: (key: string) => setItems((all) => all.filter((i) => { if (i.key === key && i.preview) URL.revokeObjectURL(i.preview); return i.key !== key; })),
    clear: () => setItems((all) => { all.forEach((i) => i.preview && URL.revokeObjectURL(i.preview)); return []; }),
  };
}

/** What is about to be sent. */
export function PickedFiles({ files }: { files: ReturnType<typeof useAttachments> }) {
  if (!files.items.length) return null;
  return (
    <ul className="cm-picked" aria-label="Files to send" aria-live="polite">
      {files.items.map((f) => (
        <li key={f.key} data-state={f.state}>
          {/* A local preview of the file the person just chose. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {f.preview ? <img src={f.preview} alt="" /> : <span className="cm-file-icon" aria-hidden><FileText size={17} /></span>}
          <span className="cm-file-name"><b>{f.file.name}</b><small>{f.state === "failed" ? f.error : f.state === "sending" ? "Uploading and checking…" : fileSize(f.file.size)}</small></span>
          {f.state === "sending" && <Loader2 size={16} className="cm-spin" aria-hidden />}
          {f.state === "failed" && f.file.size <= COMMENT_MAX_BYTES && Object.hasOwn(COMMENT_TYPES, commentType(f.file.name, f.file.type)) && <button type="button" onClick={() => files.retry(f.key)} aria-label={`Try ${f.file.name} again`}><RotateCcw size={15} aria-hidden /></button>}
          <button type="button" onClick={() => files.remove(f.key)} aria-label={`Remove ${f.file.name}`}><X size={15} aria-hidden /></button>
        </li>
      ))}
    </ul>
  );
}

/** Files that came with a message. Access is checked again each time one is opened. */
export function SentFiles({ accountId, files }: { accountId: string; files: Attachment[] }) {
  if (!files.length) return null;
  const url = (f: Attachment, inline = false) => `/api/portal/clients/${accountId}/files/${f.id}/download${inline ? "?inline=1" : ""}`;
  return (
    <ul className="cm-files" aria-label="Attached files">
      {files.map((f) => (
        <li key={f.id}>
          {f.mime.startsWith("image/") ? (
            <a className="cm-picture" href={url(f, true)} target="_blank" rel="noreferrer" title={f.name}>
              {/* Served through the access-checked download route. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url(f, true)} alt={f.name} loading="lazy" />
            </a>
          ) : f.mime.startsWith("audio/") ? (
            <figure className="cm-sound"><audio controls preload="metadata" src={url(f, true)} aria-label={f.name} /></figure>
          ) : f.mime.startsWith("video/") ? (
            <video className="cm-video" controls preload="metadata" src={url(f, true)} aria-label={f.name} />
          ) : (
            <a className="cm-file" href={url(f, f.mime === "application/pdf")} target={f.mime === "application/pdf" ? "_blank" : undefined} rel="noreferrer">
              <span className="cm-file-icon" aria-hidden><FileText size={17} /></span>
              <span className="cm-file-name"><b>{f.name}</b><small>{COMMENT_TYPES[f.mime as keyof typeof COMMENT_TYPES] ?? "File"}, {fileSize(f.bytes)}</small></span>
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}
