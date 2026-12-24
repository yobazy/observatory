// Keeps every machine's clean up (S160) and this app in step: tells each one
// what this app holds (autocleanHolds.ts), and reads back what stays, what
// went and whether it's on, for Settings, a lead's desk and Stages.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { holdsOf, shouldTell, type Told } from "./autocleanHolds.ts";
import { previewMachines } from "./autocleanPreview";
import type { CleanMatch, CleanRules } from "./autocleanRules.ts";
import { allCards } from "./cards";
import { isPreview } from "./client";
import { allDrafts } from "./drafts";
import { invokeOn } from "./hubs";
import { pendingReminders } from "./reminders";
import { flash, getState, type State } from "./store";
import type { DesktopPrefs } from "./theme";
import { IS_WEB } from "../web/platform";

export interface CleanedThread {
  id: string;
  name: string;
  kind: string;
  session: string | null;
}
export interface Cleaned {
  at: number;
  worktree: string;
  path: string;
  branch: string;
  project: string;
  why: string;
  threads: CleanedThread[];
  note: string | null;
}
export interface AutocleanState {
  on: boolean;
  /** Unset from a machine whose Observatory is from before the rules (S171). */
  rules?: CleanRules;
  /** When it last looked its worktrees over; 0: not yet. */
  looked?: number;
  matches?: CleanMatch[];
  /** Worktrees you haven't been shown, which wait for that. */
  unseen?: string[];
  runner: "serve" | "app" | null;
  kept: { worktree: string; path: string; why: string }[];
  /** The latest first. */
  log: Cleaned[];
}

/** This machine among the others' names. */
const HERE = "";
const EVERY_MS = 10_000;
const READ_MS = 60_000;

let all: Record<string, AutocleanState> = {};
const subs = new Set<() => void>();
function set(machine: string, next: AutocleanState) {
  if (JSON.stringify(all[machine]) === JSON.stringify(next)) return;
  all = { ...all, [machine]: next };
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

/** Each machine's clean up, by its name ("" for this one). */
export const useAutoclean = () => useSyncExternalStore(subscribe, () => all);

/** Why a worktree stays, by the machine it's on; none when it hasn't said. */
export function keptWhy(s: Pick<State, "machineOf">, worktree: string): string | null {
  return all[s.machineOf[worktree] ?? HERE]?.kept.find((k) => k.worktree === worktree)?.why ?? null;
}

/** Whether a machine's clean up took this worktree: its log says so, on
 *  whichever machine (one that's gone is on none). */
export const cleanedUp = (worktree: string): boolean => Object.values(all).some((m) => m.log.some((c) => c.worktree === worktree));

const machines = (s: State) => [...(s.loaded ? [HERE] : []), ...Object.keys(s.hubs).filter((m) => s.hubs[m].state === "connected" && s.hubs[m].loaded)];

export async function readAutoclean(): Promise<void> {
  if (isPreview()) {
    if (!Object.keys(all).length) Object.entries(previewMachines()).forEach(([m, s]) => set(m, s));
    return;
  }
  await Promise.all(
    machines(getState()).map((m) =>
      invokeOn<AutocleanState>(m || null, "autoclean_state")
        .then((got) => set(m, got))
        // A server from before this has none to show.
        .catch(() => {}),
    ),
  );
}

/** Settings' switch for one machine, kept by that machine. */
export async function setAutoclean(machine: string, on: boolean): Promise<void> {
  try {
    set(machine, await invokeOn<AutocleanState>(machine || null, "autoclean_set", { on }));
  } catch (e) {
    flash(`Couldn't change it: ${e instanceof Error ? e.message : String(e)}`, 6000);
  }
}

/** Go by these rules on one machine. `reviewed`: the worktrees you were shown
 *  would go; the machine refuses when it would take another. What it said
 *  instead, or null once they're kept. */
export async function setCleanRules(machine: string, rules: CleanRules, reviewed: string[]): Promise<string | null> {
  if (isPreview()) {
    const s = all[machine];
    set(machine, { ...s, on: rules.merged, rules, matches: s.matches?.filter((m) => !reviewed.includes(m.worktree)), unseen: [] });
    return null;
  }
  try {
    set(machine, await invokeOn<AutocleanState>(machine || null, "autoclean_rules", { rules, reviewed }));
    return null;
  } catch (e) {
    await readAutoclean();
    return e instanceof Error ? e.message : String(e);
  }
}

/** This app's own name for itself, so its next note takes its last one's place. */
function clientId(): string {
  const KEY = "observatory.autoclean.client";
  const id = localStorage.getItem(KEY) ?? crypto.randomUUID();
  localStorage.setItem(KEY, id);
  return id;
}

function noteNow(s: State, prefs: DesktopPrefs) {
  const sel = s.selectedSession;
  const cards = Object.entries(allCards());
  const holds = holdsOf({
    pinned: prefs.pinnedTasks,
    followUps: prefs.followUps,
    autoFollowUps: prefs.autoFollowUps,
    reminders: pendingReminders().map((r) => r.agent),
    drafts: allDrafts(),
    queue: s.queue,
    leads: cards.flatMap(([, c]) => (c.lead ? [c.lead.agentId] : [])),
    notes: prefs.worktreeNotes,
    open: !document.hidden && sel && "Agent" in sel ? sel.Agent : null,
  });
  // A project's own archive script, by the folder it's in: the card is here.
  const scripts = cards.flatMap(([id, c]) => {
    const repo = s.projects[id]?.repo_path;
    const command = c.archiveCommand?.trim() || null;
    return repo && (command || c.useOrcaYaml) ? [{ repo, command, orca: c.useOrcaYaml === true }] : [];
  });
  return { holds, scripts };
}

const told = new Map<string, Told>();

async function tell() {
  if (!getState().loaded) return;
  // From the file, not the app's copy, which is empty until it's read and
  // after a read that failed: a note without your pins would let them go.
  const prefs = await invoke<DesktopPrefs>("read_desktop_prefs").catch(() => null);
  const s = getState();
  if (!prefs || (!Object.keys(prefs).length && Object.keys(s.prefs).length)) return;
  const note = noteNow(s, prefs);
  const key = JSON.stringify(note);
  const open = note.holds.some((h) => h.why === "open");
  for (const m of machines(s)) {
    const now = Date.now();
    if (!shouldTell(told.get(m), key, open, now)) continue;
    told.set(m, { key, at: now, ok: true });
    // Only the desktop app counts as having spoken for your pins: a page a
    // machine serves has its own.
    void invokeOn(m || null, "autoclean_note", { note: { client: clientId(), desktop: !IS_WEB, ...note } }).catch(() => told.set(m, { key, at: now, ok: false }));
  }
}

/** Mount once. */
export function useAutocleanRunner() {
  useEffect(() => {
    if (isPreview()) return;
    const read = () => void (!document.hidden && readAutoclean());
    const say = () => void tell();
    const timers = [window.setInterval(say, EVERY_MS), window.setInterval(read, READ_MS)];
    const first = window.setTimeout(() => (say(), read()), 3_000);
    // Leaving: what you just typed goes along.
    document.addEventListener("visibilitychange", say);
    window.addEventListener("pagehide", say);
    return () => {
      timers.forEach((t) => window.clearInterval(t));
      window.clearTimeout(first);
      document.removeEventListener("visibilitychange", say);
      window.removeEventListener("pagehide", say);
    };
  }, []);
}
