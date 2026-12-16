// Photos and videos in a reply: a picked file is sent to the machine the
// thread runs on (`POST /upload`, serve/uploads.rs) and the path it was saved
// at goes in the reply, quoted for a shell, as a drop does on the Mac
// (dropfiles.ts). Claude Code turns an image's path into an attachment.
// Pure, so its tests run under Node.

/** A path as a shell reads it: bare when safe, else single-quoted (the
 *  desktop's shellQuote). */
export function quotePath(p: string): string {
  return /^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`;
}

/** `text` with `path` added at the end, a space before it when needed. */
export function withPath(text: string, path: string): string {
  const q = quotePath(path);
  if (!text) return q;
  return /\s$/.test(text) ? text + q : `${text} ${q}`;
}

/** `text` without `path`, and the space it brought. */
export function withoutPath(text: string, path: string): string {
  const q = quotePath(path);
  const at = text.indexOf(q);
  if (at < 0) return text;
  const before = text.slice(0, at).replace(/ $/, "");
  const after = text.slice(at + q.length);
  if (!before) return after.replace(/^ /, "");
  return after && !/^\s/.test(after) ? `${before} ${after}` : before + after;
}

/** Whether the reply still carries `path`. */
export const carries = (text: string, path: string) => text.includes(quotePath(path));

/** The name to save a picked file under: its own, its extension made to
 *  match what the picker gave (an iPhone's IMG_0001.HEIC comes as a JPEG
 *  once made compatible), else photo.jpg or video.mov. */
export function uploadName(a: { fileName?: string | null; mimeType?: string | null; type?: string | null }): string {
  const video = a.type === "video" || !!a.mimeType?.startsWith("video/");
  const ext = EXT[a.mimeType ?? ""] ?? (video ? "mov" : "jpg");
  const stem = (a.fileName ?? "").replace(/\.[^.]*$/, "").replace(/[/\\]/g, "_").trim() || (video ? "video" : "photo");
  return `${stem}.${ext}`;
}

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "video/quicktime": "mov",
  "video/mp4": "mp4",
};
