// Dictation's pure parts (S50): where the words go in the reply, and what the
// browser records in. No app imports, so the tests read it.

/** Where the cursor was in the reply box, and the text it was in. */
export type Anchor = { start: number; end: number; text: string };

/** `heard` put in `draft` where the cursor was (over what was selected), a
 *  space either side when it would run into a word. A draft changed since
 *  the anchor was read gets it at the end. */
export function insertHeard(draft: string, heard: string, anchor: Anchor | null): { text: string; caret: number } {
  const words = heard.trim();
  if (!words) return { text: draft, caret: anchor?.text === draft ? anchor.end : draft.length };
  const placed = anchor?.text === draft ? anchor : null;
  const start = Math.min(placed?.start ?? draft.length, draft.length);
  const end = Math.max(start, Math.min(placed?.end ?? draft.length, draft.length));
  const before = draft.slice(0, start);
  const after = draft.slice(end);
  const lead = before && !/\s$/.test(before) ? " " : "";
  const trail = after && !/^[\s.,;:!?)\]}]/.test(after) ? " " : "";
  const text = `${before}${lead}${words}${trail}${after}`;
  return { text, caret: before.length + lead.length + words.length };
}

/** The first of the formats Whisper reads that this browser records:
 *  Chrome and Firefox do WebM, iOS Safari MP4. Empty: the browser's own. */
export function recordingType(supported: (type: string) => boolean): string {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find(supported) ?? "";
}

/** Seconds as the recording shows them: 0:07, 1:12. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
