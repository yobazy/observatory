// Sending what you put on a lead's card in Decisions: each answer to its
// question on the lead's desk (leadDeskActions.ts), and words that answer
// nothing as your own message, leaving the questions open.
import type { Answer } from "./inboxAnswers";
import { answerQuestions, sayToLead } from "./leadDeskActions";
import { goneFrom, leadPlan, type LeadPlan } from "./leadWaiting";
import { leadAsksNow } from "./decisions";
import type { Waiting } from "./waiting";

/** Whether it can still go, by the lead's desk read again: the numbers whose
 *  question was answered, taken off or reworded since; "moved" when that's
 *  all it answered. Other questions don't hold it back. */
export async function leadStanding(w: Waiting, a: Answer): Promise<number[] | "moved"> {
  const { answers } = leadPlan(w, a.picks, a.draft);
  if (!answers.length) return [];
  const now = await leadAsksNow(w.agent);
  // Can't read it: what's on screen is the best there is.
  if (now === undefined) return [];
  return now ? goneFrom(now, w, answers) : "moved";
}

/** Sends it, all in one message; what went. Throws when it didn't. `settle`
 *  false leaves the questions on its desk, for whoever watches it arrive. */
export async function sendLeadCard(w: Waiting, a: Answer, settle = true): Promise<LeadPlan> {
  const plan = leadPlan(w, a.picks, a.draft);
  if (plan.answers.length) await answerQuestions(w.agent, plan.answers, { say: plan.words, once: true, settle });
  else if (plan.words) await sayToLead(w.agent, plan.words);
  return plan;
}

/** Said once it went. `left`: its questions still open. */
export const leadSentLine = (name: string, plan: LeadPlan, of: number): string => {
  const left = of - plan.answers.length;
  if (!plan.answers.length) return `Sent to ${name} as a message. ${of === 1 ? "Its question is" : "Its questions are"} still open`;
  return `Answered ${name}${left ? `. ${left === 1 ? "1 question is" : `${left} questions are`} still open` : ""}`;
};
