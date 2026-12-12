// What Settings › Machines' Pair form reads (S76): an address and the code
// `observatory pair` shows on the other machine, or the `observatory://pair`
// link it prints pasted into either field (src/hub/address.ts, the phone's).
// Pure, so its tests run under Node.
import { cleanCode, formatAddress, parseAddress, parsePairLink } from "../../hub/address.ts";
import type { Peer } from "../machines.ts";
import type { PairedMachine } from "./remote.ts";

export type PairInput = { url: string; code: string } | { error: string };

/** `https://host:port` for what was typed: a tailnet address, or a plain
 *  `http://` one kept as it is (the sandbox's). Null when it isn't one. */
export function machineUrl(input: string): string | null {
  const plain = /^\s*http:\/\//i.test(input);
  const a = parseAddress(input, plain ? 80 : undefined);
  if (!a) return null;
  return plain ? `http://${a.port === 80 ? a.host : formatAddress(a)}` : `https://${formatAddress(a)}`;
}

/** The address and code to pair with, or what's wrong with them. */
export function pairInput(address: string, code: string): PairInput {
  const link = parsePairLink(address) ?? parsePairLink(code);
  if (link) return { url: `https://${link.address}`, code: link.code };
  const url = machineUrl(address);
  if (!url) return { error: address.trim() ? `${address.trim()} isn't an address. Write it as pc.example.ts.net:7443.` : "Which machine? Give its address." };
  const c = cleanCode(code);
  if (!/^[A-Z0-9]{4,12}$/.test(c)) return { error: "Give the code `observatory pair` shows on that machine." };
  return { url, code: c };
}

/** S47's machines (Settings' "Machines to switch to") not paired yet: each
 *  offered as "Not paired · Pair" with its address filled in. */
export function unpairedPeers(peers: Peer[], paired: PairedMachine[]): Peer[] {
  const have = new Set(paired.map((m) => m.url.toLowerCase()));
  return peers.filter((p) => !have.has(p.url.toLowerCase()));
}
