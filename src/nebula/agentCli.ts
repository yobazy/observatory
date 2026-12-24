// Agent CLI updates: checks the installed agent CLIs (agent_cli.rs) about
// 15s after launch and then daily, unless turned off in Settings › Agents,
// and runs an update when you click one. Apart from updates.ts, which updates
// Observatory itself.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isPreview, IS_WEB } from "./client";
import { flash, useAppState } from "./store";
import {
  afterUpdate,
  CHECK_EVERY_MS,
  FIRST_CHECK_MS,
  offerKey,
  runResult,
  type CliRun,
  type CliUpdated,
  type CliVersion,
} from "./agentCliCheck";

export interface AgentCliState {
  clis: CliVersion[];
  checking: boolean;
  checkedAt: number | null;
  runs: Record<string, CliRun>;
  /** Offers you closed, by offerKey(). */
  dismissed: ReadonlySet<string>;
  /** The CLI whose failed update's output is open. */
  failure: string | null;
}

const DISMISSED_KEY = "observatory.agentCliDismissed";

function readDismissed(): Set<string> {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]");
    return new Set(Array.isArray(list) ? list.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

let state: AgentCliState = { clis: [], checking: false, checkedAt: null, runs: {}, dismissed: new Set(), failure: null };
const listeners = new Set<() => void>();

function set(patch: Partial<AgentCliState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function useAgentCli(): AgentCliState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** Look at each installed CLI's version and the newest release. `manual` is
 *  Settings' Check now: it brings back offers you closed, and says what it found. */
export async function checkAgentClis(manual = false): Promise<void> {
  if (state.checking) return;
  if (manual) {
    localStorage.removeItem(DISMISSED_KEY);
    set({ dismissed: new Set() });
  }
  if (isPreview() || IS_WEB) {
    if (manual) flash("Agent CLIs are checked in the app, not the browser.");
    return;
  }
  set({ checking: true });
  try {
    const clis = await invoke<CliVersion[]>("agent_cli_versions");
    set({ clis, checking: false, checkedAt: Date.now() });
    if (manual) {
      const newer = clis.filter((c) => c.newer).length;
      flash(
        clis.length === 0
          ? "None of Claude Code, Codex, Pi or OpenCode is installed."
          : newer
            ? `${newer === 1 ? "An update is" : `${newer} updates are`} out.`
            : "Every agent CLI is up to date.",
      );
    }
  } catch (e) {
    set({ checking: false });
    if (manual) flash(`Couldn't check the agent CLIs: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Run one CLI's update command, following its output. */
export async function updateAgentCli(id: string): Promise<void> {
  const cli = state.clis.find((c) => c.id === id);
  if (!cli || state.runs[id]?.kind === "running") return;
  set({ runs: { ...state.runs, [id]: { kind: "running", line: null } }, failure: null });
  if (isPreview()) {
    // The browser preview pretends: nothing is installed or run.
    setTimeout(() => set({ runs: { ...state.runs, [id]: { kind: "done", version: cli.latest ?? cli.installed } }, clis: afterUpdate(state.clis, id, cli.latest ?? cli.installed) }), 2500);
    return;
  }
  const stop = await listen<{ id: string; line: string }>("agent-cli://update", (e) => {
    if (e.payload.id === id && state.runs[id]?.kind === "running") set({ runs: { ...state.runs, [id]: { kind: "running", line: e.payload.line } } });
  }).catch(() => null);
  let run: CliRun;
  try {
    run = runResult(await invoke<CliUpdated>("agent_cli_update", { id }), cli.name);
  } catch (e) {
    run = { kind: "failed", command: cli.command, output: e instanceof Error ? e.message : String(e) };
  }
  stop?.();
  set({
    runs: { ...state.runs, [id]: run },
    ...(run.kind === "done" ? { clis: afterUpdate(state.clis, id, run.version) } : {}),
  });
}

/** Close the card: its offers stay away until a newer release, and finished
 *  or failed runs are cleared. A run still going stays. */
export function dismissAgentCliCard(shown: CliVersion[]) {
  const dismissed = new Set(state.dismissed);
  for (const c of shown) if (c.latest) dismissed.add(offerKey(c));
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify([...dismissed]));
  } catch {
    // Forgotten on reload; the offer comes back then.
  }
  const runs = Object.fromEntries(Object.entries(state.runs).filter(([, r]) => r.kind === "running"));
  set({ dismissed, runs, failure: null });
}

export function openAgentCliFailure(id: string | null) {
  set({ failure: id });
}

/** Mount once: checks 15s after launch, then daily, while the setting is on. */
export function useAgentCliCheck() {
  const on = useAppState().prefs.agentCliCheck !== false;
  useEffect(() => {
    set({ dismissed: readDismissed() });
    // `?clis=offer|running|failed|done` in the browser preview: a made-up state to look at.
    const mock = isPreview() ? new URLSearchParams(location.search).get("clis") : null;
    if (mock) return mockState(mock);
    if (!on || isPreview() || IS_WEB) {
      // An update already running carries on; the card shows nothing until the next check.
      set({ clis: [] });
      return;
    }
    const first = setTimeout(() => void checkAgentClis(), FIRST_CHECK_MS);
    const every = setInterval(() => void checkAgentClis(), CHECK_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [on]);
}

const MOCK: CliVersion[] = [
  { id: "claude", name: "Claude Code", installed: "2.1.340", latest: "2.1.341", newer: true, command: "claude update", runnable: true, how: "own", error: null },
  { id: "codex", name: "Codex", installed: "0.130.0", latest: "0.131.2", newer: true, command: "npm install -g @openai/codex@latest", runnable: true, how: "npm", error: null },
  { id: "opencode", name: "OpenCode", installed: "1.4.2", latest: "1.4.2", newer: false, command: "opencode upgrade", runnable: true, how: "own", error: null },
];

function mockState(kind: string) {
  const runs: Record<string, CliRun> =
    kind === "running"
      ? {
          claude: { kind: "running", line: "Downloading Claude Code 2.1.341… 45%" },
          codex: { kind: "running", line: "==> Downloading Codex CLI" },
        }
      : kind.startsWith("failed")
        ? {
            codex: {
              kind: "failed",
              command: "npm install -g @openai/codex@latest",
              output:
                "npm error code EACCES\nnpm error syscall rename\nnpm error path /usr/local/lib/node_modules/@openai/codex\nnpm error errno -13\nnpm error Error: EACCES: permission denied, rename '/usr/local/lib/node_modules/@openai/codex'\nnpm error\nnpm error The operation was rejected by your operating system.\nnpm error It is likely you do not have the permissions to access this file as the current user.",
            },
          }
        : kind === "done"
          ? { claude: { kind: "done", version: "2.1.341" } }
          : {};
  const clis = kind === "done" ? afterUpdate(MOCK, "claude", "2.1.341") : MOCK;
  set({ clis, runs, checkedAt: Date.now(), failure: kind === "failed-open" ? "codex" : null });
}
