// The form Claude Code asks you questions with (AskUserQuestion), as it draws
// it since 2.1.35x: a header row naming the questions, the current one lit,
// then one question, its numbered choices with a note under each, and a row
// for your own answer. No "Chat about this" row any more (question.ts reads
// the older form, which had one). Its header, choices and last page:
//
//     Ask  Runway ✔   Extras   Submit            Ask · Colour
//
//     Which toppings?                            Runway:  Under 3 months
//     ❯ 1. [ ] Mushrooms                         Extras:  Not answered
//              Sliced over the cheese.
//       2. [ ] Type something else               ❯ 1. Submit answers
//          Next                                    2. Cancel
//
//     ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel
import type { Choice, Question } from "./question";
import { CUT, isTall, RULE } from "./tallPrompt.ts";

/** One question of a form, or its last page, where the answers are sent. */
export interface Step {
  label: string;
  answered: boolean;
  /** The one on screen. On none of them when its colours couldn't be read. */
  now: boolean;
}

const HEADER = /^\s{0,3}Ask(?: · (?=\S)| {2}(?=\S)| ▸)/;
const FOOT = /(?:^|· )esc to cancel$/;
/** Rows a status line may take under the footer. */
const UNDER = 4;
const CHOICE = /^(\s*(?:❯\s*)?)(\d{1,2})\. (.+)$/;
const BOX = /^\[(.)\]\s+(.+)$/;
const OWN = "Type something else";
const ONWARD = /^(❯)?\s*(Next|Submit)$/;
/** Before the current question's name in the header, once read off its colours. */
const NOW = "▸";

/** A terminal cell, as xterm has it. */
type Cell = { isInverse(): number };

/** `rows` with ▸ before the form's current question, which its header shows
 *  only by swapping its colours. `cell` gives a row's column. */
export function markStep(rows: string[], cell: (row: number, col: number) => Cell | undefined): string[] {
  let at = rows.length - 1;
  while (at >= 0 && !/^\s{0,3}Ask {2}\S/.test(rows[at])) at--;
  // A narrow terminal wraps the names onto rows of their own.
  for (; at >= 0 && at < rows.length && rows[at].trim(); at++) {
    const text = rows[at];
    for (let col = 0; col < text.length - 1; col++) {
      if (text[col] !== " " || text[col + 1] === " " || !cell(at, col)?.isInverse()) continue;
      const out = [...rows];
      out[at] = `${text.slice(0, col)}${NOW}${text.slice(col + 1)}`;
      return out;
    }
  }
  return rows;
}

/** Where you are in a form, in words. Its last page is no question. */
export function stepLine(steps: Step[]): string {
  const count = steps.length - 1;
  const at = steps.findIndex((s) => s.now);
  if (at === count) return "Check your answers";
  return at < 0 ? `${count} questions` : `Question ${at + 1} of ${count}`;
}

/** The questions named in the header's rows. None for a lone question. */
function stepsOf(header: string): Step[] {
  const names = header.replace(HEADER, (m) => (m.endsWith(NOW) ? NOW : "")).replaceAll(NOW, `  ${NOW}`).trim().split(/\s{2,}/);
  return names.map((name) => {
    const label = name.replace(NOW, "");
    return { label: label.replace(/\s*✔$/, ""), answered: /✔$/.test(label), now: name.startsWith(NOW) };
  });
}

/** The question at the bottom of a screen, when it's in such a form.
 *  Undefined when it isn't. Null when it is and can't be answered with
 *  buttons: the mark is on your own answer, where digits are typed. */
export function askForm(screen: string[]): Question | null | undefined {
  const rows = screen.map((l) => l.trimEnd());
  let end = rows.length - 1;
  while (end >= 0 && !rows[end]) end--;
  let foot = end;
  while (foot >= 0 && end - foot < UNDER && !FOOT.test(rows[foot].trim())) foot--;
  if (foot < 0 || !FOOT.test(rows[foot].trim())) return undefined;

  // The choices, up from the footer: numbers in one column, counting down.
  // The rows between two are the upper one's note.
  const found: { mark: boolean; key: string; label: string; under: string[] }[] = [];
  let under: string[] = [];
  let col = -1;
  let i = foot - 1;
  for (; i >= 0 && !RULE.test(rows[i]); i--) {
    const m = rows[i].match(CHOICE);
    if (m && (col < 0 || (m[1].length === col && Number(m[2]) === Number(found[0].key) - 1))) {
      col = m[1].length;
      found.unshift({ mark: m[1].includes("❯"), key: m[2], label: m[3].trim(), under });
      under = [];
      if (m[2] === "1") break;
    } else if (rows[i].trim()) under.unshift(rows[i].trim());
  }
  if (found[0]?.key !== "1") return undefined;

  let head = i - 1;
  while (head >= 0 && !RULE.test(rows[head]) && !HEADER.test(rows[head])) head--;
  // Under a rule, or the top row left of it: else it's the agent's prose.
  const headed = head >= 0 && HEADER.test(rows[head]) && (head === 0 || RULE.test(rows[head - 1]) || !rows[head - 1]);
  const last = found[found.length - 1];
  const own = last.label.replace(BOX, "$2") === OWN || headed;
  if (!own) return undefined;

  let from = headed ? head : i;
  while (headed && from < i && rows[from]) from++;
  const header = headed ? rows.slice(head, from).join("   ") : "";
  const steps = stepsOf(header);
  const several = headed ? !/^\s*Ask ·/.test(header) : /to switch/.test(rows[foot]);
  const text = headed ? rows.slice(from, i).map((r) => r.replace(/^\s*│ ?/, "").trim()).filter(Boolean) : paragraphAbove(rows, i);
  const extra = several && headed ? { steps } : {};
  const cut = !headed && isTall(rows) ? { detail: [CUT] } : {};

  // The last page: what you answered, and whether to send it.
  if (found.length === 2 && found[0].label === "Submit answers")
    return {
      prompt: "Send these answers?",
      detail: text.map((t) => t.replace(/:\s+/, ": ")),
      ...extra,
      choices: found.map((c) => ({ key: c.key, label: c.label, selected: c.mark })),
    };
  if (last.mark) return null;

  const boxes = found.some((c) => BOX.test(c.label));
  const onward = boxes ? last.under.map((t) => t.match(ONWARD)).find(Boolean) : null;
  // With the mark on Next, digits and Tab do nothing: ↑ to the row, then space.
  const parked = !!onward?.[1];
  const choices: Choice[] = found.map((c, n) => {
    const box = c.label.match(BOX);
    const typed = c === last;
    const note = typed ? "" : c.under.join(" ");
    const up = Array<string>(found.length - n).fill("\x1b[A");
    return {
      key: c.key,
      label: box ? box[2] : c.label,
      selected: c.mark,
      ...(parked ? { keys: typed ? up : [...up, " "] } : {}),
      ...(note ? { note } : {}),
      ...(box ? { checked: box[1] !== " " } : {}),
      ...(several || boxes || typed ? { stays: true } : {}),
      ...(typed ? { typed: true } : {}),
    };
  });
  if (boxes)
    choices.push({
      key: "next",
      label: onward?.[2] ?? "Next",
      selected: parked,
      // Tab goes to the next question, but on a lone one only to Submit.
      keys: parked ? ["\r"] : several ? ["\t"] : ["\t", "\r"],
      ...(several ? { stays: true } : {}),
    });
  return { prompt: text.join(" "), ...cut, ...extra, choices };
}

/** The question, when the header above it has gone off a full-screen CLI's
 *  screen: the rows over the choices, up to a blank one. */
function paragraphAbove(rows: string[], first: number): string[] {
  const out: string[] = [];
  for (let j = first - 1; j >= 0 && (rows[j].trim() || !out.length) && !RULE.test(rows[j]); j--) {
    const t = rows[j].replace(/^\s*│ ?/, "").trim();
    if (t) out.unshift(t);
  }
  return out;
}
