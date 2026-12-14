// What the Read view shows for where its read of the thread is: still
// reading, the thread, nothing to read and why, or a read that failed. Free
// of the app, so its tests run under Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/session/status/native-chat-view-state.ts

/** How long a read may take before the view says it's reading: a fast one
 *  paints nothing in between. */
export const LOADING_CUE_MS = 250;

/** Where the reads of one thread are (useTranscript). */
export interface ReadState {
  /** The thread has a session, so a log to read. */
  session: boolean;
  /** Entries read so far: null before a read has come back with any. */
  entries: number | null;
  /** The last read found no log for the session. */
  missing: boolean;
  /** Why the last read failed, when it did. */
  error: string | null;
  /** Since the reads started, ms. */
  waited: number;
  /** The thread has run before (its status, its prompts), so a missing log
   *  went missing rather than isn't written yet. */
  ran: boolean;
}

export type ReaderView =
  | { kind: "loading"; cue: boolean }
  | { kind: "error"; reason: string }
  | { kind: "empty"; line: string }
  /** The thread; `note` when the latest read didn't work but what was read
   *  before stays on screen. */
  | { kind: "ready"; note: string | null };

export const NO_CONVERSATION = "No conversation yet.";
export const LOG_GONE = "This thread's log isn't there any more.";
export const NOTHING_SAID = "Nothing said yet.";

/** What to show. What's on screen stays through a failed or empty read,
 *  with a small note; with nothing on screen the reason takes the pane.
 *  Loading only shows its cue after LOADING_CUE_MS. */
export function readerView(r: ReadState): ReaderView {
  if (r.entries) {
    // A reason that says it couldn't read (transcript.rs) isn't said twice.
    if (r.error) return { kind: "ready", note: `${/^couldn't read/i.test(r.error) ? r.error : `Couldn't read what's new: ${r.error}`}. Retrying.` };
    if (r.missing) return { kind: "ready", note: `${LOG_GONE} What's here was read before it went.` };
    return { kind: "ready", note: null };
  }
  if (!r.session) return { kind: "empty", line: NO_CONVERSATION };
  if (r.error) return { kind: "error", reason: r.error };
  if (r.missing) return { kind: "empty", line: r.ran ? LOG_GONE : NO_CONVERSATION };
  if (r.entries === 0) return { kind: "empty", line: NOTHING_SAID };
  return { kind: "loading", cue: r.waited >= LOADING_CUE_MS };
}

/** An error from a read, as a sentence's end: what Tauri hands back is a
 *  string, an Error, or anything else. */
export function readError(e: unknown): string {
  const text = typeof e === "string" ? e : e instanceof Error ? e.message : "";
  return text.trim().replace(/\.$/, "") || "the app couldn't read it";
}
