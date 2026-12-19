// The window's words in a marked moment (moments.ts), within a length: what's
// open over the app first, since dialogs come last in the page, then the
// page's start and end.

/** How much of the window's text a moment keeps. */
export const TEXT_MAX = 12_000;

/** `text` in at most `max` characters, the cut taken out of its middle: a
 *  long chat's prompt is at its end. The end gets the larger share. */
export function cutMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const gap = "\n[…]\n";
  const room = Math.max(0, max - gap.length);
  const head = Math.floor(room / 3);
  return text.slice(0, head) + gap + text.slice(text.length - (room - head));
}

/** The open dialogs' text, then the page's in the room they leave. */
export function fitText(dialogs: string[], page: string, max = TEXT_MAX): string {
  const over = dialogs.map((d) => d.trim()).filter(Boolean).join("\n\n");
  if (!over) return cutMiddle(page, max);
  // Always some of the page, however long a dialog runs.
  const first = `Open over the app:\n${cutMiddle(over, Math.floor((max * 3) / 4))}\n\nThe window:\n`;
  return first + cutMiddle(page, max - first.length);
}

const OVER = '[role="dialog"], [role="alertdialog"], [role="menu"]';

/** What the window says now. The moment's own card isn't part of it. */
export function windowText(): string {
  const open = [...document.querySelectorAll<HTMLElement>(OVER)].filter((el) => !el.closest(".moment-card, [inert]") && !el.parentElement?.closest(OVER));
  return fitText(open.map((el) => el.innerText), document.body.innerText);
}
