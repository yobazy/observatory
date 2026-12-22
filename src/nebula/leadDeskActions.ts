// What you do on a lead's desk (S149), sent to its thread: an answer tied to
// its question, "put it more plainly", and your own words. Each carries the
// lines held for the lead (S150), so it answers from how things are now.
// Through enqueue(), so a busy lead gets it when its turn ends and one that's
// asleep wakes for it, on any machine.
import { answerLine, answerWords, unclearLine, type DeskQuestion } from "./leadDesk";
import { withHeldLines } from "./leadBook";
import { noteDid, noteSent } from "./leadDeskStore";
import { withHeld } from "./leadWake";
import { hasRecord } from "./leadTell";
import { projectLead, tell } from "./leadRunner";
import { NO_ANSWER } from "./inboxAnswers";
import { enqueue } from "./queue";
import { readCard } from "./replycard";
import { recordResolved } from "./resolvedStore";
import { getState } from "./store";
import type { Agent } from "./types";

/** One [observatory] line to a lead: batched with its others when this app
 *  runs it, else (another machine's own lead) straight to its thread. */
async function line(agent: Agent, text: string) {
  if (projectLead(agent.id)) {
    if (!(await tell(agent.id, [text]))) throw new Error("the lead didn't get it");
    return;
  }
  await enqueue(getState().agents[agent.id] ?? agent, text, { stay: true });
}

/** Answer a question: `pick` is an option's letter, your own words, or
 *  "decline". Kept under Decisions' Resolved as any answer is. */
export async function answerQuestion(agent: Agent, q: DeskQuestion, pick: string) {
  const words = answerWords(q, pick);
  if (!words) return;
  noteSent(agent.id, q, words);
  const text = answerLine(q, words);
  try {
    await line(agent, text);
  } catch (e) {
    noteSent(agent.id, q, undefined);
    throw e;
  }
  noteDid(agent.id, [text]);
  recordResolved(
    { id: agent.id, name: agent.name, card: { ...readCard(""), asks: [{ n: 1, text: q.text, options: q.options }] }, earlier: [], prompt: null },
    { ...NO_ANSWER, picks: { 1: pick } },
  );
}

/** You don't follow a question: the lead words the same one again. */
export async function askPlainly(agent: Agent, q: DeskQuestion) {
  noteSent(agent.id, q, null);
  try {
    await line(agent, unclearLine(q));
  } catch (e) {
    noteSent(agent.id, q, undefined);
    throw e;
  }
}

/** "/model opus" or "! git status": the CLI takes the line as it is, so nothing goes along with it. */
const COMMAND = /^(?:\/[\w:-]+(?:\s|$)|!)/;

/** Your own words to a lead, with what was held for it. */
export async function sayToLead(agent: Agent, words: string, turnEndedAt?: number | null): Promise<"sent" | "queued"> {
  const say = (held: string[]) => enqueue(getState().agents[agent.id] ?? agent, withHeld(words, held), { stay: true, turnEndedAt });
  return hasRecord(agent.id) && !COMMAND.test(words) ? withHeldLines(agent.id, say) : say([]);
}
