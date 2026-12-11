// The other machines the Mac app's machine switch offers (S47): each one runs
// `observatory serve` behind its own tailnet address. Settings › General ›
// Machines keeps them as a list (`machineList`); before that they were one
// line of text, `pc=https://pc.example.ts.net:7443`, comma between them
// (`machines`), which is copied into the list once and still written beside it
// for older builds. The rules match serve/machines.rs `parse_peer`: http(s)
// and a host only, so a chip can never be made to open anything else.

export type Peer = { name: string; url: string };

export interface MachinePrefs {
  /** The machines, in order (Settings › Machines). */
  machineList?: Peer[];
  /** The old text form, `name=https://host:port` by line or comma. */
  machines?: string;
  /** What this machine is called: its chip here, and the name its own
   *  `observatory serve` gives itself without `--name`. */
  machineName?: string;
}

/** Longest name a chip shows whole. */
export const NAME_MAX = 40;

/** Whether `url` is a bare `http(s)://host[:port]`. */
const isAddress = (url: string) => {
  const host = url.match(/^https?:\/\/(.*)$/)?.[1];
  return !!host && !/[/?#@\s]/.test(host);
};

/** One `name=url`, or null when it isn't one. */
export function parsePeer(spec: string): Peer | null {
  const eq = spec.indexOf("=");
  if (eq < 0) return null;
  const name = spec.slice(0, eq).trim();
  const url = spec.slice(eq + 1).trim().replace(/\/+$/, "");
  if (!name || !isAddress(url)) return null;
  return { name, url };
}

/** Every peer in the old pref's text, in order; lines that aren't one are left out. */
export function parsePeers(text: string | undefined): Peer[] {
  return (text ?? "")
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(parsePeer)
    .filter((p): p is Peer => p !== null);
}

/** The machines to show: the list, else what the old text names. Entries
 *  that aren't a name and an address (a hand-edited desktop.json) are left out. */
export function machineList(prefs: MachinePrefs): Peer[] {
  const list: unknown[] = Array.isArray(prefs.machineList) ? prefs.machineList : parsePeers(prefs.machines);
  return list.filter((p): p is Peer => {
    const { name, url } = (p && typeof p === "object" ? p : {}) as Partial<Record<keyof Peer, unknown>>;
    return typeof name === "string" && !!name && typeof url === "string" && isAddress(url);
  });
}

/** The old text form of a list, which is written alongside it so an older
 *  build still sees the machines. */
export function peersText(list: Peer[]): string {
  return list.map((p) => `${p.name}=${p.url}`).join("\n");
}

/** The prefs change that copies the old text into the list, or null when
 *  there's nothing to copy. The old text stays, for older builds. */
export function migrateMachines(prefs: MachinePrefs): Pick<MachinePrefs, "machineList"> | null {
  if (prefs.machines === undefined || Array.isArray(prefs.machineList)) return null;
  return { machineList: parsePeers(prefs.machines) };
}

/** An address as typed, made whole: `https://` when no scheme is given,
 *  and no trailing slash. */
export function normalizeAddress(text: string): string {
  const t = text.trim().replace(/\/+$/, "");
  if (!t) return "";
  // host or host:port alone; anything else (another scheme) is left to fail.
  return /^[^:/?#@\s]+(:\d+)?$/.test(t) ? `https://${t}` : t;
}

/** Which row Settings' form is on once row `removed` is gone: the rows below
 *  it move up one, and a form on the removed row closes. */
export function editingAfterRemove(editing: number | "new" | null, removed: number): number | "new" | null {
  if (typeof editing !== "number") return editing;
  return editing === removed ? null : editing > removed ? editing - 1 : editing;
}

export type MachineError ={ field: "name" | "url"; text: string };

/** A machine from the form, or what's wrong with it. `editing` is the
 *  index being changed (it may keep its own name and address); `here` is
 *  this machine's name. */
export function checkMachine(
  draft: { name: string; url: string },
  list: Peer[],
  editing: number | null,
  here?: string,
): { peer: Peer } | { error: MachineError } {
  const name = draft.name.trim();
  const url = normalizeAddress(draft.url);
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const others = list.filter((_, i) => i !== editing);
  if (!name) return { error: { field: "name", text: "Give it a name." } };
  if (/[=,]/.test(name)) return { error: { field: "name", text: "A name can't have = or , in it." } };
  if (name.length > NAME_MAX) return { error: { field: "name", text: `Keep the name to ${NAME_MAX} characters.` } };
  if (here && same(name, here)) return { error: { field: "name", text: "That's this machine's own name." } };
  const twin = others.find((p) => same(p.name, name));
  if (twin) return { error: { field: "name", text: `There's already a machine called ${twin.name}.` } };
  if (!isAddress(url))
    return {
      error: { field: "url", text: "Write the address as https://host:port, such as https://pc.example.ts.net:7443." },
    };
  const at = others.find((p) => same(p.url, url));
  if (at) return { error: { field: "url", text: `${at.name} already has that address.` } };
  return { peer: { name, url } };
}
