// Files dropped here on a thread that runs on another machine: copied there
// first (machine_send.rs), since its agent can't read this Mac's disk, and
// the copies' paths used in their place. While they go, the reply box shows
// their names, and a reply waits for them (copyingBlock). Free of the app, so
// its tests run under Node.

export interface Copying {
  id: number;
  name: string;
  machine: string;
}

let next = 1;
const going = new Map<string, Copying[]>();
const listeners = new Set<() => void>();
const NONE: Copying[] = [];

const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

function set(thread: string, list: Copying[]) {
  if (list.length) going.set(thread, list);
  else going.delete(thread);
  listeners.forEach((l) => l());
}

/** The files on their way to `thread`'s machine; the same list until one changes. */
export const copyingFor = (thread: string): Copying[] => going.get(thread) ?? NONE;

export function onCopying(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Before a copy can start, the file itself may still be arriving from the
// clipboard or the web. Two pastes can be in flight for the same draft.
const saving = new Map<string, number>();

export async function whileAttaching(thread: string | null, save: () => Promise<void>) {
  if (!thread) return save();
  const count = (delta: number) => {
    const n = (saving.get(thread) ?? 0) + delta;
    if (n) saving.set(thread, n);
    else saving.delete(thread);
    listeners.forEach((l) => l());
  };
  count(1);
  try {
    await save();
  } finally {
    count(-1);
  }
}

/** Leave one out: its copy may still land, but it isn't added. */
export function dropCopying(thread: string, id: number) {
  set(thread, copyingFor(thread).filter((c) => c.id !== id));
}

/** Why the reply can't go yet for files still being copied, or null when it can. */
export function copyingBlock(thread: string): string | null {
  const list = copyingFor(thread);
  if (!list.length) return saving.has(thread) ? "Still attaching files. Send once they're ready." : null;
  return `Still copying ${list.length === 1 ? list[0].name : `${list.length} files`} to ${list[0].machine}. Send once it's there.`;
}

/** Copy `paths` to `machine` for `thread`, one after another, in order.
 *  `landed` gets each copy's path as it's there; back come the names that
 *  didn't make it, with why. */
export async function copyOver(
  thread: string,
  machine: string,
  paths: string[],
  send: (path: string) => Promise<string>,
  landed: (path: string) => void,
): Promise<{ name: string; why: string }[]> {
  const mine = paths.map((path) => ({ path, row: { id: next++, name: baseOf(path), machine } }));
  set(thread, [...copyingFor(thread), ...mine.map((m) => m.row)]);
  const failed: { name: string; why: string }[] = [];
  const still = (id: number) => copyingFor(thread).some((c) => c.id === id);
  for (const { path, row } of mine) {
    if (!still(row.id)) continue;
    try {
      const at = await send(path);
      if (still(row.id)) landed(at);
    } catch (e) {
      if (still(row.id)) failed.push({ name: row.name, why: e instanceof Error ? e.message : String(e) });
    }
    dropCopying(thread, row.id);
  }
  return failed;
}

/** What to say about the files that didn't make it, or null when all did. */
export function failedWords(failed: { name: string; why: string }[], machine: string): string | null {
  if (!failed.length) return null;
  const same = failed.every((f) => f.why === failed[0].why);
  const said = same ? `${failed.map((f) => f.name).join(", ")} to ${machine}: ${failed[0].why}` : `${failed.length} files to ${machine}: ${failed.map((f) => `${f.name} (${f.why})`).join(", ")}`;
  return `Couldn't copy ${said.replace(/\.$/, "")}.`;
}
