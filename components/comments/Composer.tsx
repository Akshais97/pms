"use client";
import { useRef, useState } from "react";
import { Link2, Mic, Paperclip, Square, X } from "lucide-react";
import { COMMENT_ACCEPT } from "@/lib/shared/attachments";
import { safeHref } from "@/lib/shared/rich-text";
import { PickedFiles, type useAttachments } from "./files";
import { useRecorder, Voice } from "./Recorder";
import "./comments.css";

/** The tools under a writing box: files, a link, a voice note. Files can also be dropped or pasted on the box. */
export function ComposerTools({ files, addLink, disabled }: { files: ReturnType<typeof useAttachments>; addLink: (label: string, href: string) => void; disabled?: boolean }) {
  const pick = useRef<HTMLInputElement>(null), first = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState<{ label: string; href: string; bad?: boolean } | null>(null);
  const voice = useRecorder((file) => files.add([file]));
  const put = () => {
    if (!link) return;
    const raw = link.href.trim(), href = safeHref(raw) ?? safeHref(`https://${raw}`);
    if (!href || !/[./]/.test(raw)) { setLink({ ...link, bad: true }); return; }
    addLink(link.label.trim(), href);
    setLink(null);
  };
  return (
    <div className="cm-compose">
      <PickedFiles files={files} />
      {link && (
        // Not a form: this sits inside the message's own form.
        <div className="cm-link" role="group" aria-label="Add a link" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); put(); } else if (e.key === "Escape") { e.stopPropagation(); setLink(null); } }}>
          <label><span>Address</span><input ref={first} className="input" autoFocus inputMode="url" placeholder="example.com/page" value={link.href} aria-invalid={link.bad || undefined} onChange={(e) => setLink({ ...link, href: e.target.value, bad: false })} /></label>
          <label><span>Words to show (optional)</span><input className="input" value={link.label} maxLength={200} onChange={(e) => setLink({ ...link, label: e.target.value })} /></label>
          <button type="button" className="btn sm primary" onClick={put} disabled={!link.href.trim()}>Add link</button>
          <button type="button" className="btn sm ghost" onClick={() => setLink(null)}>Cancel</button>
          {link.bad && <span className="err" role="alert">Enter a web address, such as example.com/page.</span>}
        </div>
      )}
      {voice.state === "recording" ? (
        <div className="cm-recording" role="group" aria-label="Recording a voice note">
          <Voice level={voice.level} seconds={voice.seconds} />
          <button type="button" className="btn sm primary" onClick={() => voice.stop()}><Square size={13} aria-hidden /> Finish</button>
          <button type="button" className="btn sm ghost" onClick={() => voice.stop(false)}><X size={14} aria-hidden /> Discard</button>
        </div>
      ) : (
        <div className="cm-tools" role="group" aria-label="Add to the message">
          <button type="button" onClick={() => pick.current?.click()} disabled={disabled} title="Attach files, up to 30 MB each"><Paperclip size={17} aria-hidden /><span className="sr-only">Attach files</span></button>
          <button type="button" onClick={() => setLink(link ? null : { label: "", href: "" })} aria-expanded={!!link} disabled={disabled} title="Add a link"><Link2 size={17} aria-hidden /><span className="sr-only">Add a link</span></button>
          <button type="button" onClick={() => void voice.start()} disabled={disabled || voice.state === "asking"} title="Record a voice note"><Mic size={17} aria-hidden /><span className="sr-only">Record a voice note</span></button>
          <input ref={pick} type="file" multiple hidden accept={COMMENT_ACCEPT} aria-label="Files to attach" onChange={(e) => { if (e.target.files?.length) files.add(e.target.files); e.target.value = ""; }} />
        </div>
      )}
      {voice.problem && <span className="err" role="alert">{voice.problem}</span>}
    </div>
  );
}

/** Drop and paste handlers for the area around a writing box. */
export function dropFiles(files: ReturnType<typeof useAttachments>, over: (on: boolean) => void) {
  const has = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  return {
    onDragOver: (e: React.DragEvent) => { if (has(e)) { e.preventDefault(); over(true); } },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) over(false); },
    onDrop: (e: React.DragEvent) => { if (has(e)) { e.preventDefault(); over(false); files.add(e.dataTransfer.files); } },
    onPaste: (e: React.ClipboardEvent) => { if (e.clipboardData.files.length) { e.preventDefault(); files.add(e.clipboardData.files); } },
  };
}
