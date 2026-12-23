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
    // Unchanged over there: as it is here (it may be on its way out).
    return [same(was.get(q.id), q) ? here : { ...here, ...q }];
  });
  return [...kept, ...mine.filter((q) => !was.has(q.id) && !now.has(q.id))];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
