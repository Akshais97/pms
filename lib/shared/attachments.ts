/** What a comment may carry. The server checks the real contents; this list only helps people choose the right file. */
export const COMMENT_MAX_BYTES = 30 * 1024 * 1024;
export const COMMENT_MAX_FILES = 10;
/** Longest recording, in seconds. The meter marks 15, which is plenty for one update. */
export const VOICE_MAX_SECONDS = 60;

export const COMMENT_TYPES = {
  "image/png": "Image", "image/jpeg": "Image", "image/webp": "Image", "image/gif": "Image", "application/pdf": "PDF",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PowerPoint",
  "video/mp4": "Video", "video/quicktime": "Video", "video/webm": "Video",
  "audio/webm": "Audio", "audio/mp4": "Audio", "audio/mpeg": "Audio", "audio/wav": "Audio", "audio/ogg": "Audio",
} as const;
export type CommentType = keyof typeof COMMENT_TYPES;
export const COMMENT_ACCEPT = [...Object.keys(COMMENT_TYPES), ".docx", ".xlsx", ".pptx", ".m4a", ".mp3", ".wav"].join(",");

/** Browsers name the same format differently. Anything unknown is left for the server to refuse. */
export function commentType(name: string, mime: string): string {
  const base = mime.split(";")[0].trim().toLowerCase();
  const same: Record<string, string> = { "audio/x-m4a": "audio/mp4", "audio/m4a": "audio/mp4", "audio/mp3": "audio/mpeg", "audio/x-wav": "audio/wav", "audio/wave": "audio/wav", "image/jpg": "image/jpeg", "application/ogg": "audio/ogg" };
  if (same[base]) return same[base];
  if (base) return base;
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const byExt: Record<string, string> = {
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", m4a: "audio/mp4", mp3: "audio/mpeg", wav: "audio/wav", mov: "video/quicktime", mp4: "video/mp4",
  };
  return byExt[ext] ?? "";
}

/** What a message says when it holds only files. The page shows the files instead. */
export const attachedText = (names: string[]) => `Attached: ${names.join(", ")}`.slice(0, 5000);

export const fileSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${Math.round((bytes / 1048576) * 10) / 10} MB`);
