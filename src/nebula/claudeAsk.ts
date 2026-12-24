// Claude Code's question card (AskUserQuestion) as 2.1.358 draws it, read off
// its screen. It used to end in "Chat about this" (question.ts putToYou);
// now it opens with "Ask" and its questions' names, under a rule:
//
//   ──────────────────────────────────────────────
//     Ask  Runway ✔   Trade-offs   Submit          (one question: Ask · Runway)
//
//     Which would you accept?                      (behind a │ when it wraps)
//     ❯ 1. [ ] Contract
//              Six months.
//       2. [✔] Type something else                 (your own words, once typed)
//          Next                                    (or Submit; only with boxes)
//     +1 more option                               (what a short terminal hides)
//
//     ↑/↓ to navigate · space to toggle · esc to cancel
import type { Choice, Question } from "./question.ts";
import { RULE } from "./tallPrompt.ts";

const HEAD = /^\s*Ask(?: · (\S.*)|\s{2,}(\S.*))$/;
const ROW = /^\s*([❯↑↓])?\s*(\d{1,2})\. (?:\[(.)\] )?(.+)$/;
const ONWARD = /^\s*(❯)?\s+(Next|Submit)$/;
const MORE = /^\s*\+(\d+) more options?$/;
const FOOT = /^\s*(?:↑\/↓|enter|space) to /;
/** With a draft in its message box, the card takes no keys: they'd be typed
 *  into the draft. */
const LOCKED = /^\s*Send or clear your message to answer\b/;
const REVIEW = "Submit answers";
const [UP, DOWN] = ["\x1b[A", "\x1b[B"];

/** The card on `screen`: undefined when there's none, null when there is but
 *  it can't be answered with keys as it stands (it's locked, or your own
 *  answer is being typed on it). */
export function claudeAsk(screen: string[]): Question | null | undefined {
  let top = screen.length - 1;
  while (top > 0 && !(HEAD.test(screen[top]) && RULE.test(screen[top - 1]))) top--;
  if (top <= 0) return undefined;
  const rows = screen.slice(top).map((l) => l.trimEnd());
  const first = rows.findIndex((l) => ROW.test(l));
  if (first < 0) return undefined;
  const foot = rows.findIndex((l, n) => n > first && (FOOT.test(l) || LOCKED.test(l)));
  if (foot < 0) return undefined;
  if (LOCKED.test(rows[foot])) return null;
  // Its hints are the last thing on screen, wrapped in a narrow one.
  if (!/\besc\s+to\s+cancel$/.test(rows.slice(foot).filter(Boolean).join(" "))) return undefined;

  const choices: (Choice & { under: string[] })[] = [];
  let onward: { label: string; marked: boolean } | null = null;
  let more = 0;
  for (const l of rows.slice(first, foot)) {
    const row = ROW.exec(l);
    const last = choices[choices.length - 1];
    if (row && Number(row[2]) === (last ? Number(last.key) + 1 : Number(row[2]))) {
      const box = row[3];
      choices.push({ key: row[2], label: row[4], selected: row[1] === "❯", ...(box ? { checked: box !== " " } : {}), under: [] });
    } else if (last?.checked !== undefined && ONWARD.test(l)) {
      const [, mark, label] = ONWARD.exec(l)!;
      onward = { label, marked: !!mark };
    } else if (MORE.test(l)) more = Number(MORE.exec(l)![1]);
    else if (l) last.under.push(l.trim());
  }

  const [, only, several] = HEAD.exec(rows[0])!;
  // Several questions' names wrap in a narrow terminal, up to a blank row.
  const gap = rows.indexOf("");
  const inHead = several && gap > 0 && gap < first ? gap : 1;
  const tabs = several ? [several, ...rows.slice(1, inHead)].flatMap((l) => l.trim().split(/\s{2,}/)).join(" · ") : "";
  const said = rows.slice(inHead, first).map((l) => l.replace(/^\s*│\s?/, "").trim()).filter(Boolean);
  if (choices[0].label === REVIEW)
    return { prompt: "Submit these answers?", detail: [tabs || only, "", ...said], choices: choices.map(({ under: _, ...c }) => c) };

  // The last row is for your own words, unless it's one of those hidden.
  const own = more > Number(choices[0].key) - 1 ? -1 : choices.length - 1;
  const at = choices.findIndex((c) => c.selected);
  // On your own line, digits would land in your answer, not pick a choice.
  if ((at < 0 && !onward?.marked) || (own >= 0 && at === own)) return null;
  const asked = choices.map(({ under, ...c }, n): Choice => {
    const typed = n === own;
    // With the mark on Next, digits do nothing: go up to the box instead. To
    // your own row by arrows too, since its digit would untick your words.
    const byArrows = onward?.marked ? Array<string>(choices.length - n).fill(UP) : typed && onward ? Array<string>(n - at).fill(DOWN) : null;
    return {
      ...c,
      ...(typed ? { label: [c.label, ...under].join(" "), typed } : under.length ? { note: under.join(" ") } : {}),
      ...(byArrows ? { keys: typed ? byArrows : [...byArrows, " "] } : {}),
      ...(several || typed || c.checked !== undefined ? { stays: true } : {}),
    };
  });
  if (onward) {
    const hidden = own < 0 ? more - (Number(choices[0].key) - 1) : 0;
    const down = onward.marked ? 0 : choices.length - at + hidden;
    asked.push({
      key: "next",
      label: onward.label,
      selected: onward.marked,
      keys: [...Array<string>(down).fill(DOWN), "\r"],
      ...(several ? { stays: true } : {}),
    });
  }
  const detail = [...(tabs ? [tabs] : []), ...(more ? [`${more} more in the terminal`] : [])];
  return { prompt: said.join(" "), ...(detail.length ? { detail } : {}), choices: asked };
}
