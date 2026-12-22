// A long message of yours in the Read view: a lead's brief or a pasted log
// runs to screens, so it shows its first lines (nine: `.rd-long` in
// sent.css) and opens when asked. Decided from the text alone, so a row's
// first layout is already its folded one; the row drops the fold if the
// text turns out to fit (a wide window). Kept free of the app so its tests
// run under plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/native-chat/transcript/folding/native-chat-user-message-fold.ts

/** A message folds when it runs past this many lines: enough over the nine
 *  it would show that opening it is worth a click. */
const FOLD_OVER = 14;
/** About what fits on a line of your bubble at the reader's usual width. */
const LINE_CHARS = 60;

/** Whether a message this long shows folded: by the lines it takes, each of
 *  its own lines wrapping as it must and an empty one counting. */
export function foldsMessage(text: string): boolean {
  let lines = 0;
  for (const line of text.split("\n")) lines += Math.max(1, Math.ceil(line.length / LINE_CHARS));
  return lines > FOLD_OVER;
}

/** The messages you opened, by thread and entry, for as long as the app
 *  runs: a row drawn again (its turn folded and opened, the thread left and
 *  come back to) keeps what you did. The oldest go past `KEPT`. */
const KEPT = 512;
const opened = new Set<string>();
const watchers = new Set<() => void>();

export const messageOpen = (id: string): boolean => opened.has(id);

/** Open or fold message `id`; its row hears of it (`onMessageOpen`), so
 *  Find can open the one its match is in. */
export function setMessageOpen(id: string, open: boolean) {
  if (opened.has(id) === open) return;
  if (open) {
    opened.add(id);
    if (opened.size > KEPT) opened.delete(opened.values().next().value as string);
  } else opened.delete(id);
  for (const w of [...watchers]) w();
}

export function onMessageOpen(fn: () => void): () => void {
  watchers.add(fn);
  return () => void watchers.delete(fn);
}
