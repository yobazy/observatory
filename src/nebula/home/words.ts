// What a reply says about its question, in its own words: the goal and the
// next step when a line names them, what it recommends, and what you decided
// before. Nothing is made up: a reply that doesn't say has none. Pure, tested
// in tests/homeDecideCard.test.mjs.
import { optionText } from "../askOptions.ts";
import { withoutAdded } from "../addedLines.ts";
import { answersGiven } from "../openDecisions.ts";
import { CATCH_UP, DECLINE, readCard, suggested, type Ask, type Card } from "../replycard.ts";
import { clip } from "../movebrief.ts";

type Lines = readonly { n: number; kind: string; text: string; at?: number | null }[];

export const plain = (s: string) =>
  s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The line labelled `name` ("**Goal:** …", "- Next step: …"), without its label. */
function labelled(text: string, name: string): string | null {
  const m = new RegExp(`^[ \\t>]*(?:[-*]\\s+)?(?:\\*\\*|__)?${name}(?:\\*\\*|__)?\\s*:(?:\\*\\*|__)?[ \\t]*(\\S.*)$`, "im").exec(text);
  const said = m && plain(m[1].replace(/^(\*\*|__)/, ""));
  return said ? clip(said, 240) : null;
}

/** What the question is for: the goal its reply names, else what you asked. */
export function goalOf(card: Card | null, asked: string): { label: "Goal" | "You asked"; text: string } | null {
  const goal = card && labelled([card.headline ?? "", card.body, card.asksNote, card.details ?? ""].join("\n"), "goal");
  if (goal) return { label: "Goal", text: goal };
  const you = asked.trim() === CATCH_UP ? "" : plain(withoutAdded(asked));
  return you ? { label: "You asked", text: clip(you, 240) } : null;
}

export interface NextStep {
  label: "Next step" | "You last asked";
  text: string;
}

/** Where to pick a thread up: the next step its latest replies name, if you
 *  haven't asked for something since; else what you last asked for. An answer
 *  ("1 B") isn't that. */
export function nextStep(entries: Lines, prompts: readonly string[]): NextStep | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === "you" && withoutAdded(e.text).trim()) break;
    const step = e.kind === "claude" ? labelled(e.text, "next(?: step)?") : null;
    if (step) return { label: "Next step", text: step };
  }
  const picks = (i: number) => {
    const reply = entries.slice(0, i).reverse().find((e) => e.kind === "claude");
    if (!reply) return false;
    const given = (upTo: number) => Object.keys(answersGiven(entries.slice(0, upTo) as { n: number; kind: string; text: string }[])[reply.n] ?? {}).length;
    return given(i + 1) > given(i);
  };
  const said = entries.filter((e, i) => e.kind === "you" && withoutAdded(e.text).trim() && !picks(i)).pop()?.text ?? [...prompts].reverse().find((p) => !/^\s*\d+\s*:?\s*([A-Z]|decline)\b/.test(p));
  const text = said ? plain(withoutAdded(said)) : "";
  return text ? { label: "You last asked", text: clip(text, 240) } : null;
}

/** The last decision you gave this thread before reply `n`. */
export function lastDecision(entries: Lines, n: number): { question: string; answer: string } | null {
  const before = entries.filter((e) => e.n < n) as { n: number; kind: string; text: string }[];
  // Your message after that reply is what answered it.
  const upTo = entries.filter((e) => e.n < n || (e.n === n && e.kind === "you")) as typeof before;
  const given = answersGiven(upTo);
  const at = Object.keys(given)
    .map(Number)
    .filter((k) => k < n && Object.keys(given[k]).length)
    .sort((a, b) => b - a)[0];
  const reply = before.find((e) => e.n === at);
  if (!reply) return null;
  const [num, letter] = Object.entries(given[at]).sort(([a], [b]) => Number(b) - Number(a))[0];
  const ask = readCard(reply.text).asks.find((a) => a.n === Number(num));
  if (!ask) return null;
  const o = ask.options.find((x) => x.letter === letter);
  return { question: plain(ask.text), answer: o ? plain(o.label) : letter === DECLINE ? "None of them" : letter };
}

/** The letter its reply recommends for `ask`. Said, never picked for you. */
export const recommendedIn = (card: Card | null, ask: Ask): string | null => (card && suggested(card)[ask.n]) || null;

/** What was on screen when you looked: enough to say what's different. */
export interface Shown {
  /** contentOf the question. */
  of: string;
  /** The reply it was on. */
  n: number;
  asks: { n: number; text: string; options: { letter: string; text: string }[] }[];
  /** Each picture, and when its file was last written. */
  pics: Record<string, number>;
}

export const shownOf = (of: string, n: number, card: Card | null, pics: Record<string, number> = {}): Shown => ({
  of,
  n,
  asks: (card?.asks ?? []).map((a) => ({ n: a.n, text: plain(a.text), options: a.options.map((o) => ({ letter: o.letter, text: plain(optionText(o)) })) })),
  pics,
});

const quoted = (s: string) => `“${clip(s, 160)}”`;

/** What's different about the question since `was`, a line each. */
export function whatChanged(was: Shown, now: Shown): string[] {
  const out: string[] = [];
  const many = now.asks.length > 1 || was.asks.length > 1;
  for (const a of now.asks) {
    const old = was.asks.find((x) => x.n === a.n);
    const q = many ? `Question ${a.n}` : "The question";
    if (!old) {
      out.push(`${q} is new: ${quoted(a.text)}`);
      continue;
    }
    if (old.text !== a.text) out.push(`${q} now reads ${quoted(a.text)}. It was ${quoted(old.text)}`);
    const on = many ? ` in question ${a.n}` : "";
    for (const o of a.options) {
      const b = old.options.find((x) => x.letter === o.letter);
      if (!b) out.push(`Option ${o.letter}${on} is new: ${quoted(o.text)}`);
      else if (b.text !== o.text) out.push(`Option ${o.letter}${on} is now ${quoted(o.text)}. It was ${quoted(b.text)}`);
    }
    for (const b of old.options) if (!a.options.some((o) => o.letter === b.letter)) out.push(`Option ${b.letter}${on} is gone: ${quoted(b.text)}`);
  }
  for (const b of was.asks) if (!now.asks.some((a) => a.n === b.n)) out.push(`It no longer asks ${quoted(b.text)}`);
  for (const [path, at] of Object.entries(now.pics)) if (was.pics[path] > 0 && at > 0 && was.pics[path] !== at) out.push(`${path.split("/").pop()} was redrawn`);
  return out.length || was.n === now.n ? out : ["The thread replied again. The question reads the same"];
}
