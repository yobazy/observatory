// A long message of yours in the Read view: a lead's brief or a pasted log
// runs to screens, so it shows its first lines and opens when asked. Decided
// from the text alone, so a row's first layout is already its folded one.
// Kept free of the app so its tests run under plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/native-chat/transcript/folding/native-chat-user-message-fold.ts

/** The lines a folded message shows (styles: `.rd-long`). */
export const FOLD_SHOWS = 9;
/** A message folds when it runs past this many lines: enough over what it
 *  would show that opening it is worth a click. */
export const FOLD_OVER = 14;
/** About what fits on a line of your bubble at the reader's usual width. */
const LINE_CHARS = 60;

/** How many lines `text` takes, each of its own lines wrapping as it must. */
export function messageLines(text: string): number {
  let lines = 0;
  for (const line of text.split("\n")) lines += Math.max(1, Math.ceil(line.length / LINE_CHARS));
  return lines;
}

/** Whether a message this long shows folded. */
export const foldsMessage = (text: string): boolean => messageLines(text) > FOLD_OVER;

/** The messages you opened, by thread and entry, for as long as the app
 *  runs: a row drawn again (its turn folded and opened, the thread left and
 *  come back to) keeps what you did. The oldest go past `KEPT`. */
const KEPT = 512;
const opened = new Set<string>();

export const messageOpen = (id: string): boolean => opened.has(id);

export function setMessageOpen(id: string, open: boolean) {
  opened.delete(id);
  if (!open) return;
  opened.add(id);
  if (opened.size > KEPT) opened.delete(opened.values().next().value as string);
}
