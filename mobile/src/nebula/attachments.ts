// Photos and videos on their way into a thread's reply: picked with + or
// dropped on the thread, each sent up to the machine the thread runs on
// (`POST /upload`, into that thread's own folder), and its path put in the
// reply box once it's there, as a drop on the Mac app's Read view puts one.
// All of a machine's go at once, so iOS has every one of them if the phone is
// locked, each showing its own progress; one cut off is sent again a few
// times on its own, and one whose machine is out of reach waits for it. Sent
// before they're up, they're the message's (outbox.ts): it goes with their
// paths once they are. New task's (formKey) wait in its form instead: no box
// takes their paths, and they move with it to another machine or project.
// Kept while the app runs. Free of React Native: the uploader is handed in
// (uploader.ts), so the tests drive it with a fake.
import { useSyncExternalStore } from "react";
import { shellQuote, withPath } from "@shared/nebula/drafts";
import { CutOff, refusal, type Picked } from "@/lib/media";
import { draftKey, draftOf, setDraft } from "./drafts";
import { getApp, online, subscribe } from "./store";

export type AttachState = "waiting" | "uploading" | "failed" | "done";

export interface Attachment extends Picked {
  id: string;
  /** What the machine knows its upload by (held.ts); a new one each time it starts over elsewhere. */
  fid: string;
  hostId: string;
  /** The thread, or New task's form (formKey). */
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
  /** How often it was cut off and sent again. */
  tries: number;
}

/** New task's form for a project: what its photos are kept under until its thread is there. */
export const formKey = (group: string) => `new:${group}`;
const inForm = (a: Pick<Attachment, "agentId">) => a.agentId.startsWith("new:");

/** An id for the machine to know something by: a file, or a message (held.ts). */
export const freshId = (kind: string) => `${kind}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/** Cut off, it's sent again this often on its own, waiting longer each time. */
export const TRIES = 5;
const AGAIN_MS = 2_000;
/** The pause before one cut off goes again, which the tests replace. */
export const again = { later: (fn: () => void, ms: number) => void setTimeout(fn, ms) };

/** Sends `file` up for `thread` on `hostId` (null: no thread yet): the path it was saved at. */
export type Upload = (
  hostId: string,
  file: Picked & { fid?: string },
  thread: string | null,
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
      fid: freshId("f"),
      hostId,
      agentId,
      state: refusal(f) ? "failed" : "waiting",
      sent: 0,
      total: f.size ?? 0,
      path: null,
      error: refusal(f),
      owner: null,
      tries: 0,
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

/** What's in the boxes and New task's forms and hasn't gone, to write down (keep.ts). */
export type KeptFile = Picked & Pick<Attachment, "hostId" | "agentId">;
export const boxFiles = (): KeptFile[] =>
  items.filter((a) => a.owner === null).map(({ uri, name, kind, size, hostId, agentId }) => ({ uri, name, kind, size, hostId, agentId }));

/** These attachments, those still here, in order. */
export const attachmentsOf = (ids: readonly string[]) => ids.map((id) => items.find((a) => a.id === id)).filter((a): a is Attachment => !!a);

/** The phone's own copy of a file that went up, for its thumbnail. */
export const localCopy = (path: string) => local.get(path);

/** New task's form is on another machine or project now: its files with it.
 *  On another machine they go up again, there. */
export function moveForm(from: string, to: string, hostId: string) {
  const theirs = items.filter((a) => a.agentId === from && a.owner === null);
  if (!theirs.some((a) => a.agentId !== to || a.hostId !== hostId)) return;
  items = items.map((a) => {
    if (!theirs.includes(a)) return a;
    if (a.hostId === hostId) return { ...a, agentId: to };
    cancels.get(a.id)?.();
    cancels.delete(a.id);
    const no = refusal(a);
    return { ...a, agentId: to, hostId, fid: freshId("f"), state: no ? "failed" : "waiting", sent: 0, path: null, error: no, tries: 0 };
  });
  changed();
  pump();
}

/** New task's thread is there: its files are that thread's. */
export function adopt(ids: readonly string[], agentId: string) {
  items = items.map((a) => (ids.includes(a.id) ? { ...a, agentId } : a));
  changed();
}

/** Once all of these are up, their paths; rejects when one fails or is taken out. */
export function allUp(ids: readonly string[]): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const look = () => {
      const got = attachmentsOf(ids);
      const bad = got.find((a) => a.state === "failed");
      if (got.length === ids.length && !bad && got.some((a) => a.state !== "done")) return;
      stop();
      if (bad) reject(new Error(notUp(bad)));
      else if (got.length < ids.length) reject(new Error("One of its photos or videos was taken out. Start again."));
      else resolve(got.map((a) => a.path!));
    };
    const stop = onAttachments(look);
    look();
  });
}

/** "clip.mov didn't go up: the disk is full". */
export const notUp = (a: Attachment) => `${a.name} didn't go up: ${a.error ?? "it failed"}`;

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
}

/** Try failed ones again (a tap on one, or the message's Retry). */
export function retryAttachments(ids: readonly string[]) {
  let any = false;
  for (const a of attachmentsOf(ids))
    if (a.state === "failed" && !refusal(a)) {
      patch(a.id, { state: "waiting", error: null, sent: 0, tries: 0 });
      any = true;
    }
  if (any) pump();
}

/** It's on the machine: in the box as its path, unless a message has it. */
function settle(a: Attachment) {
  if (!a.path) return;
  local.set(a.path, a.uri);
  if (a.owner !== null || inForm(a)) return;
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

/** Start every waiting file whose machine is reachable. */
export function pump() {
  for (const { id } of items) {
    // Starting one tells who's listening, who may have changed another.
    const a = items.find((x) => x.id === id);
    if (a?.state === "waiting" && !resting.has(id) && online(getApp(), a.hostId)) start(a);
  }
}

/** Cut off just now: these wait a moment before they go again. */
const resting = new Set<string>();

function start(a: Attachment) {
  patch(a.id, { state: "uploading", sent: 0 });
  let task: ReturnType<Upload>;
  // This try's own: one let go of (×, another machine) has no more to say.
  const mine = () => cancels.get(a.id) === stop;
  const stop = () => task.cancel();
  try {
    task = upload(a.hostId, a, inForm(a) ? null : a.agentId, (sent, total) => {
      if (mine()) patch(a.id, { sent, total: total || a.total });
    });
  } catch (e) {
    task = { done: Promise.reject(e), cancel() {} };
  }
  cancels.set(a.id, stop);
  const over = () => {
    if (!mine()) return;
    cancels.delete(a.id);
    return items.find((x) => x.id === a.id);
  };
  task.done.then(
    (path) => {
      const now = over();
      if (!now) return;
      const done = { ...now, state: "done" as const, path, sent: now.total, error: null };
      items = items.map((x) => (x.id === a.id ? done : x));
      settle(done);
      changed();
    },
    (e: unknown) => {
      const now = over();
      if (!now) return;
      // Its machine went out of reach: it waits for it to come back.
      if (!online(getApp(), a.hostId)) patch(a.id, { state: "waiting", sent: 0 });
      else if (e instanceof CutOff && now.tries < TRIES) {
        resting.add(a.id);
        patch(a.id, { state: "waiting", sent: 0, tries: now.tries + 1 });
        again.later(() => {
          resting.delete(a.id);
          pump();
        }, AGAIN_MS * 2 ** now.tries);
      } else patch(a.id, { state: "failed", error: e instanceof Error ? e.message : String(e) });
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
  resting.clear();
  items = [];
  local.clear();
  changed();
}
