// Starting a project: nebula's RUN COMMAND (a project's `run_command`
// setting, else the checkout's `.nebula.json` "run") in the worktree's RUN
// TERMINAL. Where it's being served is read off that terminal's output — the
// "Local: http://localhost:5173/" dev servers print — without attaching to it.
// An agent that starts a server itself is read the same way (serving.ts).
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview, request, tailOutput } from "./client";
import { ANSI } from "./pathtext";
import {
  atHost,
  localUrls,
  machineHost,
  portsByMachine,
  remember,
  sameServed,
  served,
  type AgentUrl,
  type PortReach,
} from "./serving";
import { portsReachOn } from "./hubs";
import { machineList } from "./machines";
import { getState, projectWorktrees, setState, type State } from "./store";
import type { Agent, TerminalTab } from "./types";

/** The worktree's run terminal, if it has one (running or exited). */
export function runTerminal(s: State, worktreeId: string): TerminalTab | undefined {
  return Object.values(s.terminals).find((t) => t.worktree_id === worktreeId && t.run_command !== null);
}

export class NoRunCommand extends Error {}

/** Start (or find already running) the worktree's run command. Rejects
 *  with NoRunCommand when the project has none set anywhere. */
export async function startRun(worktreeId: string): Promise<void> {
  forget(runTerminal(getState(), worktreeId)?.id);
  try {
    await request("StartRun", { worktree: worktreeId });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.startsWith("no run command")) throw new NoRunCommand(msg);
    throw e;
  }
}

export async function stopRun(worktreeId: string): Promise<void> {
  const term = runTerminal(getState(), worktreeId);
  await request("StopRun", { worktree: worktreeId });
  forget(term?.id);
}

/** Drop what was read from a run terminal, so a restart can't show the last
 *  run's address before the new server prints its own. */
function forget(termId: string | undefined) {
  if (!termId) return;
  seen.delete(termId);
  if (getState().runUrls[termId]) setState((s) => ({ runUrls: omit(s.runUrls, termId) }));
}

function omit<T>(rows: Record<string, T>, key: string): Record<string, T> {
  const next = { ...rows };
  delete next[key];
  return next;
}

// ---- where it's live ----

const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{2,5})?(?:\/[^\s'"<>)\]]*)?/g;

const clean = (url: string) =>
  url.replace(/[.,;:]+$/, "").replace("0.0.0.0", "localhost").replace(/\[::1?\]/, "localhost");

/** The address a browser can open, from a dev server's output: the one on
 *  a "Local:" line (Vite, Next, Astro) when there is one, else the first
 *  local URL printed — later ones are more often requests it logged. */
export function findLocalUrl(text: string): string | null {
  const plain = text.replace(ANSI, "");
  for (const line of plain.split(/\r?\n/)) {
    if (/\blocal\b\s*:/i.test(line)) {
      const m = line.match(LOCAL_URL);
      if (m) return clean(m[0]);
    }
  }
  const m = plain.match(LOCAL_URL);
  return m ? clean(m[0]) : null;
}

/** A local address printed by thread or terminal `id`, where this Mac opens
 *  it: as printed for its own, at its machine's tailnet host for pc's. */
export function whereOpened(url: string, id: string): string {
  const s = getState();
  const machine = s.machineOf[id];
  const host = machine && machineHost(machineList(s.prefs), machine);
  return host ? atHost(url, host) : url;
}

const POLL_MS = 2_000;
/** Per run terminal: the ring position last read, and what came before it,
 *  since a URL can straddle two reads. */
const seen = new Map<string, { seq: number | null; carry: string; decoder: TextDecoder }>();

async function watch(term: TerminalTab) {
  // One streaming decoder per terminal, so a character split across two
  // reads decodes whole.
  const at = seen.get(term.id) ?? { seq: null, carry: "", decoder: new TextDecoder() };
  const tail = await tailOutput({ Terminal: term.id }, 16_384, at.seq);
  if (!tail) return;
  const text = at.carry + at.decoder.decode(tail.data, { stream: true });
  seen.set(term.id, { seq: tail.end_seq, carry: text.slice(-2048), decoder: at.decoder });
  // Once an address is found it holds for the run: a later URL is usually
  // a request the server logged, not where it moved to.
  const printed = findLocalUrl(text);
  const url = getState().runUrls[term.id] ?? (printed && whereOpened(printed, term.id));
  if (url && getState().runUrls[term.id] !== url) {
    setState((s) => ({ runUrls: { ...s.runUrls, [term.id]: url } }));
  }
}

/** Mount once: watches the selected project's live run terminals. */
export function useRunWatch() {
  useEffect(() => {
    const t = setInterval(() => {
      if (document.hidden) return;
      const s = getState();
      const trees = s.selectedProject ? projectWorktrees(s, s.selectedProject) : [];
      for (const wt of trees) {
        const term = runTerminal(s, wt.id);
        if (!term) continue;
        if (term.alive) void watch(term);
        // Stopped: it isn't served anywhere now.
        else forget(term.id);
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, []);
}

// ---- where an agent's own server is (serving.ts) ----

const SERVING_POLL_MS = 3_000;
/** The first read goes back further: the address may have scrolled by
 *  before the app opened. */
const FIRST_BYTES = 262_144;
const NEXT_BYTES = 65_536;

/** Per agent: the ring position last read, and the end of what came before
 *  it, since an address can straddle two reads. */
const agentSeen = new Map<string, { seq: number; carry: string; decoder: TextDecoder }>();
const agentBusy = new Set<string>();
/** Per agent: the addresses it has printed, newest last (serving.ts `served`
 *  chooses which to show). */
const agentFound = new Map<string, string[]>();

async function readAgent(a: Agent) {
  const at = agentSeen.get(a.id);
  const tail = await tailOutput({ Agent: a.id }, at ? NEXT_BYTES : FIRST_BYTES, at?.seq ?? null);
  if (!tail) return;
  const decoder = at?.decoder ?? new TextDecoder();
  const text = (at?.carry ?? "") + decoder.decode(tail.data, { stream: true });
  agentSeen.set(a.id, { seq: tail.end_seq, carry: text.slice(-512), decoder });
  const found = localUrls(text).map((u) => whereOpened(u, a.id));
  if (found.length) agentFound.set(a.id, remember(agentFound.get(a.id) ?? [], found));
}

/** Which of `ports` something on this Mac is listening on. */
async function listening(ports: number[]): Promise<Set<number>> {
  if (!ports.length) return new Set();
  // The browser preview has nothing to ask: its demo addresses count as up.
  if (isPreview()) return new Set(ports);
  return new Set(await invoke<number[]>("local_ports_open", { ports }).catch(() => []));
}

/** Ask each machine about its ports: this Mac by connecting, another over
 *  its connection. Another's answers go in the store too, so its run line
 *  can say when this Mac can't reach a server there. */
async function checkPorts(want: Map<string | null, number[]>): Promise<Map<string | null, Set<number>>> {
  const up = new Map<string | null, Set<number>>();
  const reach: Record<string, Record<number, PortReach>> = {};
  await Promise.all(
    [...want].map(async ([machine, ports]) => {
      if (!machine) return void up.set(null, await listening(ports));
      // Unreachable, or a serve from before `ports_reach`: nothing is up.
      const answer = await portsReachOn(machine, ports).catch(() => [] as PortReach[]);
      reach[machine] = Object.fromEntries(answer.map((r) => [r.port, r]));
      up.set(machine, new Set(answer.filter((r) => r.open).map((r) => r.port)));
    }),
  );
  if (JSON.stringify(reach) !== JSON.stringify(getState().machinePorts)) setState({ machinePorts: reach });
  return up;
}

/** A check under way: a slow machine's answer isn't asked for again on top. */
let checking = false;

/** Choose what each agent shows, checking every address it printed in one
 *  call per machine. */
async function checkServed() {
  if (checking) return;
  checking = true;
  try {
    await chooseServed();
  } finally {
    checking = false;
  }
}

async function chooseServed() {
  const s = getState();
  // pc's live run terminals too, for whether this Mac can reach them.
  const runs = Object.entries(s.runUrls).filter(([id]) => s.machineOf[id] && s.terminals[id]?.alive);
  const want = portsByMachine([...agentFound, ...runs.map(([id, url]): [string, string[]] => [id, [url]])], s.machineOf);
  const up = await checkPorts(want);
  const now = getState().agentUrls;
  const next: Record<string, AgentUrl[]> = {};
  let changed = false;
  for (const [id, urls] of agentFound) {
    const shown = served(urls, up.get(getState().machineOf[id] ?? null) ?? new Set(), now[id]);
    if (shown.length) next[id] = sameServed(shown, now[id]) ? now[id] : shown;
    changed ||= next[id] !== now[id];
  }
  changed ||= Object.keys(now).some((id) => !agentFound.has(id));
  if (changed) setState({ agentUrls: next });
}

/** Mount once: reads the selected project's agents' output for addresses,
 *  and checks the ones found are still served. */
export function useServingWatch() {
  useEffect(() => {
    const tick = () => {
      if (document.hidden) return;
      const s = getState();
      const trees = new Set(s.selectedProject ? projectWorktrees(s, s.selectedProject).map((w) => w.id) : []);
      const watched = Object.values(s.agents).filter((a) => trees.has(a.worktree_id) && a.alive && !a.archived);
      for (const a of watched) {
        if (agentBusy.has(a.id)) continue;
        agentBusy.add(a.id);
        void readAgent(a).finally(() => agentBusy.delete(a.id));
      }
      // Gone or archived agents are forgotten, so their address doesn't linger.
      for (const id of agentFound.keys()) {
        if (s.agents[id] && !s.agents[id].archived) continue;
        agentSeen.delete(id);
        agentFound.delete(id);
      }
      void checkServed();
    };
    tick();
    const t = setInterval(tick, SERVING_POLL_MS);
    return () => clearInterval(t);
  }, []);
}

/** The prompt that has an agent work out and record the start command. */
export const SETUP_RUN_PROMPT =
  'Work out how to start this project\'s local dev server: look at package.json scripts, a Makefile, docker-compose, the README, and so on. Write the command as "run" in a .nebula.json at the repository root, for example {"run": "npm run dev"}, keeping any other keys the file already has. Don\'t start the server yourself. If there is nothing to serve, say so instead of writing the file.';
