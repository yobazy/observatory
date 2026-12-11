// The other machines the Mac app's machine switch offers (S47): each one runs
// `observatory serve` behind its own tailnet address, and the Mac app lists
// it from its prefs, written `pc=https://pc.example.ts.net:7443`, one per line
// or comma. The rules match serve/machines.rs `parse_peer`: http(s) and a
// host only, so a chip can never be made to open anything else.

export type Peer = { name: string; url: string };

/** One `name=url`, or null when it isn't one. */
export function parsePeer(spec: string): Peer | null {
  const eq = spec.indexOf("=");
  if (eq < 0) return null;
  const name = spec.slice(0, eq).trim();
  const url = spec.slice(eq + 1).trim().replace(/\/+$/, "");
  const host = url.match(/^https?:\/\/(.*)$/)?.[1];
  if (!name || !host || /[/?#@\s]/.test(host)) return null;
  return { name, url };
}

/** Every peer in the pref's text, in order; lines that aren't one are left out. */
export function parsePeers(text: string | undefined): Peer[] {
  return (text ?? "")
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(parsePeer)
    .filter((p): p is Peer => p !== null);
}

/** The pref's text lines that aren't a peer, for Settings to point out. */
export function badPeers(text: string | undefined): string[] {
  return (text ?? "")
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter((s) => s && !parsePeer(s));
}
