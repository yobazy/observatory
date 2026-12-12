// Comments on a previewed file (S81), as the desktop's comments.ts keeps
// them: pinned, numbered, sent together to the thread that made the file as
// one prompt (commentText.ts, shared), then kept grey so a reload shows
// whether each was handled. By machine and file, while the app runs. The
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
  write(keyOf(hostId, path), [...commentsOn(hostId, path), { id, target, note: note.trim(), sent: false }]);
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

/** Send the unsent comments on `path` to `agent` as one prompt; they stay
 *  pinned, marked sent. "queued" when it waits for the turn to end. */
export async function sendComments(hostId: string, path: string, kind: CommentKind, agent: Agent): Promise<{ how: "sent" | "queued"; n: number }> {
  const unsent = commentsOn(hostId, path).filter((c) => !c.sent);
  if (!unsent.length) return { how: "sent", n: 0 };
  const how = await sendToLead(hostId, agent, commentPrompt(path, kind, unsent)).catch((e) => {
    track("action", "comment.send", { ok: false, c: unsent.length, kind: kindOf(path) }, hostId);
    throw e;
  });
  track("action", "comment.send", { ok: true, c: unsent.length, kind: kindOf(path), via: how }, hostId);
  write(
    keyOf(hostId, path),
    commentsOn(hostId, path).map((c) => (unsent.some((u) => u.id === c.id) ? { ...c, sent: true } : c)),
  );
  return { how, n: unsent.length };
}
