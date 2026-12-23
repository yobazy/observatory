// Everything this app says to `observatory serve` over HTTP, and how it
// opens the socket: one small module, so the shapes can follow the server's
// pairing work (S55) as it settles.
//
//   POST /pair {code, name}        → {id, name, token, device}  (no token yet;
//                                    a bad code is 403, five cancel the codes)
//   GET  /hello                    → {name, version, protocol, features, …}
//   POST /push/apns {deviceToken, sandbox?} → {apns}       (next round; also
//                                    DELETE /push/apns, POST /push/apns/test)
//   POST /push/apns/badge {shown, elsewhere}  the icon's number (push/icon.ts)
//   POST /transcribe (the recording as the body)  → {text}
//   POST /upload?name=…&thread=…&id=… (the file as the body)   → {path}
//   GET  /preview/…                                          a file's bytes
//   wss://<address>/ws             the app's commands and events (socket.ts)
//
// Every request but /pair carries `Authorization: Bearer <token>`. A token
// the machine doesn't know gets 401 everywhere, and a socket whose pairing is
// revoked closes with 4401 (socket.ts).
import { Platform } from "react-native";
import { httpBase, socketUrl } from "./address";
import type { Host } from "./hosts";
import { REVOKED_REASON } from "./socket";
import { track } from "@/metrics/track";
import { CutOff } from "@/lib/media";

/** What `GET /hello` says about a machine. */
export interface Hello {
  app: "observatory";
  name: string;
  version: string;
  protocol: number;
  nebulaProtocol?: number;
  socket?: string;
  /** The socket's subprotocol (S74's servers on); missing on an older Observatory. */
  socketProtocol?: string;
  features?: { webPush?: boolean; apns?: boolean; apnsTopic?: string | null; dictation?: boolean };
  device?: { id: string; name: string } | null;
}

export interface Paired {
  id: string;
  name: string;
  token: string;
}

/** DEV ONLY. The web build, served by `observatory serve --web mobile/dist`
 *  behind a header proxy, talks to the server it came from the way the web
 *  app does (same origin, no token). Only when exported with
 *  EXPO_PUBLIC_DEV_SAME_ORIGIN=1, and never on a phone. Goes once pairing is
 *  on the server. */
export const DEV_SAME_ORIGIN = Platform.OS === "web" && process.env.EXPO_PUBLIC_DEV_SAME_ORIGIN === "1";

/** DEV ONLY, with DEV_SAME_ORIGIN: a machine on this computer
 *  (`localhost:7481`, the sandbox behind its header proxy) over plain HTTP,
 *  so the web build can pair for real. Everything else is HTTPS. */
const devPlain = (address: string) => DEV_SAME_ORIGIN && /^(localhost|127\.0\.0\.1)(:|$)/.test(address);
const httpOf = (address: string) => (devPlain(address) ? `http://${address}` : httpBase(address));

/** Where `host` serves HTTP (the page itself for the dev-only host). */
export function base(host: Host): string {
  if (host.sameOrigin) return typeof location === "undefined" ? "" : location.origin;
  return httpOf(host.address);
}

/** Where a file opened for preview is served (`GET /preview/<path>`, S81):
 *  each segment encoded on its own, so a page's relative links resolve
 *  against its folder; `rev` busts the cache after a change, `pick` adds
 *  comment mode's script to a page. */
export function previewUrl(host: Host, path: string, q: { rev?: number; pick?: boolean } = {}): string {
  const url = `${base(host)}/preview${path.split("/").map(encodeURIComponent).join("/")}`;
  const query = [q.rev ? `rev=${q.rev}` : "", q.pick ? "pick=1" : ""].filter(Boolean).join("&");
  return query ? `${url}?${query}` : url;
}

/** Where a photo or video for `thread`'s reply goes up (serve/uploads.rs):
 *  saved in that thread's own folder on the machine, or in the uploads
 *  folder itself without one (a bug report's screenshot, bugReport.ts).
 *  `id` is what a message held on the machine knows it by (held.ts). */
export const uploadUrl = (host: Host, name: string, thread: string | null, id?: string) =>
  `${base(host)}/upload?name=${encodeURIComponent(name)}${thread ? `&thread=${encodeURIComponent(thread)}` : ""}${id ? `&id=${encodeURIComponent(id)}` : ""}`;

/** The path in the machine's answer to an upload, or why there's none. */
export function uploadedPath(status: number, body: string): string {
  if (status === 401) throw new Unpaired();
  if (status < 200 || status >= 300) {
    let said = body;
    try {
      const v: unknown = JSON.parse(body);
      if (typeof v === "string") said = v;
    } catch {
      // Plain text.
    }
    const why = said.trim() || `the upload failed (${status})`;
    // Tailscale's answer while the machine's server restarts.
    throw status >= 502 && status <= 504 ? new CutOff(why) : new Error(why);
  }
  try {
    const path = (JSON.parse(body) as { path?: unknown }).path;
    if (typeof path === "string" && path.startsWith("/")) return path;
  } catch {
    // Not JSON: an older machine, or something in the way.
  }
  throw new Error("The machine didn't say where it saved it.");
}

export function authHeaders(host: Host): Record<string, string> {
  return host.token ? { Authorization: `Bearer ${host.token}` } : {};
}

/** The socket's address for `host`. */
export function socketFor(host: Host): string {
  if (host.sameOrigin && typeof location !== "undefined")
    return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
  return devPlain(host.address) ? `ws://${host.address}/ws` : socketUrl(host.address);
}

/** This phone's token was revoked on the machine (or never was): pair again. */
export class Unpaired extends Error {
  constructor() {
    super(REVOKED_REASON);
    this.name = "Unpaired";
  }
}

/** The server's words for a refusal: its JSON string, its text, or the status. */
async function failure(res: Response, what: string): Promise<Error> {
  // A token the machine no longer knows: every route says 401.
  if (res.status === 401) return new Unpaired();
  const text = await res.text().catch(() => "");
  let said = text;
  try {
    const v: unknown = JSON.parse(text);
    if (typeof v === "string") said = v;
  } catch {
    // Plain text.
  }
  return new Error(said.trim() || `${what} failed (${res.status})`);
}

/** How long a request waits before giving up: the tailnet is either there
 *  or it isn't. */
const TIMEOUT_MS = 15_000;

async function call(url: string, init: RequestInit, what: string, timeoutMs = TIMEOUT_MS): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    if (!res.ok) throw await failure(res, what);
    return res;
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") throw new Error(`${what}: no answer in ${timeoutMs / 1000}s. Is Tailscale on?`);
    if (e instanceof TypeError) throw new Error(`${what}: can't reach it. Is Tailscale on, and the address right?`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Trade a pairing code for this phone's token. */
export async function pair(address: string, code: string, name: string): Promise<Paired> {
  try {
    const paired = await pairNow(address, code, name);
    track("action", "pair", { ok: true });
    return paired;
  } catch (e) {
    track("action", "pair", { ok: false });
    throw e;
  }
}

async function pairNow(address: string, code: string, name: string): Promise<Paired> {
  const res = await call(
    `${httpOf(address)}/pair`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, name }) },
    "Pairing",
  );
  const body = (await res.json()) as Partial<Paired>;
  if (typeof body.token !== "string" || typeof body.id !== "string") throw new Error("The machine didn't send a token back.");
  return { id: body.id, name: body.name ?? name, token: body.token };
}

/** Who the machine is, and that the token still works. */
export async function hello(host: Host): Promise<Hello> {
  const res = await call(`${base(host)}/hello`, { headers: authHeaders(host) }, "Hello");
  return (await res.json()) as Hello;
}

/** Register this phone for Apple notifications; says whether the machine
 *  has APNs set up to send them. */
export async function registerApns(host: Host, deviceToken: string, sandbox: boolean): Promise<boolean> {
  const res = await call(
    `${base(host)}/push/apns`,
    { method: "POST", headers: { ...authHeaders(host), "Content-Type": "application/json" }, body: JSON.stringify({ deviceToken, sandbox }) },
    "Notifications",
  );
  return ((await res.json()) as { apns?: boolean }).apns === true;
}

/** Stop Apple notifications to this phone (removing the machine). */
export async function unregisterApns(host: Host): Promise<void> {
  await call(`${base(host)}/push/apns`, { method: "DELETE", headers: authHeaders(host) }, "Notifications");
}

/** What the app's icon shows and what waits on the other machines, for the
 *  number the machine puts on it while the app is closed (push/icon.ts). */
export async function tellIcon(host: Host, says: { shown: number; elsewhere: number[] }): Promise<void> {
  await call(
    `${base(host)}/push/apns/badge`,
    { method: "POST", headers: { ...authHeaders(host), "Content-Type": "application/json" }, body: JSON.stringify(says) },
    "The icon's number",
  );
}

/** Ask the machine to buzz this phone now. */
export async function testApns(host: Host): Promise<void> {
  await call(`${base(host)}/push/apns/test`, { method: "POST", headers: authHeaders(host) }, "Test notification");
}

/** Dictation: a recording (m4a from iOS) to the machine's Whisper, by way of
 *  `POST /transcribe`; the words heard. */
export async function transcribe(host: Host, audio: Blob, type: string): Promise<string> {
  const res = await call(
    `${base(host)}/transcribe`,
    { method: "POST", headers: { ...authHeaders(host), "Content-Type": type }, body: audio },
    "Dictation",
    90_000,
  ).catch((e) => {
    track("action", "dictation", { ok: false }, host.id);
    throw e;
  });
  track("action", "dictation", { ok: true }, host.id);
  const body = (await res.json()) as { text?: unknown };
  return typeof body.text === "string" ? body.text.trim() : "";
}
