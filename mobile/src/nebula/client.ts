// The daemon, through the hub: the socket's events into the store, nebula
// requests with their Ack or Error, terminal input and output, and the
// thread transcript and screen reads the thread view uses. The same calls
// the desktop's src/nebula/client.ts makes over Tauri's invoke.
import { Platform } from "react-native";
import { HubSocket, type WsFactory } from "@/api/socket";
import { authHeaders, hello, socketFor } from "@/api/api";
import { updateHost, type Host } from "@/api/hosts";
import { hostsChanged } from "./boot";
import type { Agent, EntityId, LinkState, PtyChunk, ServerEvent, SessionRef } from "@shared/nebula/types";
import { sessionKey } from "@shared/nebula/types";
import type { Transcript } from "@shared/nebula/transcript";
import { EMPTY, reduce, withLink } from "./reducer";
import { getApp, setApp } from "./store";
import { readRoster, readTopLead } from "./leads";
import { decodeBase64 } from "@/lib/base64";

/** Long enough for a slow `git worktree add`, short enough to notice a hung daemon. */
const REQUEST_TIMEOUT_MS = 60_000;

let socket: HubSocket | null = null;
let offs: (() => void)[] = [];
let nextReqId = 1;
const pending = new Map<number, { resolve: (c: EntityId | null) => void; reject: (e: Error) => void }>();
const tails = new Map<number, (t: Tail) => void>();
const ptyHandlers = new Map<string, (chunk: PtyChunk) => void>();
const exitHandlers = new Map<string, (code: number | null) => void>();

export const openWs: WsFactory = (url, headers) =>
  // React Native's WebSocket takes headers as a third argument; a browser's
  // takes none (the dev-only same-origin host has none to send).
  Platform.OS === "web"
    ? (new WebSocket(url) as never)
    : (new (WebSocket as unknown as new (u: string, p: string[] | null, o: { headers: Record<string, string> }) => WebSocket)(url, null, {
        headers,
      }) as never);

/** Connect to `host`, dropping any other. */
export function connectTo(host: Host) {
  disconnect();
  setApp({ host, world: EMPTY, socket: "connecting", reason: "", hello: null });
  const s = new HubSocket(socketFor(host), authHeaders(host), openWs);
  socket = s;
  offs = [
    s.on("nebula://event", (p) => handle(p as ServerEvent)),
    s.on("nebula://pty", (p) => {
      const chunk = p as PtyChunk;
      ptyHandlers.get(sessionKey(chunk.session))?.(chunk);
    }),
    s.on("nebula://link", (p) => {
      const link = p as LinkState;
      setApp((a) => ({ world: withLink(a.world, link), reason: link.state === "disconnected" ? link.reason : a.reason }));
      if (link.state === "disconnected") failPending(link.reason);
    }),
    s.onState((st, reason) => {
      setApp((a) => ({
        socket: st,
        reason: st === "up" ? "" : (reason ?? a.reason),
        downSince: st === "up" ? null : (a.downSince ?? Date.now()),
      }));
      if (st === "down" || st === "revoked") {
        // The daemon link went with the socket, as the web app's socket.ts says.
        const why = reason ?? "Lost the connection.";
        setApp((a) => ({ world: withLink(a.world, { state: "disconnected", reason: why }) }));
        failPending(why);
      }
      if (st === "up") {
        void openDaemon(false);
        void hello(host).then(
          (h) => {
            if (getApp().host?.id !== host.id) return;
            setApp({ hello: h });
            // The dev-only host has no name of its own: the server's. Every
            // host learns the machine's name its notifications carry.
            if (host.sameOrigin && host.name !== h.name) void updateHost(host.id, { name: h.name, machine: h.name }).then(hostsChanged);
            else if (host.machine !== h.name) void updateHost(host.id, { machine: h.name }).then(hostsChanged);
          },
          () => {},
        );
      }
    }),
  ];
  s.start();
}

export function disconnect() {
  offs.forEach((f) => f());
  offs = [];
  socket?.stop();
  socket = null;
  failPending("Closed.");
}

/** Try the hub now (the offline bar's tap, the app back in front). */
export const retryNow = () => socket?.retryNow();

function failPending(reason: string) {
  for (const p of pending.values()) p.reject(new Error(reason));
  pending.clear();
}

/** Open (or, `replace`, reopen for a fresh Snapshot) this socket's daemon
 *  connection. */
async function openDaemon(replace: boolean) {
  try {
    await invoke<number>("connect", replace ? { replace: true } : {});
    void loadPrefs();
  } catch (e) {
    const reason = errText(e);
    if (reason === "already connected") return openDaemon(true);
    setApp((a) => ({ world: withLink(a.world, { state: "disconnected", reason }), reason }));
  }
}

/** Pull to refresh: a fresh Snapshot, or the hub now when it's away. */
export async function refresh(): Promise<void> {
  if (getApp().socket !== "up") return void retryNow();
  await openDaemon(true);
}

/** The desktop's priorities, so the phone orders as the Mac does, and its
 *  leads (S77), so their threads show as their projects' chats. */
async function loadPrefs() {
  const [prefs, roster] = await Promise.all([
    invoke<Record<string, unknown>>("read_desktop_prefs").catch(() => null),
    invoke<unknown>("lead_roster").catch(() => null),
  ]);
  if (!prefs) return;
  setApp({
    prefs: {
      taskPriorities: (prefs.taskPriorities as Record<string, string>) ?? undefined,
      projectPriorities: (prefs.projectPriorities as Record<string, string>) ?? undefined,
      quickCommands: prefs.quickCommands,
      topLead: readTopLead(prefs.topLead),
      leadRoster: readRoster(roster),
    },
  });
}

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!socket) return Promise.reject(new Error("Not connected to a machine."));
  return socket.invoke<T>(cmd, args);
}

function handle(event: ServerEvent) {
  if ("Ack" in event) {
    const { req_id, created } = event.Ack;
    pending.get(req_id)?.resolve(created);
    pending.delete(req_id);
    return;
  }
  if ("Error" in event) {
    const { req_id, message } = event.Error;
    if (req_id != null && pending.has(req_id)) {
      pending.get(req_id)!.reject(new Error(message));
      pending.delete(req_id);
    }
    return;
  }
  if ("OutputTail" in event) {
    const { req_id, tail } = event.OutputTail;
    tails.get(req_id)?.(tail && { end_seq: tail.end_seq, data: decodeBase64(tail.data) });
    tails.delete(req_id);
    return;
  }
  if ("SessionExited" in event) exitHandlers.get(sessionKey(event.SessionExited.session))?.(event.SessionExited.exit_code);
  setApp((a) => {
    const world = reduce(a.world, event);
    // A Snapshot means the daemon is there.
    if (world === a.world) return {};
    const connected = "Snapshot" in event && world.link.state !== "connected";
    return { world: connected ? { ...world, link: { state: "connected", daemonPid: 0 } } : world };
  });
}

/** Fire-and-forget nebula request: `send("Detach", { session })`. */
export function send(variant: string, body?: Record<string, unknown>): Promise<void> {
  const request = body === undefined ? variant : { [variant]: body };
  return invoke("send", { request });
}

/** A nebula request answered by Ack (its created id) or Error. */
export function request(variant: string, body: Record<string, unknown>): Promise<EntityId | null> {
  const req_id = nextReqId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (pending.delete(req_id)) reject(new Error("The daemon didn't answer in time. It may still be working."));
    }, REQUEST_TIMEOUT_MS);
    pending.set(req_id, {
      resolve: (c) => (clearTimeout(timer), resolve(c)),
      reject: (e) => (clearTimeout(timer), reject(e)),
    });
    send(variant, { ...body, req_id }).catch((e) => {
      clearTimeout(timer);
      pending.delete(req_id);
      reject(new Error(errText(e)));
    });
  });
}

export function sendInput(session: SessionRef, data: string): Promise<void> {
  return invoke("send_input", { session, data });
}

export type Tail = { end_seq: number; data: Uint8Array } | null;

/** The end of a live session's output without attaching to it; null when it
 *  has no live terminal, or no answer in 5 s. */
export function tailOutput(session: SessionRef, maxBytes: number): Promise<Tail> {
  const req_id = nextReqId++;
  return new Promise((resolve) => {
    tails.set(req_id, resolve);
    const drop = () => {
      if (tails.delete(req_id)) resolve(null);
    };
    send("TailOutput", { req_id, session, max_bytes: maxBytes, after_seq: null }).catch(drop);
    setTimeout(drop, 5_000);
  });
}

export function onPty(session: SessionRef, fn: (chunk: PtyChunk) => void): () => void {
  const key = sessionKey(session);
  ptyHandlers.set(key, fn);
  return () => {
    if (ptyHandlers.get(key) === fn) ptyHandlers.delete(key);
  };
}

export function onExit(session: SessionRef, fn: (code: number | null) => void): () => void {
  const key = sessionKey(session);
  exitHandlers.set(key, fn);
  return () => {
    if (exitHandlers.get(key) === fn) exitHandlers.delete(key);
  };
}

/** The thread as a conversation (transcript.rs), from entry `from` on. */
export function readTranscript(agent: Agent, from: number | null): Promise<Transcript | null> {
  if (!agent.session_id) return Promise.resolve(null);
  return invoke<Transcript | null>("thread_transcript", { session: agent.session_id, from, kind: agent.kind });
}

/** How many holders (the terminal, a wake) have each session attached: the
 *  daemon keeps one attachment per connection, so Detach goes only when the
 *  last lets go. Attach, Detach and Resize go in order, one after another. */
const attached = new Map<string, number>();
let ordered: Promise<void> = Promise.resolve();

function inOrder(variant: string, body: Record<string, unknown>): Promise<void> {
  const next = ordered.then(() => send(variant, body));
  ordered = next.catch(() => {});
  return next;
}

export function attach(session: SessionRef, size: { cols: number; rows: number }): Promise<void> {
  const key = sessionKey(session);
  attached.set(key, (attached.get(key) ?? 0) + 1);
  return inOrder("Attach", { session, from_seq: null, ...size });
}

export function detach(session: SessionRef): Promise<void> {
  const key = sessionKey(session);
  const n = (attached.get(key) ?? 1) - 1;
  if (n > 0) {
    attached.set(key, n);
    return Promise.resolve();
  }
  attached.delete(key);
  return inOrder("Detach", { session });
}

export const resize = (session: SessionRef, size: { cols: number; rows: number }) => inOrder("Resize", { session, ...size });
