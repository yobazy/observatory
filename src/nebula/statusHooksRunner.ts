// Wires the status hooks (status_hooks.rs, statusHooks.ts) to the app: puts
// them in every worktree while Settings has them on (and takes them out when
// off), reads their events every few seconds, and hands each on: a failed
// turn, an MCP server's question and its answer become the thread's hook
// report (programStatusWatch.ts), failed tool calls feed the stuck check, and
// a session end that means the CLI exited is kept for worker reports.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { IS_HAND, IS_WEB } from "../web/platform";
import { flash, getState, useAppState } from "./store";
import { noteReport, touch } from "./programStatusWatch";
import { failStep, hookTurn, isExit, KEEP_FAILS, parseHookEvent, reportOf, type FailStep } from "./statusHooks.ts";

const POLL_MS = 3_000;

const fails = new Map<string, FailStep[]>();
/** Claude turns that failed on a rate limit, by agent: the reply's text,
 *  which says when it resets (resets.ts). */
const limitHits = new Map<string, { at: number; text: string }>();

export function rateLimitHits(): { agent: string; at: number; text: string }[] {
  return [...limitHits].map(([agent, h]) => ({ agent, ...h }));
}
const hitListeners = new Set<() => void>();
export function onRateLimitHit(l: () => void): () => void {
  hitListeners.add(l);
  return () => hitListeners.delete(l);
}
const exits = new Map<string, { at: number; reason: string }>();
const exitListeners = new Set<(agent: string) => void>();

/** When the agent's CLI exited, per its SessionEnd hook; undefined if not. */
export function sessionExit(agent: string): { at: number; reason: string } | undefined {
  return exits.get(agent);
}

export function onSessionExit(l: (agent: string) => void): () => void {
  exitListeners.add(l);
  return () => exitListeners.delete(l);
}

/** The failed tool calls this turn, as a turn for the stuck check, when the
 *  hooks saw any since `since` (the turn's start). */
export function hookFailTurn(agent: string, since: number) {
  return hookTurn(fails.get(agent) ?? [], since);
}

function take(raw: unknown) {
  const e = parseHookEvent(raw);
  if (!e) return;
  touch(e.agent, e.at);
  const r = reportOf(e);
  if (r) noteReport(e.agent, "hook", r, e.at);
  if (e.event === "StopFailure" && e.error === "rate_limit" && e.message) {
    limitHits.set(e.agent, { at: e.at, text: e.message });
    hitListeners.forEach((l) => l());
  }
  const f = failStep(e);
  if (f) fails.set(e.agent, [...(fails.get(e.agent) ?? []), f].slice(-KEEP_FAILS));
  if (isExit(e)) {
    exits.set(e.agent, { at: e.at, reason: e.reason ?? "other" });
    exitListeners.forEach((l) => l(e.agent));
  }
}

let offset: number | null = null;

async function poll() {
  // The first read starts at the log's end: events from before the app
  // started describe turns long over.
  const first = offset === null;
  const got = await invoke<{ events: unknown[]; offset: number }>("status_hook_events", { offset: offset ?? 0 }).catch(() => null);
  if (!got) return;
  offset = got.offset;
  if (first) return;
  for (const e of got.events) take(e);
}

/** Put the hooks in each worktree, or take them out. */
export async function syncStatusHooks(on: boolean): Promise<number> {
  const paths = Object.values(getState().worktrees).map((w) => w.path);
  return invoke<number>("status_hooks_sync", { worktrees: paths, on });
}

let lastSync = "";

/** Mount once. */
export function useStatusHooks() {
  const { worktrees, prefs, link, loaded } = useAppState();
  const on = prefs.statusHooks !== false;
  const ready = loaded && link.state === "connected";
  useEffect(() => {
    // Writing hooks into checkouts is the brain's (brain.ts): the web build
    // only reads what they report.
    if (isPreview() || IS_WEB || IS_HAND || !ready) return;
    const key = `${on}|${Object.values(worktrees)
      .map((w) => w.path)
      .sort()
      .join("|")}`;
    if (key === lastSync) return;
    lastSync = key;
    syncStatusHooks(on).catch((e) => {
      lastSync = "";
      flash(`Couldn't update the status hooks: ${e instanceof Error ? e.message : String(e)}`, 6000);
    });
  }, [worktrees, on, ready]);
  useEffect(() => {
    if (isPreview() || !on) return;
    void poll();
    const t = setInterval(() => void poll(), POLL_MS);
    return () => {
      clearInterval(t);
      // Turned back on later, it starts again from the log's end.
      offset = null;
    };
  }, [on]);
}
