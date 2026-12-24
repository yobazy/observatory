// A permission prompt taller than the terminal it's drawn in: Claude Code
// asking to run a 65-line script. The panel's top, which says what it's
// asking about, has gone off the screen, and all that's left there is the
// end of the script and "Do you want to proceed?". Shared by the desktop's
// and the phone's screen readers and the question reader (question.ts).

/** The rule or box top a permission panel starts under. */
export const RULE = /^\s*[╭─━]{3}[─━╮]*\s*$/;
/** The dashed rules Claude Code draws round what it's asking about. */
export const DASHES = /^\s*[╌╍┄┅┈┉]{3,}\s*$/;
/** Its own word, under the choices, that the panel's top is off the screen. */
const MORE = /^\s*↑ \d+ more lines?(?: · \+\d+ more options?)?\s*$/;
/** Leads what's left of a panel whose top can't be read back. */
export const CUT = "The top of this is cut off. Open its terminal to read all of it.";

/** The rows an off-screen terminal keeps above its screen, to find a tall
 *  panel's top in. */
export const SCROLLBACK = 500;

/** Whether the screen ends in a prompt that says its top is off the screen. */
export const isTall = (rows: string[]): boolean => rows.slice(-8).some((r) => MORE.test(r));

/** Where the screen starts in all the rows a terminal kept: its last
 *  `height`, or further up at the top of the panel when a tall prompt's is
 *  there. A full-screen CLI keeps nothing above its screen, so then it isn't. */
export function screenStart(rows: string[], height: number): number {
  const start = Math.max(0, rows.length - height);
  if (!isTall(rows)) return start;
  for (let i = start; i >= 0; i--) if (RULE.test(rows[i])) return i;
  return start;
}

/** A panel's rows as a line saying what it is ("Bash command · Rewrite the
 *  header copy") and the thing itself. */
export function aboutOf(detail: string[]): { about: string | null; body: string[] } {
  if (detail[0] === CUT) return { about: CUT, body: detail.slice(1) };
  // A panel's header is a few words, letters only ("Edit file"). Anything
  // else on top is part of what's asked about.
  if (!/^[A-Za-z][A-Za-z ]{1,38}$/.test(detail[0] ?? "")) return { about: null, body: detail };
  // The rows right under it say what for, up to a blank one.
  const gap = detail.indexOf("");
  const head = gap > 0 && gap <= 4 ? gap : 1;
  const [name, ...why] = detail.slice(0, head);
  const body = detail.slice(head);
  while (body.length && !body[0]) body.shift();
  return { about: why.length ? `${name} · ${why.join(" ")}` : name, body };
}
