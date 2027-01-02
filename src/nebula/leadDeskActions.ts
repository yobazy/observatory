// What you do on a lead's desk (S149), sent to its thread: an answer tied to
// its question, "more context", and your own words. Each carries the
// lines held for the lead (S150), so it answers from how things are now.
// Through enqueue(), so a busy lead gets it when its turn ends and one that's
// asleep wakes for it, on any machine.
import { pressedSend } from "./appSaid";
import { answerLine, answerWords, unclearLine, type DeskQuestion } from "./leadDesk";
import { withHeldLines } from "./leadBook";
import { noteDid, noteSent } from "./leadDeskStore";
import { COMMAND } from "./leadWaiting";
import { withHeld } from "./leadWake";
import { hasRecord } from "./leadTell";
import { projectLead, tell } from "./leadRunner";
import { NO_ANSWER } from "./inboxAnswers";
import { enqueue } from "./queue";
import { readCard } from "./replycard";
import { recordResolved } from "./resolvedStore";
import { getState } from "./store";
import { inOrder } from "./talkSends";
import type { Agent } from "./types";

/** [observatory] lines to a lead: batched with its others when this app
 *  runs it, else (another machine's own lead) straight to its thread. */
async function line(agent: Agent, lines: string[]) {
  if (projectLead(agent.id)) {
    if (!(await tell(agent.id, lines))) throw new Error("the lead didn't get it");
    return;
  }
  await enqueue(getState().agents[agent.id] ?? agent, lines.join("\n"), { stay: true });
}

/** Answer questions, a line each in one message, under `say`, your own words:
 *  all of it goes, or none. `pick` is an option's letter, your own words, or
 *  "decline". Kept under Decisions' Resolved as any answer is. `once`: the questions leave the desk when it's
 *  gone, not at the click, for a card that shows it on its way; `settle`
 *  false leaves that to the caller, for when the lead is seen to have it. */
export async function answerQuestions(agent: Agent, answers: readonly { q: DeskQuestion; pick: string; note: string }[], { say = "", once = false, settle = true } = {}) {
  const said = inWords(answers);
  if (!said.length) return;
  if (!once) for (const { q, words } of said) noteSent(agent.id, q, words);
  const lines = said.map(({ q, words }) => answerLine(q, words));
  const alone = COMMAND.test(say);
  try {
    // Take the choice off the desk immediately. Only delivery waits for
    // a previous message or a switch still looking up the thread.
    await inOrder(agent.id, async () => {
      if (say && !alone) await sayToLead(agent, say, undefined, lines);
      else await line(agent, lines);
    });
  } catch (e) {
    for (const { q } of said) noteSent(agent.id, q, undefined);
    throw e;
  }
  if (settle) settleAnswers(agent, answers);
  // By itself, once the answers are in: they stand if it fails.
  if (alone) await sayToLead(agent, say);
}

const inWords = <A extends { q: DeskQuestion; pick: string; note: string }>(answers: readonly A[]) => answers.map((a) => ({ ...a, words: answerWords(a.q, a.pick, a.note) })).filter((a) => a.words);

/** Those questions leave its desk, answered, and go under Resolved. */
export function settleAnswers(agent: Pick<Agent, "id" | "name">, answers: readonly { q: DeskQuestion; pick: string; note: string }[]) {
  const said = inWords(answers);
  if (!said.length) return;
  for (const { q, words } of said) noteSent(agent.id, q, words);
  noteDid(agent.id, said.map(({ q, words }) => answerLine(q, words)));
  recordResolved(
    { id: agent.id, name: agent.name, card: { ...readCard(""), asks: said.map(({ q }, i) => ({ n: i + 1, text: q.text, options: q.options })) }, earlier: [], prompt: null },
    { ...NO_ANSWER, picks: Object.fromEntries(said.map(({ pick }, i) => [i + 1, pick])), draft: said[0].note },
  );
}

/** You don't follow a question: the lead asks it again with the background. */
export async function askContext(agent: Agent, q: DeskQuestion) {
  noteSent(agent.id, q, null);
  try {
    await inOrder(agent.id, () => line(agent, [unclearLine(q)]));
  } catch (e) {
    noteSent(agent.id, q, undefined);
    throw e;
  }
}

/** Your own words to a lead, with what was held for it; `lines`: answers that
 *  go along. */
export async function sayToLead(agent: Agent, words: string, turnEndedAt?: number | null, lines: string[] = []): Promise<"sent" | "queued"> {
  const say = (held: string[]) => {
    const text = withHeld(words, [...lines, ...held]);
    pressedSend(agent.id, text);
    return enqueue(getState().agents[agent.id] ?? agent, text, { stay: true, turnEndedAt });
  };
  return hasRecord(agent.id) && !COMMAND.test(words) ? withHeldLines(agent.id, say) : say([]);
}
