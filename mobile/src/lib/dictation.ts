// Dictated words into a reply: where they go and how they're spaced, as the
// web app's dictationText.ts does. Pure, so its tests run under Node.

/** `text` with `heard` added at the end, a space between them when neither
 *  side has one. */
export function withHeard(text: string, heard: string): string {
  const words = heard.trim();
  if (!words) return text;
  if (!text) return words;
  return /\s$/.test(text) ? text + words : `${text} ${words}`;
}

/** The type to send a recording as, from its file name: iOS records m4a
 *  (AAC), a browser WebM. transcribe.rs names the file from this. */
export function audioType(uri: string, blobType = ""): string {
  if (blobType && blobType !== "application/octet-stream") return blobType;
  const ext = uri.split("?")[0].split(".").pop()?.toLowerCase();
  if (ext === "m4a" || ext === "mp4" || ext === "aac") return "audio/m4a";
  if (ext === "wav") return "audio/wav";
  if (ext === "caf") return "audio/x-caf";
  return "audio/webm";
}

/** "0:07", how long it's been recording. */
export const recClock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
