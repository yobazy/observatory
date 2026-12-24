// The phone being put away: what's still to finish does before the sockets
// close (boot.ts), such as a task Home was holding. iOS gives an app only a
// few seconds, so they close after GRACE_MS all the same.

export const GRACE_MS = 4_000;

type Last = () => Promise<unknown> | null;
const lasts = new Set<Last>();
let away = 0;
/** Still to close, and since when. */
let waiting: { close: () => void; since: number } | null = null;

/** Have `f` run as the app is put away; what it returns is waited for. */
export function beforeAway(f: Last): () => void {
  lasts.add(f);
  return () => void lasts.delete(f);
}

/** Put away: `close` at once when nothing is left to finish. */
export function putAway(close: () => void) {
  const mine = ++away;
  const left = [...lasts].map((f) => f()).filter((p) => p !== null);
  if (!left.length) return close();
  waiting = { close, since: Date.now() };
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise((done) => (timer = setTimeout(done, GRACE_MS)));
  void Promise.race([Promise.allSettled(left), late]).then(() => {
    clearTimeout(timer);
    if (mine !== away) return;
    waiting = null;
    close();
  });
}

/** Back before that: they stay open. Unless iOS had stopped the app before
 *  they could close: they're dead by now, so they close for fresh ones. */
export function back() {
  away++;
  const w = waiting;
  waiting = null;
  if (w && Date.now() - w.since > GRACE_MS) w.close();
}
