// What sent pastes' files hold, as their chips in the Read view read them
// (SentBody.tsx). Only an answer is kept: a file's text, or null when the
// machine said there's no such file. A read that failed, because a pc
// thread's machine was unreachable, say, keeps nothing, so the next ask
// tries again. Whoever shows one is told when it arrives. Pure, so its
// tests run under Node.

/** A file's text, null when it isn't there, undefined while unknown. */
export type PasteText = string | null | undefined;

const texts = new Map<string, string | null>();
const asking = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

/** What's known of `path` now. */
export const pasteText = (path: string): PasteText => texts.get(path);

/** Told whenever a paste's text arrives. */
export function onPasteText(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Ask `read` for `path` unless it's known or being asked already. A read
 *  that throws leaves it unknown. */
export function loadPasteText(path: string, read: () => Promise<string | null>): Promise<void> {
  if (texts.has(path)) return Promise.resolve();
  const busy = asking.get(path);
  if (busy) return busy;
  const go = read().then(
    (got) => {
      texts.set(path, got);
      if (texts.size > 200) texts.delete(texts.keys().next().value!);
      listeners.forEach((l) => l());
    },
    () => {},
  );
  const done = go.finally(() => asking.delete(path));
  asking.set(path, done);
  return done;
}
