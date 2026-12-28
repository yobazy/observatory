// One paired machine's daemon, through its socket (S75: one per machine,
// where client.ts had one for "the current machine"): nebula requests with
// their Ack or Error, terminal input and output, the thread transcript and
// screen reads, and attach counts. The desktop's src/nebula/client.ts makes
// the same calls over Tauri's invoke. Free of React Native, so the tests
// drive it with a fake socket.
import type { Agent, EntityId, LinkState, PtyChunk, ServerEvent, SessionRef } from "@shared/nebula/types";
import { sessionKey } from "@shared/nebula/types";
import type { Transcript } from "@shared/nebula/transcript";
import type { FleetSocket } from "@shared/hub/fleet";
import { NoAnswer } from "@shared/hub/socket";
import { decodeBase64 } from "@/lib/base64";
import { track } from "@/metrics/track";
import { noteShown } from "./shownFiles";
import { noteRefusal } from "./olderServer";

/** Long enough for a slow `git worktree add`, short enough to notice a hung daemon. */
const REQUEST_TIMEOUT_MS = 60_000;

/** `cols` and `rows`: the PTY's size, missing from an older server. */
export type Tail = { cols?: number; rows?: number; end_seq: number; data: Uint8Array } | null;

/** The app's own slip, not something a machine said: its words are for a log. */
const SLIP = /^(cannot read propert|cannot convert|undefined is not|null is not|json parse error|unexpected token|.{1,80} is not (a function|an object|iterable))/i;

/** What went wrong, in words to show. */
export const errText = (e: unknown): string => {
  const said = e instanceof Error ? e.message : String(e);
  if (!SLIP.test(said)) return said;
  console.warn(said);
  return "Something went wrong. Try again";
};

type InputTap = (hostId: string, session: SessionRef, data: string) => void;
const inputTaps = new Set<InputTap>();

/** Hear every key and line sent to any machine's sessions (the metrics'
 *  answers, S79). */
export function onAnyHostInput(tap: InputTap): () => void {
  inputTaps.add(tap);
  return () => inputTaps.delete(tap);
}

export class HostClient {
  readonly hostId: string;
  private sock: () => FleetSocket | null;
  private nextReqId = 1;
  private pending = new Map<number, { resolve: (c: EntityId | null) => void; reject: (e: Error) => void }>();
  private tails = new Map<number, (t: Tail) => void>();
  private ptyHandlers = new Map<string, (chunk: PtyChunk) => void>();
  private exitHandlers = new Map<string, (code: number | null) => void>();
  /** How many holders (the terminal, a wake) have each session attached:
   *  the daemon keeps one attachment per connection, so Detach goes only
   *  when the last lets go. */
  private attached = new Map<string, number>();
  private ordered: Promise<void> = Promise.resolve();

  constructor(hostId: string, sock: () => FleetSocket | null) {
    this.hostId = hostId;
    this.sock = sock;
  }

  /** Listen on a socket of this machine's (the fleet calls it for each one
   *  it makes); returns the unwiring. `onSnapshot` hears each fresh world. */
  wire(s: FleetSocket, onSnapshot?: () => void): () => void {
    const offs = [
      s.on("nebula://event", (p) => this.handle(p as ServerEvent, onSnapshot)),
      s.on("nebula://pty", (p) => {
        const chunk = p as PtyChunk;
        this.ptyHandlers.get(sessionKey(chunk.session))?.(chunk);
      }),
      s.on("nebula://link", (p) => {
        const link = p as LinkState;
        if (link.state === "disconnected") this.failPending(link.reason);
      }),
      s.onState((st, reason) => {
        if (st === "down" || st === "revoked") {
          this.failPending(reason ?? "Lost the connection.");
          // The daemon dropped this connection's attachments with it.
          this.attached.clear();
        }
      }),
    ];
    return () => offs.forEach((f) => f());
  }

  invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
    const s = this.sock();
    if (!s) return Promise.reject(new Error("That machine isn't paired any more."));
    return s.invoke<T>(cmd, args).catch((e: unknown) => {
      // A command an older Observatory doesn't have (olderServer.ts).
      noteRefusal(this.hostId, errText(e));
      throw e;
    });
  }

  /** Fire-and-forget nebula request: `send("Detach", { session })`. */
  send(variant: string, body?: Record<string, unknown>): Promise<void> {
    const request = body === undefined ? variant : { [variant]: body };
    return this.invoke("send", { request });
  }

  /** A nebula request answered by Ack (its created id) or Error. */
  request(variant: string, body: Record<string, unknown>): Promise<EntityId | null> {
    const asked = this.ask(variant, body);
    // Adding a project, from any screen, for the metrics (S79).
    if (variant === "AddProject") {
      const note = (ok: boolean) => track("action", "project.add", { ok, kind: body.create_missing ? "new" : "folder" }, this.hostId);
      asked.then(() => note(true), () => note(false));
    }
    return asked;
  }

  private ask(variant: string, body: Record<string, unknown>): Promise<EntityId | null> {
    const req_id = this.nextReqId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(req_id)) reject(new NoAnswer("The daemon didn't answer in time. It may still be working."));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(req_id, {
        resolve: (c) => (clearTimeout(timer), resolve(c)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
      this.send(variant, { ...body, req_id }).catch((e) => {
        clearTimeout(timer);
        this.pending.delete(req_id);
        reject(e instanceof NoAnswer ? e : new Error(errText(e)));
      });
    });
  }

  sendInput(session: SessionRef, data: string): Promise<void> {
    inputTaps.forEach((t) => t(this.hostId, session, data));
    return this.invoke("send_input", { session, data });
  }

  /** The end of a live session's output without attaching to it; null when
   *  it has no live terminal. No answer in 5 s is an error: the machine's,
   *  not the thread's. */
  tailOutput(session: SessionRef, maxBytes: number): Promise<Tail> {
    const req_id = this.nextReqId++;
    return new Promise((resolve, reject) => {
      this.tails.set(req_id, resolve);
      const drop = () => {
        if (this.tails.delete(req_id)) reject(new Error("Its machine didn't answer"));
      };
      this.send("TailOutput", { req_id, session, max_bytes: maxBytes, after_seq: null }).catch(drop);
      setTimeout(drop, 5_000);
    });
  }

  onPty(session: SessionRef, fn: (chunk: PtyChunk) => void): () => void {
    const key = sessionKey(session);
    this.ptyHandlers.set(key, fn);
    return () => {
      if (this.ptyHandlers.get(key) === fn) this.ptyHandlers.delete(key);
    };
  }

  onExit(session: SessionRef, fn: (code: number | null) => void): () => void {
    const key = sessionKey(session);
    this.exitHandlers.set(key, fn);
    return () => {
      if (this.exitHandlers.get(key) === fn) this.exitHandlers.delete(key);
    };
  }

  /** The thread as a conversation (transcript.rs), from entry `from` on;
   *  with `win`, only the newest `last` of them, and only your messages and
   *  the replies when `talk` (a server that does says `last` back; an older
   *  one sends everything from `from`). */
  readTranscript(agent: Agent, from: number | null, win?: { last: number; talk: boolean }): Promise<Transcript | null> {
    if (!agent.session_id) return Promise.resolve(null);
    return this.invoke<Transcript | null>("thread_transcript", { session: agent.session_id, from, kind: agent.kind, ...win });
  }

  /** Attach, Detach and Resize go in order, one after another. */
  private inOrder(variant: string, body: Record<string, unknown>): Promise<void> {
    const next = this.ordered.then(() => this.send(variant, body));
    this.ordered = next.catch(() => {});
    return next;
  }

  attach(session: SessionRef, size: { cols: number; rows: number }): Promise<void> {
    const key = sessionKey(session);
    this.attached.set(key, (this.attached.get(key) ?? 0) + 1);
    return this.inOrder("Attach", { session, from_seq: null, ...size });
  }

  detach(session: SessionRef): Promise<void> {
    const key = sessionKey(session);
    const n = (this.attached.get(key) ?? 1) - 1;
    if (n > 0) {
      this.attached.set(key, n);
      return Promise.resolve();
    }
    this.attached.delete(key);
    return this.inOrder("Detach", { session });
  }

  resize = (session: SessionRef, size: { cols: number; rows: number }) => this.inOrder("Resize", { session, ...size });

  /** Everything waiting fails: the machine went away or was removed. */
  failPending(reason: string) {
    for (const p of this.pending.values()) p.reject(new NoAnswer(reason));
    this.pending.clear();
  }

  private handle(event: ServerEvent, onSnapshot?: () => void) {
    if ("Ack" in event) {
      const { req_id, created } = event.Ack;
      this.pending.get(req_id)?.resolve(created);
      this.pending.delete(req_id);
      return;
    }
    if ("Error" in event) {
      const { req_id, message } = event.Error;
      if (req_id != null && this.pending.has(req_id)) {
        this.pending.get(req_id)!.reject(new Error(message));
        this.pending.delete(req_id);
      }
      return;
    }
    if ("OutputTail" in event) {
      const { req_id, tail } = event.OutputTail;
      this.tails.get(req_id)?.(tail && { ...tail, data: decodeBase64(tail.data) });
      this.tails.delete(req_id);
      return;
    }
    if ("SessionExited" in event) this.exitHandlers.get(sessionKey(event.SessionExited.session))?.(event.SessionExited.exit_code);
    if ("Snapshot" in event) onSnapshot?.();
    // S81: `nebula open <file>` from an agent: its thread's strip has them.
    if ("FilesOpened" in event) noteShown(this.hostId, event.FilesOpened.agent, event.FilesOpened.paths);
  }
}
