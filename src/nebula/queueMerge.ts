// A thread's own window changing its queue (threadWindows.ts): the main
// window holds the queue and sends from it, and may have sent or added one
// since the other window last heard. So what comes over is the change, not
// the queue, and this puts it on what's there now. Pure, for the tests.

/** `mine` with the change from `before` to `after` made to it. One that's
 *  gone from `mine` since stays gone, so nothing sent comes back; one
 *  that's new in `mine` stays, last. */
export function mergeQueue<T extends { id: string }>(mine: readonly T[], before: readonly T[], after: readonly T[]): T[] {
  const byId = (items: readonly T[]) => new Map(items.map((q) => [q.id, q]));
  const have = byId(mine);
  const was = byId(before);
  const now = byId(after);
  const kept = after.flatMap((q) => {
    const here = have.get(q.id);
    if (!here) return was.has(q.id) ? [] : [q];
    // What didn't change over there is as it is here (it may be on its way out).
    const from = was.get(q.id);
    return [from ? changed(here, from, q) : { ...here, ...q }];
  });
  return [...kept, ...mine.filter((q) => !was.has(q.id) && !now.has(q.id))];
}

/** `here` with the fields that differ between `from` and `to`: one taken off
 *  over there (its editor closed) comes off here. */
function changed<T extends object>(here: T, from: T, to: T): T {
  const out = { ...here };
  for (const k of Object.keys({ ...from, ...to }) as (keyof T)[]) {
    if (same(from[k], to[k])) continue;
    if (k in to) out[k] = to[k];
    else delete out[k];
  }
  return out;
}

/** Every queue with the messages open to edit in `window` closed again: it
 *  went, and its editor couldn't say so. Null when it had none open. */
export function closedEditors<T extends { editing?: string }>(queue: Readonly<Record<string, T[]>>, window: string): Record<string, T[]> | null {
  let had = false;
  const free = (q: T): T => {
    if (q.editing !== window) return q;
    had = true;
    const { editing: _e, ...rest } = q;
    return rest as T;
  };
  const next = Object.fromEntries(Object.entries(queue).map(([id, items]) => [id, items.map(free)]));
  return had ? next : null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
