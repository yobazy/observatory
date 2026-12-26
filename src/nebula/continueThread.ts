// "Continue with…" on a thread: read what it can of it (its transcript, or
// for a CLI without one the end of its screen), write the prompt
// (continuation.ts), start the new thread in the same checkout, and link
// the two. The old thread is left as it is.
import { invoke } from "@tauri-apps/api/core";
import { isPreview, readSettings } from "./client";
import { createAgent, defaultKind, enabledKinds } from "./actions";
import { continuationPrompt, continueChoices, firstChoice, type ContinueChoice, type ContinueWhy } from "./continuation";
import { settingsFor } from "./settingsFor";
import type { Picked } from "./startModel";
import { readTranscript } from "./moveThread";
import { linkContinued } from "./organize";
import { readScreen } from "./screen";
import { harnessLabel, KIND_LABEL } from "./status";
import { rateLimitHits } from "./statusHooksRunner";
import { putDownStuck, stuckNeed, type StuckEntries } from "./stuck";
import { flash, getState, subscribe, type State } from "./store";
import type { Agent, AgentKind } from "./types";

/** What the thread's limit said, while it's still stopped at one: Codex's
 *  and Cursor's read off the screen (limits.ts), Claude's from its failed
 *  turn's hook, until the thread moves on (as the Limits card counts it). */
export function limitOf(s: Pick<State, "limits">, a: Agent): string | null {
  if (a.archived) return null;
  const held = s.limits[a.id];
  if (held) return held.message;
  if (a.status === "running") return null;
  const hit = rateLimitHits().find((h) => h.agent === a.id && a.status_changed_at <= h.at);
  return hit?.text ?? null;
}

/** The CLIs with a thread stopped at a usage limit right now. */
export function limitedKinds(s: Pick<State, "limits" | "agents">): AgentKind[] {
  return [...new Set(Object.values(s.agents).filter((a) => limitOf(s, a)).map((a) => a.kind))];
}

/** Why the thread should be offered to another agent, and what it said:
 *  a usage limit first, then a stuck flag (stuck.ts); null when neither. */
export function continueReason(s: Pick<State, "limits">, stuckFlags: StuckEntries, a: Agent): { why: ContinueWhy; reason: string | null } | null {
  const limit = limitOf(s, a);
  if (limit) return { why: "limit", reason: limit };
  const stuck = a.archived ? null : stuckNeed(stuckFlags, a.id);
  return stuck ? { why: "stuck", reason: stuck } : null;
}

/** The agents `a` can continue in, from the harnesses Settings has on here or
 *  on the thread's machine, the one to pick first, your default agent, and the
 *  settings they'd start with. */
export async function choicesFor(a: Agent): Promise<{ choices: ContinueChoice[]; first: AgentKind | null; preferred: AgentKind; settings: Record<string, unknown> }> {
  const settings = await settingsFor(a.worktree_id, await readSettings().catch(() => ({})));
  const choices = continueChoices(a.kind, enabledKinds(settings), limitedKinds(getState()));
  const preferred = defaultKind(settings);
  return { choices, first: firstChoice(choices, preferred), preferred, settings };
}

async function logPath(a: Agent): Promise<string | null> {
  if (!(a.kind === "claude" || a.kind === "codex") || !a.session_id) return null;
  if (isPreview())
    return a.kind === "codex" ? `~/.codex/sessions/2026/12/11/rollout-demo-${a.session_id}.jsonl` : `~/.claude/projects/-demo/${a.session_id}.jsonl`;
  return invoke<string | null>("thread_log_path", { session: a.session_id, kind: a.kind }).catch(() => null);
}

/** Resolves once the store has the agent (or after `ms`), so the link isn't
 *  pruned as a thread that's gone. */
function arrival(id: string, ms = 15_000): Promise<void> {
  return new Promise((done) => {
    if (getState().agents[id]) return done();
    const stop = subscribe(() => {
      if (!getState().agents[id]) return;
      clearTimeout(t);
      stop();
      done();
    });
    const t = setTimeout(() => {
      stop();
      done();
    }, ms);
  });
}

/** Start `kind` on `a`'s checkout with a prompt that picks up where it
 *  stopped, link the two threads and open the new one. Resolves with the
 *  new thread's id. `launch` is the model and effort picked for it. */
export async function continueThread(a: Agent, kind: AgentKind, why: ContinueWhy, reason?: string | null, launch?: Picked): Promise<string | null> {
  const s = getState();
  const wt = s.worktrees[a.worktree_id];
  if (!wt) {
    flash("Couldn't find the thread's checkout.");
    return null;
  }
  const [t, path] = await Promise.all([readTranscript(a), logPath(a)]);
  const entries = t?.entries.length ? t.entries : null;
  const screen = entries ? null : await readScreen(a).catch(() => null);
  const prompts = [...a.recent_prompts].sort((x, y) => x.submitted_at - y.submitted_at).map((p) => p.text);
  const prompt = continuationPrompt({
    thread: a.name,
    agent: harnessLabel(a),
    branch: wt.branch,
    path: wt.path,
    why,
    reason,
    entries,
    prompts,
    screen,
    logPath: path,
  });
  const settings = await settingsFor(wt.id, await readSettings().catch(() => ({})));
  const id = await createAgent({ worktree: wt.id, kind, settings, prompt, launch });
  if (!id) {
    flash(`Couldn't start ${KIND_LABEL[kind]}.`);
    return null;
  }
  await arrival(id);
  await linkContinued(a.id, id);
  // Its stuck flag has been dealt with; a usage limit clears on its own.
  if (why === "stuck") putDownStuck(a.id);
  flash(`Continuing ${a.name} in ${KIND_LABEL[kind]}`);
  return id;
}
