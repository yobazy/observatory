// Where an agent's dev server is: the local address an agent printed while
// starting one itself (`npm run dev` from its own shell, not the band's
// Start), read off its output the way runs.ts reads a run terminal's, and
// whether anything still answers there. Shown on the task's row and above
// its terminal (store `agentUrls`), so it's a click away instead of a scroll
// back through the chat.
// The watching is in runs.ts; this is kept free of the app so its tests run
// under plain Node.
//
// Another machine's (pc's) threads print their own `localhost`: those are
// checked on that machine (serving.rs `ports_reach`, asked over its
// connection) and opened at its tailnet host, the one its Observatory address
// in Settings › Machines has, with the dev server's port.
import { ANSI } from "./pathtext.ts";
import type { Peer } from "./machines.ts";
import type { State } from "./store.ts";

export type AgentUrl = { url: string; live: boolean };

/** A local address, with its scheme or, in an agent's prose ("it's up on
 *  localhost:5173"), without one but with a port. */
const LOCAL_URL =
  /(?<![\w@/.-])(?:https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{2,5})?|(?:localhost|127\.0\.0\.1|0\.0\.0\.0):\d{2,5})(?:\/[^\s'"`<>)\]]*)?/g;

const clean = (url: string) => {
  const bare = url.replace(/[.,;:!?]+$/, "").replace("0.0.0.0", "localhost").replace(/\[::1?\]/, "localhost");
  return /^https?:/.test(bare) ? bare : `http://${bare}`;
};

/** A TUI's output as text. Claude Code places words with cursor moves rather
 *  than printing spaces ("at\x1b[32Ghttp://…"), and moves down a row rather
 *  than printing a newline, so those read as a space and a line break before
 *  the rest of the escapes go. */
export function plainText(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b\[\d*(?:;\d*)?[BEHf]/g, "\n")
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b\[\d*[CG]/g, " ")
      .replace(ANSI, "")
  );
}

/** Every local address in `text`, each once, in the order they were last
 *  printed. */
export function localUrls(text: string): string[] {
  const found = (plainText(text).match(LOCAL_URL) ?? []).map(clean);
  return [...new Set(found.reverse())].reverse();
}

/** How many addresses are kept per agent to choose from. */
export const KEEP = 6;

/** `before` with `found` added as the newest, at most KEEP of them. */
export function remember(before: string[], found: string[]): string[] {
  return [...before.filter((u) => !found.includes(u)), ...found].slice(-KEEP);
}

/** What an agent shows: every address it printed that answers, newest
 *  first, then the ones shown before that have stopped, greyed, since they
 *  did answer once. An address that never answered (an example in the
 *  agent's prose, say) isn't shown at all. */
export function served(found: string[], up: Set<number>, shown: AgentUrl[] = []): AgentUrl[] {
  const live = found.filter((u) => up.has(portOf(u))).reverse();
  const stopped = shown.filter((r) => !live.includes(r.url)).map((r) => ({ url: r.url, live: false }));
  return [...live.map((url) => ({ url, live: true })), ...stopped].slice(0, KEEP);
}

/** The port an address is served on. */
export function portOf(url: string): number {
  const u = new URL(url);
  return u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
}

/** The agent's dev servers that are answering, newest first: what its row
 *  shows. */
export function liveUrls(s: State, agentId: string): string[] {
  return (s.agentUrls[agentId] ?? []).filter((r) => r.live).map((r) => r.url);
}

/** The same list of addresses, so the store isn't updated for nothing. */
export const sameServed = (a: AgentUrl[] = [], b: AgentUrl[] = []) =>
  a.length === b.length && a.every((r, i) => r.url === b[i].url && r.live === b[i].live);

/** A port on another machine, as its `observatory serve` answers
 *  (serving.rs `PortReach`). */
export type PortReach = { port: number; open: boolean; loopback_only: boolean | null };

/** The host `machine`'s dev servers are opened at: the one its Observatory
 *  address names (Settings › Machines). Null when it has no address. */
export function machineHost(peers: Peer[], machine: string): string | null {
  const peer = peers.find((p) => p.name === machine);
  if (!peer) return null;
  try {
    return new URL(peer.url).hostname || null;
  } catch {
    return null;
  }
}

/** A local address `url` at `host` instead, with its scheme, port and path.
 *  A link clicked in a terminal can still be written as `[::1]`. Any other
 *  address (claude.ai, GitHub) is the same from everywhere, and stays. */
export function atHost(url: string, host: string): string {
  return url.replace(/^(https?:\/\/)(?:\[::1?\]|127\.0\.0\.1|0\.0\.0\.0|(?:[\w-]+\.)*localhost)(?=[:/?#]|$)/i, `$1${host}`);
}

/** Each machine's ports to check (null: this Mac), from addresses by the id
 *  of what printed them. */
export function portsByMachine(
  found: Iterable<[string, string[]]>,
  machineOf: Record<string, string>,
): Map<string | null, number[]> {
  const out = new Map<string | null, Set<number>>();
  for (const [id, urls] of found) {
    const m = machineOf[id] ?? null;
    const ports = out.get(m) ?? new Set<number>();
    for (const u of urls) ports.add(portOf(u));
    out.set(m, ports);
  }
  return new Map([...out].map(([m, p]) => [m, [...p]]));
}

/** The machine whose dev server at `url` (printed by thread or terminal
 *  `id`) listens on 127.0.0.1 alone, so this Mac can't open it; else null. */
export function localOnlyOn(s: Pick<State, "machineOf" | "machinePorts">, id: string, url: string): string | null {
  const machine = s.machineOf[id];
  if (!machine) return null;
  return s.machinePorts[machine]?.[portOf(url)]?.loopback_only ? machine : null;
}

/** What to say about a server another machine alone can reach, with the fix. */
export const localOnlyNote = (machine: string) =>
  `Only ${machine} can open this: it listens on 127.0.0.1 there. Start it with --host, or bind it to 0.0.0.0.`;
