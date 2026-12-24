// Paired machines for the tests that send to threads (S84): the real
// connections (conns.ts, HostClient, HubSocket) over fake sockets and a
// hand-moved clock, a daemon that answers what's typed in when told to,
// and the outbox's pauses taken out.
import { HubSocket } from "@/api/socket";
import type { Host } from "@/api/hosts";
import type { Hello } from "@/api/api";
import { createConns, useConns } from "@/nebula/conns";
import { setApp } from "@/nebula/store";
import { resetOutbox, timing } from "@/nebula/outbox";
import { setDraft } from "@/nebula/drafts";
import type { Opened } from "@shared/nebula/limitGate";
import type { Entry } from "@shared/nebula/transcript";
import type { Agent } from "@shared/nebula/types";
import { FakeWs, clock } from "./fakeSocket";
import { project, worktree } from "./fixtures";

type Msg = { id: number; cmd: string; args: Record<string, unknown> };

export const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

const host = (id: string): Host => ({ id, name: id, address: `${id}.ts.net:7443`, token: `t-${id}`, deviceId: null, pairedAt: 0 });

/** Machines `ids`, paired, not yet reached. */
export function machines(...ids: string[]) {
  const made: FakeWs[] = [];
  const c = clock();
  let now = 1_000_000;
  timing.now = () => now;
  // A pause moves the clock and lets the rest of the test run.
  timing.wait = (ms: number) => {
    now += ms;
    return new Promise((r) => setTimeout(r, 0));
  };
  // A step's time limit runs on the hand-moved clock (pass() moves it).
  timing.timer = (fn: () => void, ms: number) => {
    const id = c.setTimeout(fn, ms);
    return () => c.clearTimeout(id);
  };
  resetOutbox();
  for (const k of ["pc", "mac"]) for (const a of ["lead", "held", "agent-1", "agent-2"]) setDraft(`${k}/${a}`, "");
  const conns = createConns({
    make: (h) =>
      new HubSocket(`wss://${h.address}/ws`, { Authorization: `Bearer ${h.token}` }, (u, hd) => {
        const ws = new FakeWs(u, hd);
        made.push(ws);
        return ws;
      }, c),
    hello: async (h) => ({ app: "observatory", name: h.id, version: "0", protocol: 1, features: {} }) as Hello,
  });
  useConns(conns);
  const hosts = ids.map(host);
  setApp({ live: {}, hosts, focus: null, origins: {}, lastHost: null, booted: true });
  conns.sync(hosts);

  const sock = (id: string) => made.filter((w) => w.url === `wss://${id}.ts.net:7443/ws` && !w.closed).at(-1)!;
  const msgs = (ws: FakeWs) => ws.sent.map((m) => JSON.parse(m) as Msg);
  const answered = new WeakMap<FakeWs, Set<number>>();
  const done = (ws: FakeWs) => answered.get(ws) ?? (answered.set(ws, new Set()), answered.get(ws)!);
  /** Every key and line typed into `id`'s threads, on every socket it had: [thread, data]. */
  const typedLog: Record<string, [string, string][]> = {};
  const transcripts: Record<string, Entry[]> = {};
  /** Commands each machine leaves unanswered, or answers with an error. */
  const held = new Set<string>();
  const errs: Record<string, string> = {};
  /** Machines whose server cuts transcript reads to the tail. */
  const tails = new Set<string>();
  const transcriptBytes: Record<string, number> = {};

  const sim = {
    clock: c,
    /** What each machine says of a thread's usage-limit menu. */
    limitMenu: (_: Record<string, unknown>): Opened => ({ state: "none" }),
    advance(ms: number) {
      now += ms;
      c.advance(ms);
    },
    /** `ms` go by, a second at a time, each machine answering its pings
     *  (and nothing else) as it would. */
    async pass(ms: number) {
      for (let t = 0; t < ms; t += 1000) {
        sim.advance(Math.min(1000, ms - t));
        for (const ws of made.filter((w) => !w.closed && w.readyState === 1))
          for (const m of msgs(ws))
            if (m.cmd === "ping" && !done(ws).has(m.id)) {
              done(ws).add(m.id);
              ws.reply({ id: m.id, ok: "pong" });
            }
        await settle();
      }
    },
    /** Its socket up and its daemon in, with these threads. */
    async up(id: string, agents: Agent[]) {
      const ws = sock(id);
      ws.open();
      await settle();
      const connect = msgs(ws).find((m) => m.cmd === "connect")!;
      done(ws).add(connect.id);
      ws.reply({ id: connect.id, ok: 7 });
      sim.world(id, agents);
      await settle();
    },
    /** A fresh Snapshot: the threads as they are now. */
    world(id: string, agents: Agent[]) {
      sock(id).reply({
        event: "nebula://event",
        payload: { Snapshot: { projects: [project("p1", "garden")], worktrees: [worktree("w1", "p1")], agents, terminals: [] } },
      });
    },
    /** An event from the machine's server. */
    says(id: string, event: string, payload: unknown) {
      sock(id).reply({ event, payload });
    },
    /** What `thread`'s transcript reads as, when it's asked. */
    transcript(thread: string, entries: Entry[]) {
      transcripts[thread] = entries;
    },
    /** Answer what's waiting: each key typed is taken (unless `refuse`
     *  says why not), Attach and Detach are done, transcripts are read. */
    async answer(id: string, refuse?: (data: string) => string | null) {
      for (let round = 0; round < 10; round++) {
        const ws = sock(id);
        let any = false;
        for (const m of msgs(ws)) {
          if (done(ws).has(m.id)) continue;
          if (held.has(m.cmd) || (m.cmd === "send_input" && held.has(`send_input:${String(m.args.data)}`))) continue;
          if (errs[m.cmd]) {
            done(ws).add(m.id);
            any = true;
            ws.reply({ id: m.id, err: errs[m.cmd] });
          } else if (m.cmd === "open_limit_menu") {
            // Its machine looks for a usage limit's menu (limitMenu.ts).
            done(ws).add(m.id);
            any = true;
            ws.reply({ id: m.id, ok: sim.limitMenu(m.args) });
          } else if (m.cmd === "send_input") {
            const no = refuse?.(String(m.args.data));
            done(ws).add(m.id);
            any = true;
            if (no) ws.reply({ id: m.id, err: no });
            else {
              (typedLog[id] ??= []).push([(m.args.session as { Agent: string }).Agent, String(m.args.data)]);
              ws.reply({ id: m.id, ok: null });
            }
          } else if (m.cmd === "send") {
            done(ws).add(m.id);
            any = true;
            ws.reply({ id: m.id, ok: null });
          } else if (m.cmd === "thread_transcript") {
            done(ws).add(m.id);
            any = true;
            const session = String(m.args.session);
            const from = typeof m.args.from === "number" ? m.args.from : -1;
            const all = transcripts[session.replace(/^s-/, "")] ?? [];
            let entries = all.filter((e) => e.n >= from);
            // A current server cuts to the newest `last` (of your messages
            // and the replies, with `talk`) and says so; an older one sends all.
            const last = typeof m.args.last === "number" && tails.has(id) ? m.args.last : undefined;
            if (last !== undefined) entries = entries.filter((e) => !m.args.talk || e.kind === "you" || e.kind === "claude").slice(-last);
            // A transcript set from entry n on has dropped the n before it.
            const ok = { entries, dropped: all[0]?.n ?? 0, turnEndedAt: null, ...(last !== undefined ? { last } : {}) };
            transcriptBytes[id] = (transcriptBytes[id] ?? 0) + JSON.stringify(ok).length;
            ws.reply({ id: m.id, ok });
          }
        }
        await settle();
        if (!any) break;
      }
    },
    /** Leave `cmd` unanswered from now on (`send_input:<data>` for one
     *  key), until `release`. */
    hold(cmd: string) {
      held.add(cmd);
    },
    release(cmd: string) {
      held.delete(cmd);
    },
    /** Answer `cmd` with this error, as an older server does a command it
     *  doesn't have. */
    refuse(cmd: string, err: string) {
      errs[cmd] = err;
    },
    /** Answer what's been asked of `id` with `cmd` and not answered yet:
     *  `fn`'s value, or its Error's message as the refusal. */
    async respond(id: string, cmd: string, fn: (args: Record<string, unknown>) => unknown) {
      const ws = sock(id);
      for (const m of msgs(ws)) {
        if (m.cmd !== cmd || done(ws).has(m.id)) continue;
        done(ws).add(m.id);
        const r = fn(m.args);
        ws.reply(r instanceof Error ? { id: m.id, err: r.message } : { id: m.id, ok: r ?? null });
      }
      await settle();
    },
    /** nebula's answer to the `variant` requests sent to `id`: Ack, or
     *  Error with `err`. */
    async ack(id: string, variant: string, err?: string) {
      const ws = sock(id);
      for (const m of msgs(ws)) {
        const req = m.args.request as Record<string, { req_id: number }> | undefined;
        if (m.cmd !== "send" || done(ws).has(m.id) || !req || typeof req !== "object" || !(variant in req)) continue;
        done(ws).add(m.id);
        ws.reply({ id: m.id, ok: null });
        const req_id = req[variant].req_id;
        ws.reply({ event: "nebula://event", payload: err ? { Error: { req_id, message: err } } : { Ack: { req_id, created: null } } });
      }
      await settle();
    },
    /** `id` runs a server that cuts transcript reads to the tail. */
    cutsTail(id: string) {
      tails.add(id);
    },
    /** The transcripts `id` has sent, in bytes of JSON. */
    transcriptBytes: (id: string) => transcriptBytes[id] ?? 0,
    /** What was asked of `id` with `cmd`, on its current socket. */
    asked: (id: string, cmd: string) => msgs(sock(id)).filter((m) => m.cmd === cmd),
    /** Take the first key waiting to be typed, and only that. */
    async answerOne(id: string) {
      const ws = sock(id);
      const m = msgs(ws).find((x) => x.cmd === "send_input" && !done(ws).has(x.id));
      if (!m) throw new Error("nothing being typed");
      done(ws).add(m.id);
      (typedLog[id] ??= []).push([(m.args.session as { Agent: string }).Agent, String(m.args.data)]);
      ws.reply({ id: m.id, ok: null });
      await settle();
    },
    /** What's been sent to `id` and not answered yet. */
    unanswered(id: string) {
      const ws = sock(id);
      // What each fresh world reads in the background (conns.ts) isn't the test's.
      const background = ["ping", "connect", "read_desktop_prefs", "lead_roster", "threads_health", "session_health_settings", "assistant_status", "decisions_away"];
      return msgs(ws).filter((m) => !done(ws).has(m.id) && !background.includes(m.cmd));
    },
    /** Everything typed into `id`, on every socket it had. */
    typed: (id: string) => typedLog[id] ?? [],
    /** The connection drops; the next socket is made after the backoff. */
    drop(id: string) {
      sock(id).drop();
    },
    /** Back after a drop, with these threads. */
    async back(id: string, agents: Agent[]) {
      sim.advance(10_000);
      await sim.up(id, agents);
    },
  };
  return sim;
}

/** An entry of a transcript: what you said, or its reply. */
export const said = (n: number, text: string, kind: Entry["kind"] = "you"): Entry => ({ n, kind, text, at: n, steps: [] });
