// Long pastes in the Read view's reply box. Text pasted past a couple of
// thousand characters or 40 lines (or 256 KB, always) is saved as a file
// (pastes.rs) and shows in the box as a "Pasted text · 500 lines" chip; the
// reply carries `@<path>`, which Claude Code reads in. The chips are kept
// per thread on this device beside the draft (drafts.ts), so a restart
// doesn't lose them; the text itself is only in the file. Pure but for
// localStorage, so its tests run under Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/paste/use-native-chat-pasted-text-file.ts,
// src/renderer/src/components/native-chat/paste/native-chat-pasted-text-reference.ts,
// src/renderer/src/components/native-chat/paste/native-chat-composer-pasted-text-references.ts
import { onOtherWindow } from "./ownStorage.ts";

export const PASTE_CHARS = 2_000;
export const PASTE_LINES = 40;
export const PASTE_BYTES = 256 * 1024;

export const lineCount = (text: string) => (text ? text.split("\n").length : 0);

/** Whether a paste of `text` goes in as a file rather than as text. */
export function goesToFile(text: string): boolean {
  if (text.length > PASTE_CHARS || lineCount(text) > PASTE_LINES) return true;
  return new TextEncoder().encode(text).length > PASTE_BYTES;
}

/** A path as Claude Code reads it after `@`: bare, or quoted when it has a
 *  space, an `@` or a quote in it. */
export function fileRef(path: string): string {
  if (!/[\s@"']/.test(path)) return `@${path}`;
  if (!path.includes('"')) return `@"${path}"`;
  if (!path.includes("'")) return `@'${path}'`;
  return `@"${path.replace(/"/g, '\\"')}"`;
}

export interface Paste {
  id: string;
  /** Where it was saved; null while it's being saved. */
  path: string | null;
  lines: number;
  chars: number;
  /** Its file was gone when the reply went (or it never saved). */
  missing?: true;
}

/** What you wrote, with the pastes it carries after it, each on a line. */
export function withPastes(said: string, pastes: readonly Paste[]): string {
  const refs = pastes.filter((p) => p.path).map((p) => fileRef(p.path!));
  if (!refs.length) return said;
  return [said.trim(), refs.join("\n")].filter(Boolean).join("\n\n");
}

/** Why the reply can't go yet for its pastes, or null when it can. */
export function pastesBlock(pastes: readonly Paste[]): string | null {
  if (pastes.some((p) => p.missing)) return MISSING;
  if (pastes.some((p) => !p.path)) return "Saving pasted text…";
  return null;
}

export const MISSING = "This paste wasn't saved. Paste it again or remove it.";

/** What a chip says. */
export function pasteLabel(p: Paste): string {
  if (p.missing) return "Paste not saved";
  if (!p.path) return "Saving pasted text…";
  return `Pasted text · ${p.lines === 1 ? "1 line" : `${p.lines.toLocaleString("en-US")} lines`}`;
}

const KEY = "observatory.pastes";

const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

function stored(): Record<string, Paste[]> {
  try {
    const got: unknown = JSON.parse(storage()?.getItem(KEY) ?? "{}");
    return got && typeof got === "object" && !Array.isArray(got) ? (got as Record<string, Paste[]>) : {};
  } catch {
    return {};
  }
}

/** Memory first: a chip still saving isn't written, and lives only here. */
const live = new Map<string, Paste[]>();
const listeners = new Set<(agentId: string) => void>();

/** Told when a thread's chips change, from any box: a save that finishes
 *  after its box was closed and opened again still lands in the new one. */
export function onPastes(fn: (agentId: string) => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

// A send checking the files still owns this draft if you reopen its chat.
const checking = new Set<string>();
export const checkingPastes = (agentId: string) => checking.has(agentId);

export function setCheckingPastes(agentId: string, active: boolean) {
  if (active) checking.add(agentId);
  else checking.delete(agentId);
  listeners.forEach((l) => l(agentId));
}

// Pasted, sent or removed in another window: its chips are the ones now,
// except in a box with one still saving, which only this window has.
onOtherWindow(KEY, () => {
  for (const [id, list] of [...live])
    if (list.every((p) => p.path || p.missing)) {
      live.delete(id);
      listeners.forEach((l) => l(id));
    }
});

/** The chips in `agentId`'s box. One that was still saving when the app
 *  went comes back as not saved. */
export function pastesFor(agentId: string): Paste[] {
  if (live.has(agentId)) return live.get(agentId)!;
  const got = stored()[agentId];
  const list = Array.isArray(got) ? got.filter((p) => p && typeof p.id === "string").map((p) => (p.path ? p : { ...p, missing: true as const })) : [];
  live.set(agentId, list);
  return list;
}

/** Keep `agentId`'s chips, here and on this device. */
export function keepPastes(agentId: string, list: Paste[]) {
  live.set(agentId, list);
  listeners.forEach((l) => l(agentId));
  const s = storage();
  if (!s) return;
  const all = stored();
  if (list.length) all[agentId] = list.filter((p) => p.path || p.missing);
  else delete all[agentId];
  try {
    if (Object.keys(all).length) s.setItem(KEY, JSON.stringify(all));
    else s.removeItem(KEY);
  } catch {
    // Storage full or refused: the chips last until the app quits.
  }
}
