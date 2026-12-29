// A passage of a reply said something about, and the thread's turns for the
// outline beside it. Pure, as replycard.ts is.
import { withoutAdded } from "./addedLines.ts";
import { yourWords } from "./leadDesk.ts";
import { onlyAnswers, readCard, replyQuote, type Tone } from "./replycard.ts";

/** How much of a passage goes with what you say about it. */
export const PASSAGE_MAX = 600;

/** `passage` as it's sent, and what's left off its end ("" when it all goes). */
export function cutPassage(passage: string, max = PASSAGE_MAX): { sent: string; rest: string } {
  const all = passage.trim();
  if (all.length <= max) return { sent: all, rest: "" };
  const sent = all.slice(0, max - 1).trimEnd();
  return { sent: `${sent}…`, rest: all.slice(sent.length) };
}

/** What "Reply about this" sends: the passage you selected in a reply,
 *  quoted, then what you said about it. */
export function passageText(passage: string, said: string, max = PASSAGE_MAX): string {
  const quoted = cutPassage(passage, max)
    .sent
    .split("\n")
    .map((l) => `> ${l}`.trimEnd())
    .join("\n");
  return `About this part of your reply:\n${quoted}\n\n${said.trim()}`;
}

/** The thread's turns for the outline beside it: each of your messages,
 *  and how the last reply to it ended (its verdict, else its worst chip). */
export function turnsOf(entries: { n: number; kind: string; text: string }[]): { n: number; prompt: string; tone: Tone | null }[] {
  const out: { n: number; prompt: string; tone: Tone | null }[] = [];
  for (const e of entries) {
    if (e.kind === "you") out.push({ n: e.n, prompt: replyQuote(e.text, 60), tone: null });
    else if (e.kind === "claude" && out.length) {
      const c = readCard(e.text);
      const worst = (["bad", "wait", "done", "idle"] as Tone[]).find((t) => c.chips.some((x) => x.tone === t)) ?? null;
      const tone = c.verdict?.tone ?? worst;
      if (tone) out[out.length - 1].tone = tone;
    }
  }
  return out;
}

/** What a thread stopped on to ask in its terminal: what you asked (not what
 *  Observatory told a lead in between), and the last thing it said before
 *  the prompt came up. */
export function promptContext(entries: { n: number; kind: string; text: string }[]): { asked: string; said: string } {
  const asked = [...entries].reverse().find((e) => e.kind === "you" && !onlyAnswers(e.text) && yourWords(e.text));
  // Only what it said since you last spoke: the card you just answered
  // isn't where it stands now.
  const lastYou = [...entries].reverse().find((e) => e.kind === "you")?.n ?? -1;
  const said = [...entries].reverse().find((e) => e.kind === "claude" && e.n > lastYou);
  return { asked: withoutAdded(yourWords(asked?.text ?? "")), said: said?.text ?? "" };
}

/** Each reply's answer: your next message after it, by the reply's number. */
export function messageAfter(entries: readonly { n: number; kind: string; text: string }[]): Map<number, string> {
  const out = new Map<number, string>();
  let next: string | null = null;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === "you") next = e.text;
    else if (e.kind === "claude" && next !== null) out.set(e.n, next);
  }
  return out;
}
