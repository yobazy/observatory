// When the apps tell the assistant's home what their machines have
// (`assistant_note_machines`): the Mac (assistantNote.ts) and the phone
// (mobile/src/nebula/assistant.ts) alike. When it changes, at most once a
// minute; again after a reconnect, since the serve may have restarted; and
// unchanged every ten minutes, so "last heard from" stays true. Pure, so its
// tests run under Node.

/** How often its home hears of a change, at most. */
export const CHANGED_MS = 60_000;
/** How often it hears that nothing changed. */
export const SAME_MS = 10 * 60_000;

/** What was last told: what, and when. */
export interface Told {
  key: string;
  at: number;
}

export const nothingTold = (): Told => ({ key: "", at: 0 });

/** Out of reach: whatever was told is told again once it's back. */
export function lostTouch(told: Told) {
  told.key = "";
}

/** Tell `key` when it's due and go on telling it, until the returned stop.
 *  `send` gets the time it goes at; one that fails is tried again in a
 *  minute. */
export function keepTelling(told: Told, key: string, send: (at: number) => Promise<unknown>): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const next = () => {
    const wait = told.at + (told.key === key ? SAME_MS : CHANGED_MS) - Date.now();
    if (wait <= 0) return tell();
    timer = setTimeout(tell, wait);
  };
  const tell = () => {
    const at = Date.now();
    told.key = key;
    told.at = at;
    Promise.resolve()
      .then(() => send(at))
      .catch(() => {
        // Unless something newer went meanwhile.
        if (told.at === at) lostTouch(told);
      })
      .finally(() => {
        if (!stopped) next();
      });
  };
  next();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
