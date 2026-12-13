// The other machines the Mac app's machine switch offers (S47): each one runs
// `observatory serve` behind its own tailnet address. Settings › General ›
// Machines keeps them as a list (`machineList`); before that they were one
// line of text, `pc=https://pc.example.ts.net:7443`, comma between them
// (`machines`), which is copied into the list once and still written beside it
// for older builds. The rules match serve/machines.rs `parse_peer`: http(s)
// and a host only, so a chip can never be made to open anything else.
//
// A machine can also be paired (S76): `observatory pair` there gives a code,
// traded for a token of this Mac's own (machine_pair.rs, kept out of the
// prefs), which its socket offers (hubs.ts). `device` is this Mac's id in
// that machine's paired devices, so Remove can ask it to forget this Mac.

export type Peer = { name: string; url: string; device?: string };

/** A machine as the S76 builds kept it, before pairing joined the list. */
type OldPaired = { name?: unknown; url?: unknown; device?: unknown };

export interface MachinePrefs {
  /** The machines, in order (Settings › Machines). */
  machineList?: Peer[];
  /** The old text form, `name=https://host:port` by line or comma. */
  machines?: string;
  /** Paired machines as the phone round's first builds kept them (S76),
   *  moved into the list once. */
  pairedMachines?: OldPaired[];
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
 *  there's nothing to copy. The old text stays, for older builds. Machines
 *  paired by an S76 build join the list (or mark their entry paired), and
 *  that pref goes. */
export function migrateMachines(prefs: MachinePrefs): Pick<MachinePrefs, "machineList" | "pairedMachines"> | null {
  const old = Array.isArray(prefs.pairedMachines) ? prefs.pairedMachines : null;
  const copy = prefs.machines !== undefined && !Array.isArray(prefs.machineList);
  if (!copy && !old) return null;
  let list = copy ? parsePeers(prefs.machines) : machineList(prefs);
  for (const m of old ?? []) {
    const url = typeof m?.url === "string" ? m.url.replace(/\/+$/, "") : "";
    if (!isAddress(url)) continue;
    const name = typeof m.name === "string" && m.name.trim() ? m.name : url;
    list = withPaired(list, url, { name, device: typeof m.device === "string" ? m.device : "" });
  }
  return old ? { machineList: list, pairedMachines: undefined } : { machineList: list };
}

/** A name for a machine joining `list`: what it calls itself, made fit for
 *  a chip (no = or ,, not too long) and apart from the others and `here`. */
function freeName(want: string, list: Peer[], here?: string): string {
  const base = want.replace(/[=,]/g, "-").trim().slice(0, NAME_MAX - 3) || "machine";
  const taken = (n: string) => list.some((p) => p.name.toLowerCase() === n.toLowerCase()) || here?.toLowerCase() === n.toLowerCase();
  let name = base;
  for (let i = 2; taken(name); i++) name = `${base} ${i}`;
  return name;
}

/** `list` with the machine at `url` marked paired as `device`: its entry
 *  when it has one (keeping its name), else a new one named by what the
 *  machine calls itself. */
export function withPaired(list: Peer[], url: string, got: { name: string; device: string }, here?: string): Peer[] {
  const device = got.device || undefined;
  const at = list.findIndex((p) => p.url.toLowerCase() === url.toLowerCase());
  if (at >= 0) return list.map((p, i) => (i === at ? { ...p, device } : p));
  return [...list, { name: freeName(got.name, list, here), url, device }];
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
