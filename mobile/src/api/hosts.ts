// The machines this phone is paired with, as Orca's host list keeps them:
// a name, an address and a token. The list lives in the keychain with the
// tokens (expo-secure-store; localStorage on the web build), so nothing
// needed to reach a machine sits in plain app storage.
import { keychain } from "./keychain";

export interface Host {
  id: string;
  /** What the list calls it: the machine's own `--name` from `/hello`, or
   *  what you renamed it to on this phone. */
  name: string;
  /** `pc.example.ts.net:7443`. Empty for the dev-only same-origin host. */
  address: string;
  /** The device token `POST /pair` gave; null for the dev-only host. */
  token: string | null;
  /** This phone's id on that machine, for revoking it there. */
  deviceId: string | null;
  /** The machine's own `--name` (from `/hello`): what its notifications say
   *  they're from, whatever the list calls it. */
  machine?: string | null;
  /** This phone's APNs token is registered there (`POST /push/apns`). */
  push?: boolean;
  pairedAt: number;
  /** Dev-only: the web build talking to the server it was served from,
   *  the way the web app does, before pairing lands on the server. */
  sameOrigin?: boolean;
}

const LIST = "observatory.hosts";
const CURRENT = "observatory.host";
const tokenKey = (id: string) => `observatory.token.${id}`;

type Stored = Omit<Host, "token">;

/** Parse the stored list, dropping rows that aren't hosts. */
export function readList(raw: string | null): Stored[] {
  try {
    const rows: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter(
      (h): h is Stored => !!h && typeof h.id === "string" && typeof h.name === "string" && typeof h.address === "string",
    );
  } catch {
    return [];
  }
}

export async function loadHosts(): Promise<Host[]> {
  const rows = readList(await keychain.get(LIST));
  return Promise.all(rows.map(async (h) => ({ ...h, token: await keychain.get(tokenKey(h.id)) })));
}

async function saveList(hosts: Host[]) {
  const rows: Stored[] = hosts.map(({ token: _token, ...rest }) => rest);
  await keychain.set(LIST, JSON.stringify(rows));
}

export async function addHost(host: Host): Promise<Host[]> {
  // Paired again, it stays where it is on the list.
  const was = await loadHosts();
  const hosts = was.some((h) => h.id === host.id) ? was.map((h) => (h.id === host.id ? host : h)) : [...was, host];
  if (host.token) await keychain.set(tokenKey(host.id), host.token);
  await saveList(hosts);
  await setCurrentHost(host.id);
  return hosts;
}

/** The machine on the list that's paired again: the one it was opened for, or
 *  the one at the same address. Null for a new one. */
export const pairedBefore = (hosts: readonly Host[], address: string, id?: string): Host | null =>
  hosts.find((h) => h.id === id) ?? hosts.find((h) => !h.sameOrigin && h.address.toLowerCase() === address.toLowerCase()) ?? null;

/** Rename it or point it at another address (home LAN vs tailnet): this
 *  only changes where this phone connects, never the pairing. */
export async function updateHost(id: string, change: Partial<Pick<Host, "name" | "address" | "machine" | "push">>): Promise<Host[]> {
  const hosts = (await loadHosts()).map((h) => (h.id === id ? { ...h, ...change } : h));
  await saveList(hosts);
  return hosts;
}

export async function removeHost(id: string): Promise<Host[]> {
  const hosts = (await loadHosts()).filter((h) => h.id !== id);
  await keychain.remove(tokenKey(id));
  await saveList(hosts);
  if ((await keychain.get(CURRENT)) === id) await keychain.remove(CURRENT);
  return hosts;
}

export const currentHostId = () => keychain.get(CURRENT);
export const setCurrentHost = (id: string) => keychain.set(CURRENT, id);

export function newHostId(): string {
  return `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
