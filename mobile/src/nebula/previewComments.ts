// Comments on a previewed file (S81), as the desktop's comments.ts keeps
// them: pinned, numbered, sent together to the thread that made the file as
// one prompt (commentText.ts, shared), and off the file once sent, so it's
// clear to look at again. By machine and file, while the app runs. The
// prompt goes through the lead chat's outbox (leadOutbox.ts): at once when
// the thread is at rest, else held on the phone until its turn ends.
import { useSyncExternalStore } from "react";
import type { Agent } from "@shared/nebula/types";
import { commentPrompt, type CommentKind, type MockComment, type Target } from "@shared/nebula/commentText";
import { sendToLead } from "./leadOutbox";
import { track } from "@/metrics/track";
import { kindOf } from "./previewFiles";

const lists = new Map<string, MockComment[]>();
const subs = new Set<() => void>();
const NONE: MockComment[] = [];
const keyOf = (hostId: string, path: string) => `${hostId}\n${path}`;

function write(key: string, list: MockComment[]) {
  if (list.length) lists.set(key, list);
  else lists.delete(key);
  subs.forEach((f) => f());
}

export const commentsOn = (hostId: string, path: string) => lists.get(keyOf(hostId, path)) ?? NONE;

export function useComments(hostId: string, path: string): MockComment[] {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => commentsOn(hostId, path),
    () => commentsOn(hostId, path),
  );
}

export function addComment(hostId: string, path: string, target: Target, note: string) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  write(keyOf(hostId, path), [...commentsOn(hostId, path), { id, target, note: note.trim() }]);
  track("action", "comment.pin", { kind: kindOf(path) }, hostId);
}

export function removeComment(hostId: string, path: string, id: string) {
  write(
    keyOf(hostId, path),
    commentsOn(hostId, path).filter((c) => c.id !== id),
  );
}

export function clearComments(hostId: string, path: string) {
  write(keyOf(hostId, path), []);
}

/** Send the comments on `path` to `agent` as one prompt, taken at the tap
 *  (S84): they're off the file at once, and back if it fails or you take it
 *  back to edit, so none is lost. "queued" when it waits for the turn to end. */
export async function sendComments(hostId: string, path: string, kind: CommentKind, agent: Agent): Promise<{ how: "sent" | "queued"; n: number }> {
  const key = keyOf(hostId, path);
  const going = commentsOn(hostId, path);
  if (!going.length) return { how: "sent", n: 0 };
  const ids = new Set(going.map((c) => c.id));
  const rest = () => commentsOn(hostId, path).filter((c) => !ids.has(c.id));
  const takeOff = () => write(key, rest());
  // Ahead of any pinned since, so they keep their numbers.
  const putBack = () => write(key, [...going, ...rest()]);
  let held: "sent" | "queued" = "sent";
  takeOff();
  try {
    held = await sendToLead(hostId, agent, commentPrompt(path, kind, going), {
      via: "comment",
      onSent: () => {
        // One that failed first and went on Retry had put them back.
        takeOff();
        track("action", "comment.send", { ok: true, c: going.length, kind: kindOf(path), via: held }, hostId);
      },
      onFail: () => {
        track("action", "comment.send", { ok: false, c: going.length, kind: kindOf(path) }, hostId);
        putBack();
      },
      onEdit: putBack,
    });
  } catch (e) {
    putBack();
    throw e;
  }
  return { how: held, n: going.length };
}
