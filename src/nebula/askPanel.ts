// The parts of Claude Code's permission panel, as it rules them off: a rule,
// what it is ("Bash command", then what for), a dashed rule, the thing itself,
// a dashed rule, and what it adds under that. question.ts flattens the same
// rows into `detail`; here a row keeps its bar and indent, which say whether
// "to: sam@…" is a connector's field or a line in the message it would send.
import { DASHES, RULE } from "./tallPrompt.ts";

/** A script's row behind the bar Claude Code draws down its left, with its
 *  indents. A box's row has a bar at both ends. */
export const GUTTER = /^\s*│ ?(.*[^\s│])\s*$/;
/** The same with nothing after the bar. */
const BARE = /^\s*│\s*$/;

/** A row of what's asked about; `bar` when it's behind Claude Code's bar. */
export interface PanelRow {
  text: string;
  bar: boolean;
}

export interface AskPanel {
  /** "Bash command", then what for. Empty when it's off the screen. */
  head: string[];
  body: PanelRow[];
  /** What's under the second dashed rule: a warning, or a tool's own words. */
  foot: string[];
  /** Its top is off the screen, so `body` may start partway. */
  cut?: true;
}

/** The rows under the thing itself, and over it. */
const FOOT = 40;
const HEAD = 8;

const rowOf = (l: string): PanelRow => {
  const bar = GUTTER.exec(l);
  return bar ? { text: bar[1], bar: true } : BARE.test(l) ? { text: "", bar: true } : { text: l.trim(), bar: false };
};
const words = (lines: string[]) => lines.map((l) => rowOf(l).text.trim()).filter(Boolean);

/** The panel whose last row above the question is `from`; undefined when it
 *  isn't ruled off this way. */
export function panelOn(lines: string[], from: number): AskPanel | undefined {
  const up = (start: number, most: number, stop: (l: string) => boolean) => {
    let k = start;
    while (k >= 0 && start - k <= most && !stop(lines[k])) k--;
    return k >= 0 && start - k > most ? null : k;
  };
  const either = (l: string) => DASHES.test(l) || RULE.test(l);
  const low = up(from, FOOT, either);
  if (low === null || low < 0 || !DASHES.test(lines[low])) return undefined;
  const high = up(low - 1, Infinity, either)!;
  if (high >= 0 && !DASHES.test(lines[high])) return undefined;
  const top = high < 0 ? -1 : up(high - 1, HEAD, either);
  const framed = top !== null && top >= 0 && RULE.test(lines[top]);
  // Rows over the dashed rule that aren't a whole head: the rule may be a line
  // of the command, and those rows its start. Drawn as it is, they show.
  if (!framed && high >= 0 && lines.slice(Math.max(0, high - HEAD), high).some((l) => l.trim())) return undefined;
  const body = lines.slice(high + 1, low).map(rowOf);
  while (body.length && !body[0].text) body.shift();
  while (body.length && !body[body.length - 1].text) body.pop();
  return {
    head: framed ? words(lines.slice(top + 1, high)) : [],
    body,
    foot: words(lines.slice(low + 1, from + 1)),
    ...(framed ? {} : { cut: true }),
  };
}
