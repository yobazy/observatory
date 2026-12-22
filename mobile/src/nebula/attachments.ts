// Photos and videos on their way into a thread's reply: picked with + or
// dropped on the thread, each sent up to the machine the thread runs on
// (`POST /upload`, into that thread's own folder), and its path put in the
// reply box once it's there, as a drop on the Mac app's Read view puts one.
// One at a time per machine, so each shows its own progress; one whose
// machine is out of reach waits for it and goes when it's back. Sent before
// they're up, they're the message's (outbox.ts): it waits for them, then
// goes with their paths. Kept while the app runs. Free of React Native: the
// uploader is handed in (uploader.ts), so the tests drive it with a fake.
import { useSyncExternalStore } from "react";
import { shellQuote, withPath } from "@shared/nebula/drafts";
import { refusal, type Picked } from "@/lib/media";
import { draftKey, draftOf, setDraft } from "./drafts";
import { getApp, online, subscribe } from "./store";

export type AttachState = "waiting" | "uploading" | "failed" | "done";

export interface Attachment extends Picked {
  id: string;
  hostId: string;
  agentId: string;
  state: AttachState;
  /** Bytes sent and of how many, while it goes up. */
  sent: number;
  total: number;
  /** Where the machine saved it, once it's there. */
  path: string | null;
  error: string | null;
  /** The message that carries it, once it's sent (outbox.ts); null while it's the box's. */
  owner: string | null;
}

/** Sends `file` up for `thread` on `hostId`: the path it was saved at. */
export type Upload = (
  hostId: string,
  file: Picked,
  thread: string,
  progress: (sent: number, total: number) => void,
) => { done: Promise<string>; cancel(): void };

let upload: Upload = () => ({ done: Promise.reject(new Error("Attaching isn't available here")), cancel() {} });
/** The real uploader (uploader.ts), or the tests' fake. */
export const setUploader = (u: Upload) => void (upload = u);

let items: Attachment[] = [];
const cancels = new Map<string, () => void>();
/** Each file's copy on this phone, by its path on the machine: its thumbnail without a download. */
const local = new Map<string, string>();
const subs = new Set<() => void>();
let nextId = 1;
let watching = false;

const changed = () => subs.forEach((f) => f());
export const onAttachments = (f: () => void) => (subs.add(f), () => void subs.delete(f));

function patch(id: string, change: Partial<Attachment>) {
  items = items.map((a) => (a.id === id ? { ...a, ...change } : a));
  changed();
}

/** Add `files` to `agentId`'s reply on `hostId`; they start going up at once. */
export function attach(hostId: string, agentId: string, files: Picked[]): Attachment[] {
  const added = files.map(
    (f): Attachment => ({
      ...f,
      id: `u${nextId++}`,
      hostId,
      agentId,
      state: refusal(f) ? "failed" : "waiting",
      sent: 0,
      total: f.size ?? 0,
      path: null,
      error: refusal(f),
      owner: null,
    }),
  );
  items = [...items, ...added];
  changed();
  watch();
  pump();
  return added;
}

/** The threads on a machine with something attached and not sent. */
export const attachedTo = (hostId: string) => [...new Set(items.filter((a) => a.hostId === hostId && a.owner === null).map((a) => a.agentId))];

/** What waits in the reply box of `hostId/agentId`, not yet taken by a message. */
export const unsentOf = (key: string) => items.filter((a) => draftKey(a.hostId, a.agentId) === key && a.owner === null);

/** These attachments, those still here, in order. */
export const attachmentsOf = (ids: readonly string[]) => ids.map((id) => items.find((a) => a.id === id)).filter((a): a is Attachment => !!a);

/** The phone's own copy of a file that went up, for its thumbnail. */
export const localCopy = (path: string) => local.get(path);

/** Taken by message `owner` (sent from the box); null gives them back to the box (Edit, Cancel). */
export function claim(ids: readonly string[], owner: string | null) {
  if (!ids.length) return;
  items = items.map((a) => (ids.includes(a.id) ? { ...a, owner } : a));
  // One given back that went up meanwhile goes in the box as its path.
  for (const a of attachmentsOf(ids)) if (owner === null && a.state === "done") settle(a);
  changed();
}

/** Done with these: the message carrying them has their paths. */
export function release(ids: readonly string[]) {
  items = items.filter((a) => !ids.includes(a.id));
  changed();
}

/** × on a thumbnail: stop it going up, and out of the reply. */
export function remove(id: string) {
  cancels.get(id)?.();
  cancels.delete(id);
  release([id]);
  pump();
}

/** Try failed ones again (a tap on one, or the message's Retry). */
export function retryAttachments(ids: readonly string[]) {
  let any = false;
  for (const a of attachmentsOf(ids))
    if (a.state === "failed" && !refusal(a)) {
      patch(a.id, { state: "waiting", error: null, sent: 0 });
      any = true;
    }
  if (any) pump();
}

/** It's on the machine: in the box as its path, unless a message has it. */
function settle(a: Attachment) {
  if (!a.path) return;
  local.set(a.path, a.uri);
  if (a.owner !== null) return;
  const key = draftKey(a.hostId, a.agentId);
  setDraft(key, withPath(draftOf(key), shellQuote(a.path)));
  items = items.filter((x) => x.id !== a.id);
}

function watch() {
  if (watching) return;
  watching = true;
  // A machine coming back: what waited for it goes.
  subscribe(() => {
    if (items.some((a) => a.state === "waiting")) pump();
  });
}

/** Start the next waiting file on each machine that's reachable and has none going. */
export function pump() {
  const busy = new Set(items.filter((a) => a.state === "uploading").map((a) => a.hostId));
  for (const a of items) {
    if (a.state !== "waiting" || busy.has(a.hostId) || !online(getApp(), a.hostId)) continue;
    busy.add(a.hostId);
    start(a);
  }
}

function start(a: Attachment) {
  patch(a.id, { state: "uploading", sent: 0 });
  let task: ReturnType<Upload>;
  try {
    task = upload(a.hostId, a, a.agentId, (sent, total) => {
      if (cancels.has(a.id)) patch(a.id, { sent, total: total || a.total });
    });
  } catch (e) {
    task = { done: Promise.reject(e), cancel() {} };
  }
  cancels.set(a.id, task.cancel);
  task.done.then(
    (path) => {
      if (!cancels.delete(a.id)) return;
      const now = items.find((x) => x.id === a.id);
      if (!now) return;
      const done = { ...now, state: "done" as const, path, sent: now.total, error: null };
      items = items.map((x) => (x.id === a.id ? done : x));
      settle(done);
      changed();
      pump();
    },
    (e: unknown) => {
      if (!cancels.delete(a.id)) return;
      if (!items.some((x) => x.id === a.id)) return;
      // Its machine went out of reach: it waits for it to come back.
      if (!online(getApp(), a.hostId)) patch(a.id, { state: "waiting", sent: 0 });
      else patch(a.id, { state: "failed", error: e instanceof Error ? e.message : String(e) });
      pump();
    },
  );
}

const snapshot = () => items;

/** Every attachment, re-rendering as they move. */
export const useAttachments = () => useSyncExternalStore(onAttachments, snapshot, snapshot);

/** Forget everything (the tests). */
export function resetAttachments() {
  for (const c of cancels.values()) c();
  cancels.clear();
  items = [];
  local.clear();
  changed();
}
