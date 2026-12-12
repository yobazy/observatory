// Where a paired machine is, as typed, pasted or opened from a link. Every
// machine is reached over the tailnet through `tailscale serve`, so an
// address is a host and port (`pc.example.ts.net:7443`), always HTTPS.
// Pure, so its tests run under Node.

/** The port `tailscale serve --https=7443` uses in docs/SERVE.md. */
export const DEFAULT_PORT = 7443;

export interface Address {
  host: string;
  port: number;
}

/** `pc.example.ts.net:7443`, `https://pc.example.ts.net:7443/`, `wss://…/ws`
 *  or a bare `pc` all become a host and port; null for anything that isn't
 *  one. A missing port keeps `keepPort` (an edit) or the default. */
export function parseAddress(input: string, keepPort = DEFAULT_PORT): Address | null {
  let s = input.trim();
  if (!s) return null;
  s = s.replace(/^(https?|wss?):\/\//i, "");
  s = s.split(/[/?#]/)[0];
  const m = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/i.exec(s);
  if (!m) return null;
  const host = m[1].toLowerCase().replace(/\.$/, "");
  if (!host || host.startsWith(".") || host.startsWith("-") || host.includes("..")) return null;
  const port = m[2] ? Number(m[2]) : keepPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

/** `pc.example.ts.net:7443`, the way it's stored and shown. */
export const formatAddress = (a: Address) => `${a.host}:${a.port}`;

/** The machine's short name from its address: `pc` for `pc.example.ts.net`. */
export const shortName = (a: Address) => a.host.split(".")[0] || a.host;

export const httpBase = (address: string) => `https://${address}`;
export const socketUrl = (address: string) => `wss://${address}/ws`;

/** What an `observatory://pair?host=…&code=…` link (or one pasted) carries. */
export interface PairLink {
  address: string;
  code: string;
}

/** A pairing code as `observatory pair` shows it, uppercased, spaces and
 *  dashes kept out. */
export const cleanCode = (code: string) => code.trim().toUpperCase().replace(/[\s-]+/g, "");

/** The address and code of a pairing link; null when `text` isn't one. */
export function parsePairLink(text: string): PairLink | null {
  const t = text.trim();
  const m = /^observatory:\/\/pair\/?\?(.*)$/i.exec(t);
  if (!m) return null;
  const params = new URLSearchParams(m[1]);
  const addr = parseAddress(params.get("host") ?? "");
  const code = cleanCode(params.get("code") ?? "");
  if (!addr || !code) return null;
  return { address: formatAddress(addr), code };
}

/** What a paste into the pair screen fills in: a whole link fills both
 *  fields; anything else that looks like a code fills the code. */
export function pasted(text: string): Partial<PairLink> | null {
  const link = parsePairLink(text);
  if (link) return link;
  const code = cleanCode(text);
  return /^[A-Z0-9]{4,12}$/.test(code) ? { code } : null;
}
