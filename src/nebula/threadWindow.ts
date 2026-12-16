// Where ⌘K's ⌘↩ opens a thread in a window of its own (S121): a thread on
// another machine opens on that machine's page in its window (machine_window.rs
// `open_machine` with the thread), and one on this Mac on this Mac's own page
// when it serves one on the tailnet (Settings › Machines › This Mac). Without
// either, it opens here. Pure, so the tests run under plain Node.
import type { Peer } from "./machines.ts";

export type ThreadWindow = { kind: "machine"; name: string; url: string } | { kind: "here"; why: string };

/** The window for a thread on `machine` (null: this Mac). `peers` are the
 *  machines in Settings; `served` is where this Mac's own page answers on
 *  the tailnet ("host:port"), when it runs. */
export function threadWindow(machine: string | null, peers: Peer[], served: string | null, hereName: string): ThreadWindow {
  if (machine) {
    const peer = peers.find((p) => p.name === machine);
    return peer ? { kind: "machine", name: peer.name, url: peer.url } : { kind: "here", why: `${machine} isn't in Settings › Machines any more` };
  }
  if (served) return { kind: "machine", name: hereName, url: `https://${served.replace(/^https?:\/\//, "").replace(/\/+$/, "")}` };
  return { kind: "here", why: "a thread on this Mac gets its own window when This Mac's server is on (Settings › Machines)" };
}
