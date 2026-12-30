// The threads, chats and leads you marked active, in the order the Active
// group keeps them (components/ActiveGroup.tsx): as you marked them, the
// newest last, so nothing you know the place of moves. Dragging one swaps
// the marks' times around, so the order needs nothing else saved.

import type { Workspace } from "./workspaces.ts";

export type Marks = Record<string, number>;

/** What's in the group: marked threads, and the workspaces that are going.
 *  A thread in one of those has no row of its own there; its mark is kept for
 *  when the workspace leaves. */
export function allMarks(threads: Marks = {}, list: readonly Workspace[], inside: (thread: string) => string | undefined): Marks {
  const going = list.filter((w) => w.active !== undefined);
  const ids = new Set(going.map((w) => w.id));
  return { ...Object.fromEntries(Object.entries(threads).filter(([t]) => !ids.has(inside(t) ?? ""))), ...Object.fromEntries(going.map((w) => [w.id, w.active!])) };
}

/** `ids` that are marked, in the group's order. */
export function activeOrder(ids: Iterable<string>, marks: Marks = {}): string[] {
  return [...ids].filter((id) => marks[id] !== undefined).sort((a, b) => marks[a] - marks[b] || (a < b ? -1 : 1));
}

/** The marks with `id` moved to place `to` among `shown`, the ids on screen
 *  in their order. Marks not on screen (another machine's) keep theirs. */
export function moveMark(marks: Marks, shown: readonly string[], id: string, to: number): Marks {
  const order = shown.filter((x) => x !== id && marks[x] !== undefined);
  if (marks[id] === undefined) return marks;
  order.splice(to, 0, id);
  const times = order.map((x) => marks[x]).sort((a, b) => a - b);
  // Two marked in the same instant still have to come apart.
  for (let i = 1; i < times.length; i++) times[i] = Math.max(times[i], times[i - 1] + 1);
  return { ...marks, ...Object.fromEntries(order.map((x, i) => [x, times[i]])) };
}

/** `ids` by the workspace each is in, the workspaces in the order their first
 *  one comes; the ones in none go last. `null` for those. */
export function byWorkspace(ids: readonly string[], inside: (id: string) => string | undefined): { workspace: string | null; ids: string[] }[] {
  const groups = new Map<string | null, string[]>();
  for (const id of ids) {
    const at = inside(id) ?? null;
    groups.set(at, [...(groups.get(at) ?? []), id]);
  }
  return [...groups].sort(([a], [b]) => Number(a === null) - Number(b === null)).map(([workspace, ids]) => ({ workspace, ids }));
}
