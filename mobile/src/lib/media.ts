// Photos and videos going into a reply, in words and numbers: what kind a
// file is, the name it goes up under, how big is too big, and a message's
// text with the files it carries left out of its bubble (they show as
// pictures under it). Pure, so its tests run under Node.
import { withoutAdded } from "@shared/nebula/addedLines";
import { picturesIn, VIDEO, withoutToken } from "@shared/nebula/drafts";

export type MediaKind = "image" | "video";

/** A photo or video on this phone, picked or dropped, ready to go up. */
export interface Picked {
  /** The file on the phone (file://, or a blob: URL on the web). */
  uri: string;
  /** What it's called on the machine (before the server's stamp). */
  name: string;
  kind: MediaKind;
  /** Its size in bytes, when known. */
  size: number | null;
}

/** An upload that was cut off rather than refused: sent again on its own. */
export class CutOff extends Error {}

/** The most one file may be: the server refuses past this (serve/uploads.rs). */
export const MAX_UPLOAD_BYTES = 1 << 30;

const PICTURE_EXT = /\.(?:png|jpe?g|gif|webp|avif|bmp|heic|heif)$/i;
const EXT_OF: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "video/quicktime": "mov",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

/** A picture or a video, by its name, then its type; null for neither. */
export function kindOf(name: string, mime?: string | null): MediaKind | null {
  if (VIDEO.test(name)) return "video";
  if (PICTURE_EXT.test(name)) return "image";
  if (mime?.startsWith("video/")) return "video";
  if (mime?.startsWith("image/")) return "image";
  return null;
}

/** The name a picked file goes up under: its own name with the extension of
 *  the file it now is (a HEIC photo the picker made JPEG is `.jpg`), else
 *  "photo-3.jpg". The server makes it safe and unique. */
export function uploadName(p: { uri: string; fileName?: string | null; mimeType?: string | null; kind: MediaKind }, n = 1): string {
  const fromUri = p.uri.split(/[?#]/)[0].split("/").pop() ?? "";
  const uriExt = /\.([A-Za-z0-9]{2,5})$/.exec(fromUri)?.[1]?.toLowerCase();
  const ext = uriExt ?? (p.mimeType ? EXT_OF[p.mimeType] : undefined) ?? (p.kind === "video" ? "mov" : "jpg");
  const base = (p.fileName ?? "").replace(/\.[A-Za-z0-9]{2,5}$/, "").trim() || `${p.kind === "video" ? "video" : "photo"}-${n}`;
  return `${base}.${ext}`;
}

/** Why a file can't go up, or null when it can. */
export function refusal(p: Pick<Picked, "size" | "name">): string | null {
  if (p.size !== null && p.size > MAX_UPLOAD_BYTES) return `${p.name} is over 1 GB`;
  return null;
}

/** "45%", how far an upload is. */
export const percent = (sent: number, total: number) => `${Math.max(0, Math.min(100, Math.round(total > 0 ? (sent / total) * 100 : 0)))}%`;

/** "3.4 MB": a file's size, for a thumbnail's label. */
export function sizeWords(bytes: number | null): string {
  if (bytes === null) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** "1.2 of 21 MB": how far an upload is, in its size's own unit. */
export function sentWords(sent: number, total: number): string {
  if (total <= 0) return "";
  const at = Math.max(0, Math.min(sent, total));
  const mb = total >= 1024 * 1024;
  const unit = mb ? 1024 * 1024 : 1024;
  const size = total / unit;
  const digits = mb && size < 100 ? 1 : 0;
  return `${(at / unit).toFixed(digits)} of ${mb && size >= 10 ? Math.round(size) : size.toFixed(digits)} ${mb ? "MB" : "KB"}`;
}

/** The pictures and videos `text` names, in order, each once. */
export function mediaIn(text: string): { path: string; token: string; kind: MediaKind }[] {
  return [...picturesIn(text).map((p) => ({ ...p, kind: "image" as const })), ...picturesIn(text, VIDEO).map((p) => ({ ...p, kind: "video" as const }))];
}

/** What a message's bubble says: its words without the pictures and videos
 *  it carries, which show under it, or the lines the app added. */
export function wordsOf(text: string): string {
  let out = withoutAdded(text);
  for (const m of mediaIn(text)) out = withoutToken(out, m.token);
  return out.trim();
}
