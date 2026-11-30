import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { byId, fromDaemon, getState, setState, withoutProject, withoutWorktree } from "./store";
import { onStatusChanged, updateBadge } from "./notify";
import type {
  Agent,
  AgentPreset,
  EntityId,
  LinkState,
  PtyChunk,
  ServerEvent,
  SessionRef,
} from "./types";
import { sessionKey } from "./types";
import { forgetKeys, noteKeys } from "./typed";
import type { CardSources } from "./cards";
import { disconnectedAgents, withSessionStatus } from "./sessionStatus";

// ---- requests ----

let nextReqId = 1;
/** Long enough for a slow `git worktree add`, short enough to notice a hung daemon. */
const REQUEST_TIMEOUT_MS = 60_000;
const pending = new Map<
  number,
  { resolve: (created: EntityId | null) => void; reject: (e: Error) => void }
>();

/** Set in the browser preview, where there is no Tauri backend. */
let mockSend:
  | ((variant: string, body?: Record<string, unknown>) => EntityId | { error: string } | null | void)
  | null = null;

const PREVIEW = !("__TAURI_INTERNALS__" in window);

/** The browser preview (`npm run dev` outside Tauri), with demo data. */
export function isPreview(): boolean {
  return PREVIEW;
}

const statusListeners = new Set<(agent: Agent, from: Agent["status"]) => void>();

const filesListeners = new Set<(paths: string[], agent: string) => void>();

/** Called when an agent shows files with `nebula open` (preview.ts). */
export function onFilesOpened(fn: (paths: string[], agent: string) => void): () => void {
  filesListeners.add(fn);
  return () => filesListeners.delete(fn);
}

/** Called on every agent status change, after the store has it. */
export function onAgentStatus(fn: (agent: Agent, from: Agent["status"]) => void): () => void {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

/** Announce a status change the app made itself (limits.ts), as one from
 *  the daemon is. */
export function statusChanged(agent: Agent, from: Agent["status"]) {
  // A question's menu takes keys that aren't the prompt line's.
  if (agent.status === "needs_feedback" || from === "needs_feedback") forgetKeys(agent.id);
  onStatusChanged(agent, from);
  statusListeners.forEach((fn) => fn(agent, from));
}

/** Fire-and-forget request, e.g. `send("Detach", { session })`. */
export function send(variant: string, body?: Record<string, unknown>): Promise<void> {
  if (variant === "Attach" || variant === "Detach") {
    const key = sessionKey(body?.session as SessionRef);
    const n = (attached.get(key) ?? 0) + (variant === "Attach" ? 1 : -1);
    if (n > 0) attached.set(key, n);
    else attached.delete(key);
    // Another holder still has it attached: letting go now would leave
    // that one's pane (or a wake in progress) blank.
    if (n > 0 && variant === "Detach") return Promise.resolve();
  }
  if (mockSend) {
    const created = mockSend(variant, body) ?? null;
    if (body && "req_id" in body) {
      const id = body.req_id as number;
      setTimeout(() => {
        tails.get(id)?.(created as unknown as Tail);
        tails.delete(id);
        // The preview's daemon refuses a request by answering { error }.
        if (created && "error" in created) pending.get(id)?.reject(new Error(String(created.error)));
        else pending.get(id)?.resolve(created);
        pending.delete(id);
      });
    }
    return Promise.resolve();
  }
  const request = body === undefined ? variant : { [variant]: body };
  // Attach, Detach and Resize must reach the daemon in the order they were
  // made — a Detach from one pane overtaking the next pane's Attach of the
  // same session would leave it blank — and separate invokes don't promise
  // that. So they queue behind one another; everything else goes at once.
  if (ORDERED.has(variant)) {
    const next = ordered.then(() => invoke<void>("send", { request }));
    ordered = next.catch(() => {});
    return next;
  }
  return invoke("send", { request });
}

const ORDERED = new Set(["Attach", "Detach", "Resize"]);
/** How many holders (panes, a wake) have each session attached, by
 *  sessionKey: the daemon keeps one attachment per session per connection,
 *  so a Detach goes only when the last of them lets go. */
const attached = new Map<string, number>();

/** Whether anything in this app has `session` attached. */
export function isAttached(session: SessionRef): boolean {
  return attached.has(sessionKey(session));
}
let ordered: Promise<void> = Promise.resolve();

/** An RPC-style request: resolves with the Ack's created id, rejects with the
 *  daemon's Error message. */
export function request(
  variant: string,
  body: Record<string, unknown>,
): Promise<EntityId | null> {
  const req_id = nextReqId++;
  return new Promise((resolve, reject) => {
    // A daemon that never answers would leave the caller waiting forever.
    const timer = setTimeout(() => {
      if (!pending.delete(req_id)) return;
      reject(new Error("The daemon didn't answer in time. It may still be working, so check the task list before trying again."));
    }, REQUEST_TIMEOUT_MS);
    pending.set(req_id, {
      resolve: (created) => {
        clearTimeout(timer);
        resolve(created);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    send(variant, { ...body, req_id }).catch((e) => {
      clearTimeout(timer);
      pending.delete(req_id);
      reject(new Error(String(e)));
    });
  });
}

export type Tail = { end_seq: number; data: Uint8Array } | null;
const tails = new Map<number, (tail: Tail) => void>();

/** The end of a live session's output, without attaching to it: at most
 *  `maxBytes`, and nothing when the ring hasn't grown past `afterSeq`.
 *  Resolves null for a session with no live PTY, or no answer in 5s. */
export function tailOutput(session: SessionRef, maxBytes: number, afterSeq: number | null): Promise<Tail> {
  const req_id = nextReqId++;
  return new Promise((resolve) => {
    tails.set(req_id, resolve);
    const drop = () => {
      if (tails.delete(req_id)) resolve(null);
    };
    send("TailOutput", { req_id, session, max_bytes: maxBytes, after_seq: afterSeq }).catch(drop);
    setTimeout(drop, 5_000);
  });
}

/** Listeners on every PTY chunk and every input sent, whichever session
 *  (programStatusWatch.ts reads them for OSC 7501 and interrupts). */
type PtyTap = (chunk: PtyChunk, bytes: Uint8Array) => void;
const ptyTaps = new Set<PtyTap>();
const inputTaps = new Set<(session: SessionRef, data: string) => void>();
export function onAnyPty(tap: PtyTap): () => void {
  ptyTaps.add(tap);
  return () => ptyTaps.delete(tap);
}
const exitTaps = new Set<(session: SessionRef, code: number | null) => void>();
/** Every session that exits, whichever (workerReportRunner.ts). */
export function onAnySessionExit(tap: (session: SessionRef, code: number | null) => void): () => void {
  exitTaps.add(tap);
  return () => exitTaps.delete(tap);
}
export function onAnyInput(tap: (session: SessionRef, data: string) => void): () => void {
  inputTaps.add(tap);
  return () => inputTaps.delete(tap);
}

export function sendInput(session: SessionRef, data: string): Promise<void> {
  if ("Agent" in session) noteKeys(session.Agent, data);
  inputTaps.forEach((t) => t(session, data));
  if (mockSend) {
    mockSend("SendInput", { session, data });
    return Promise.resolve();
  }
  return invoke("send_input", { session, data });
}

export function readSettings(): Promise<Record<string, unknown>> {
  if (mockSend) return Promise.resolve({ codex_enabled: true, cursor_enabled: true });
  return invoke("read_settings");
}

export function readPresets(): Promise<AgentPreset[]> {
  if (mockSend) return Promise.resolve([]);
  return invoke("read_presets");
}

export interface FolderInfo {
  exists: boolean;
  /** Symlinks resolved when the folder exists. */
  path: string;
  inGitRepo: boolean;
}

export function inspectFolder(path: string): Promise<FolderInfo> {
  if (mockSend) return Promise.resolve({ exists: true, path, inGitRepo: false });
  return invoke("inspect_folder", { path });
}

/** The files a project card is drafted from (see cards.ts), read by the
 *  Rust side from the folder's root. */
export function readCardSources(path: string): Promise<CardSources> {
  if (mockSend) {
    return Promise.resolve({
      files: [
        { path: "CLAUDE.md", text: "# Notes\n\nA preview project: the files a card is drafted from in the real app.\n" },
        { path: ".claude/skills/apply/SKILL.md", text: "---\ndescription: Apply to a job posting\n---\n" },
      ],
      isGitRepo: !path.endsWith("/home"),
    });
  }
  return invoke("read_card_sources", { path });
}

/** Dispatch's router: the prompt (router.ts) to the user's agent CLI,
 *  headless, from the Rust side (router.rs); its reply as text. The preview
 *  has no CLI to run, so it answers with `previewReply` after a pause. */
export function runRouter(prompt: string, previewReply: () => string): Promise<string> {
  if (isPreview()) return new Promise((r) => setTimeout(() => r(previewReply()), 900));
  return invoke("route_list", { prompt });
}

/** The tagging prompt (tagging.ts) to the `tagCommand` CLI, the same way
 *  (router.rs); the preview answers with `previewReply`. */
export function runTagger(prompt: string, previewReply: () => string): Promise<string> {
  if (isPreview()) return new Promise((r) => setTimeout(() => r(previewReply()), 900));
  return invoke("tag_threads", { prompt });
}

/** The triage prompt (triage.ts) to the `triageCommand` CLI, the same way
 *  (router.rs); refused there unless `triageOn`. */
export function runTriage(prompt: string, previewReply: () => string): Promise<string> {
  if (isPreview()) return new Promise((r) => setTimeout(() => r(previewReply()), 900));
  return invoke("triage_threads", { prompt });
}

/** The check before "done" (review.ts, review.rs): a checkout's git state,
 *  its card's checks run there, and one read-only reviewer call there. The
 *  last two are refused unless `reviewOn`. The preview has no checkout, so
 *  its state never changes, its checks pass and `previewReply` reviews. */
export function reviewState(path: string): Promise<string> {
  if (isPreview()) return Promise.resolve(`preview|${path}`);
  return invoke("review_state", { path });
}

export function runChecks(path: string, checks: string[]): Promise<{ command: string; code: number | null; output: string }[]> {
  if (isPreview()) return new Promise((r) => setTimeout(() => r(checks.map((command) => ({ command, code: 0, output: "ok" }))), 600));
  return invoke("run_checks", { path, checks });
}

export function runReviewer(path: string, prompt: string, previewReply: () => string): Promise<string> {
  if (isPreview()) return new Promise((r) => setTimeout(() => r(previewReply()), 900));
  return invoke("review_task", { path, prompt });
}

/** The next-prompt suggestions prompt (nextprompts.ts) to the
 *  `suggestCommand` CLI, the same way (router.rs). */
export function runSuggester(prompt: string, previewReply: () => string): Promise<string> {
  if (isPreview()) return new Promise((r) => setTimeout(() => r(previewReply()), 900));
  return invoke("suggest_next", { prompt });
}

/** The native folder picker; null when cancelled. */
export async function pickFolder(defaultPath?: string, title = "Open a folder as a project"): Promise<string | null> {
  if (mockSend) return title.includes("Home") ? "/Users/dev/home" : "/Users/dev/code/new-idea";
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({ directory: true, defaultPath, title });
  return typeof picked === "string" ? picked : null;
}

/** Dev builds mirror key events to the app's stdout (`[webview] …`). */
export function debugLog(msg: string) {
  if (import.meta.env.DEV && !mockSend) void invoke("debug_log", { msg }).catch(() => {});
}

/** A nebula that holds the daemon lock but can't be reached: its socket is
 *  gone or refuses connections (stale.rs). */
export interface StaleDaemon {
  pid: number;
  /** Its child processes: the agent sessions a restart ends. */
  sessions: number;
}

/** Why the daemon didn't start (daemon.rs `StartError`). */
export type StartError = ({ kind: "stale" } & StaleDaemon) | { kind: "failed"; message: string };

const PREVIEW_STALE: StaleDaemon = { pid: 48213, sessions: 3 };

/** What went wrong starting nebula, whatever shape the error came in. */
export function startError(e: unknown): StartError {
  if (e && typeof e === "object" && "kind" in e) return e as StartError;
  return { kind: "failed", message: e instanceof Error ? e.message : String(e) };
}

/** Start the daemon and wait to see it stay up; rejects with a StartError. */
export function startDaemon(): Promise<void> {
  if (isPreview()) {
    if (PREVIEW_GATE === "stale") return Promise.reject({ kind: "stale", ...PREVIEW_STALE });
    if (PREVIEW_GATE === "broken") return Promise.reject({ kind: "failed", message: "bind /tmp/nebula-501/daemon.sock: Permission denied" });
    return Promise.resolve();
  }
  return invoke("start_daemon");
}

/** The out-of-reach daemon, if there is one. */
export function staleDaemon(): Promise<StaleDaemon | null> {
  if (isPreview()) return Promise.resolve(PREVIEW_GATE === "stale" ? PREVIEW_STALE : null);
  return invoke("stale_daemon");
}

/** Stop the out-of-reach daemon `pid` and start a fresh one. */
export function restartDaemon(pid: number): Promise<void> {
  if (isPreview()) return new Promise((r) => setTimeout(r, 1200));
  return invoke("restart_daemon", { pid });
}

export interface NebulaStatus {
  /** The nebula version this app is built for. */
  pinned: string;
  path: string | null;
  version: string | null;
}

/** The preview's stand-in for the startup screen's states: `?gate=missing`,
 *  `older`, `newer`, `incompatible`, `stopped`, `stale` or `broken` in the URL. */
export const PREVIEW_GATE = PREVIEW ? new URLSearchParams(location.search).get("gate") : null;

export function nebulaStatus(): Promise<NebulaStatus> {
  if (isPreview()) {
    const fakes: Record<string, string | null> = { missing: null, older: "0.44.0", newer: "0.46.0", incompatible: "0.50.0" };
    const version = PREVIEW_GATE && PREVIEW_GATE in fakes ? fakes[PREVIEW_GATE] : "0.45.0";
    return Promise.resolve({ pinned: "0.45.0", path: version ? "~/.local/bin/nebula" : null, version });
  }
  return invoke("nebula_status");
}

/** Install the nebula release this app is built for (nebula_setup.rs). */
export function installNebula(): Promise<NebulaStatus> {
  if (isPreview()) {
    return new Promise((r) => setTimeout(() => r({ pinned: "0.45.0", path: "~/.local/bin/nebula", version: "0.45.0" }), 1200));
  }
  return invoke("install_nebula");
}

// ---- PTY routing ----

type PtyHandler = (chunk: PtyChunk, bytes: Uint8Array) => void;
const ptyHandlers = new Map<string, PtyHandler>();
const exitHandlers = new Map<string, (code: number | null) => void>();

export function onPty(session: SessionRef, handler: PtyHandler): () => void {
  const key = sessionKey(session);
  ptyHandlers.set(key, handler);
  return () => {
    if (ptyHandlers.get(key) === handler) ptyHandlers.delete(key);
  };
}

export function onExit(session: SessionRef, handler: (code: number | null) => void) {
  const key = sessionKey(session);
  exitHandlers.set(key, handler);
  return () => {
    if (exitHandlers.get(key) === handler) exitHandlers.delete(key);
  };
}

function decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---- event handling ----

// Prompts answered from this app, by agent: since when it was waiting.
// nebula only hears a permission prompt was answered once the command it
// allowed ends or the next one starts, so a long command would leave the
// agent "waiting on you" all the while it runs.
const answered = new Map<string, number>();

/** You answered the prompt `a` is waiting on: it shows as working until
 *  the daemon has status news of its own. */
export function promptAnswered(a: Agent) {
  if (a.status !== "needs_feedback") return;
  answered.set(a.id, a.status_changed_at);
  setState((s) => (s.agents[a.id] ? { agents: { ...s.agents, [a.id]: { ...s.agents[a.id], status: "running" } } } : {}));
}

/** An agent row from the daemon, kept waiting on you while limits.ts holds
 *  it at a usage limit, finished while stallWatch.ts holds it stopped at
 *  its prompt, or working once you've answered its prompt: until
 *  the daemon has status news of its own. */
function held(a: Agent): Agent {
  a = withSessionStatus(a);
  const since = answered.get(a.id);
  if (since !== undefined) {
    if (a.status === "needs_feedback" && a.status_changed_at === since) a = { ...a, status: "running" };
    else answered.delete(a.id);
  }
  const o = getState().overrides[a.id];
  if (o) {
    if (a.status === o.from && a.status_changed_at === o.since) a = { ...a, status: o.status };
    else
      setState((s) => {
        const overrides = { ...s.overrides };
        delete overrides[a.id];
        return { overrides };
      });
  }
  const stall = getState().stalls[a.id];
  if (stall) {
    if (a.status === "running" && a.status_changed_at === stall.since) return { ...a, status: "finished" };
    setState((s) => {
      const stalls = { ...s.stalls };
      delete stalls[a.id];
      return { stalls };
    });
  }
  const hit = getState().limits[a.id];
  if (!hit) return a;
  if (a.status === "running" && a.status_changed_at === hit.since) return { ...a, status: "needs_feedback" };
  setState((s) => {
    const limits = { ...s.limits };
    delete limits[a.id];
    return { limits };
  });
  return a;
}

function handle(event: ServerEvent) {
  if ("Snapshot" in event) {
    const s = event.Snapshot;
    const agents = s.agents.map(held);
    setState((prev) => {
      const sel = prev.selectedSession;
      const sessionLives =
        sel && ("Agent" in sel ? agents.some((a) => a.id === sel.Agent) : s.terminals.some((t) => t.id === sel.Terminal));
      return {
        loaded: true,
        snapshots: prev.snapshots + 1,
        projects: byId(fromDaemon(s.projects)),
        worktrees: byId(s.worktrees),
        agents: byId(agents),
        terminals: byId(s.terminals),
        selectedProject:
          prev.selectedProject && s.projects.some((p) => p.id === prev.selectedProject)
            ? prev.selectedProject
            : (s.projects[0]?.id ?? null),
        // A session the daemon no longer has would leave the terminal pane attached to nothing.
        selectedSession: sessionLives ? sel : null,
      };
    });
    updateBadge();
    debugLog(
      `snapshot: ${s.projects.length} projects, ${s.worktrees.length} worktrees, ${s.agents.length} agents`,
    );
  } else if ("Ack" in event) {
    const { req_id, created } = event.Ack;
    pending.get(req_id)?.resolve(created);
    pending.delete(req_id);
  } else if ("Error" in event) {
    const { req_id, message } = event.Error;
    if (req_id != null && pending.has(req_id)) {
      pending.get(req_id)!.reject(new Error(message));
      pending.delete(req_id);
    } else {
      console.warn("[nebula]", message);
    }
  } else if ("FilesOpened" in event) {
    const { agent, paths } = event.FilesOpened;
    filesListeners.forEach((l) => l(paths, agent));
  } else if ("EntityUpserted" in event) {
    const e = event.EntityUpserted.entity;
    if ("Project" in e) {
      const [p] = fromDaemon([e.Project]);
      setState((s) => ({ projects: { ...s.projects, [p.id]: p } }));
    }
    else if ("Worktree" in e)
      setState((s) => ({ worktrees: { ...s.worktrees, [e.Worktree.id]: e.Worktree } }));
    else if ("Agent" in e) {
      const prev = getState().agents[e.Agent.id];
      const next = held(e.Agent);
      setState((s) => ({ agents: { ...s.agents, [next.id]: next } }));
      if (prev && prev.status !== next.status) statusChanged(next, prev.status);
    } else if ("Terminal" in e)
      setState((s) => ({ terminals: { ...s.terminals, [e.Terminal.id]: e.Terminal } }));
  } else if ("EntityRemoved" in event) {
    const id = event.EntityRemoved.id;
    const drop = <T,>(rows: Record<string, T>, key: string) => {
      const next = { ...rows };
      delete next[key];
      return next;
    };
    if ("Project" in id) setState((s) => withoutProject(s, id.Project));
    else if ("Worktree" in id) setState((s) => withoutWorktree(s, id.Worktree));
    else if ("Agent" in id)
      setState((s) => ({
        agents: drop(s.agents, id.Agent),
        selectedSession: s.selectedSession && "Agent" in s.selectedSession && s.selectedSession.Agent === id.Agent ? null : s.selectedSession,
      }));
    else if ("Terminal" in id)
      setState((s) => ({
        terminals: drop(s.terminals, id.Terminal),
        selectedSession:
          s.selectedSession && "Terminal" in s.selectedSession && s.selectedSession.Terminal === id.Terminal ? null : s.selectedSession,
      }));
  } else if ("StatusChanged" in event) {
    const { agent: id, status, changed_at, unseen } = event.StatusChanged;
    const prev = getState().agents[id];
    if (!prev) return;
    const next = held({ ...prev, status, status_changed_at: changed_at, unseen });
    setState((s) => ({ agents: { ...s.agents, [id]: next } }));
    if (prev.status !== next.status) statusChanged(next, prev.status);
    debugLog(`status: ${next.name} ${prev.status} -> ${status}`);
  } else if ("OutputTail" in event) {
    const { req_id, tail } = event.OutputTail;
    tails.get(req_id)?.(tail && { end_seq: tail.end_seq, data: decode(tail.data) });
    tails.delete(req_id);
  } else if ("SessionExited" in event) {
    const { session, exit_code } = event.SessionExited;
    if ("Agent" in session) forgetKeys(session.Agent);
    exitHandlers.get(sessionKey(session))?.(exit_code);
    exitTaps.forEach((t) => t(session, exit_code));
  }
}

// ---- lifecycle ----

let started = false;
let retry: ReturnType<typeof setTimeout> | null = null;

function setLink(link: LinkState) {
  setState((s) => ({
    link,
    ...(link.state === "disconnected" ? { agents: disconnectedAgents(s.agents) } : {}),
  }));
  if (link.state === "disconnected") updateBadge();
}

async function tryConnect() {
  retry = null;
  try {
    await invoke<number>("connect");
    setState((s) => ({ epoch: s.epoch + 1 }));
  } catch (e) {
    const reason = String(e);
    // The window reloaded (the error screen's Reload, or a dev reload) while
    // the app stayed connected: start over on a new connection to get the
    // projects again.
    if (reason === "already connected") {
      if (!getState().loaded) {
        await invoke<number>("connect", { replace: true }).then(
          () => setState((s) => ({ epoch: s.epoch + 1 })),
          (e2) => {
            setLink({ state: "disconnected", reason: String(e2) });
            scheduleRetry();
          },
        );
      }
      return;
    }
    setLink({ state: "disconnected", reason });
    scheduleRetry();
  }
}

function scheduleRetry() {
  if (!retry) retry = setTimeout(tryConnect, 3000);
}

/** Wire the event listeners once and connect, reconnecting on loss. */
export async function start() {
  if (started) return;
  started = true;
  if (PREVIEW) {
    const { startMock } = await import("./mock");
    mockSend = startMock(ptyHandlers);
    // Show the startup screen in one of its states instead of the demo.
    if (PREVIEW_GATE) {
      const reason =
        PREVIEW_GATE === "incompatible"
          ? "The daemon speaks protocol v50, this app v44. Update whichever of the two is older."
          : "No nebula daemon is listening.";
      setState({ loaded: false, link: { state: "disconnected", reason } });
    }
    return;
  }
  await listen<ServerEvent>("nebula://event", (e) => handle(e.payload));
  await listen<PtyChunk>("nebula://pty", (e) => {
    const handler = ptyHandlers.get(sessionKey(e.payload.session));
    const bytes = decode(e.payload.data);
    // Taps first: an OSC 7501 probe is answered before the terminal answers
    // the query that follows it.
    ptyTaps.forEach((t) => t(e.payload, bytes));
    handler?.(e.payload, bytes);
  });
  await listen<LinkState>("nebula://link", (e) => {
    setLink(e.payload);
    if (e.payload.state === "disconnected") {
      for (const p of pending.values()) p.reject(new Error(e.payload.reason));
      pending.clear();
      scheduleRetry();
    }
  });
  await tryConnect();
}

export function reconnectNow() {
  if (retry) clearTimeout(retry);
  void tryConnect();
}
