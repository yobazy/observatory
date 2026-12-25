// "Request changes": none of the options, said so no thread takes it for a
// yes. Every decision is declined, then your words; the question leaves the
// queue until the thread asks again. Pure, tested in tests/homeDecideCard.test.mjs.
import { answerText, DECLINE, type Card } from "../replycard.ts";

export function changesText(card: Pick<Card, "asks">, feedback: string): string {
  const none = Object.fromEntries(card.asks.filter((a) => a.options.length).map((a) => [a.n, DECLINE]));
  return answerText(none, `None of these yet, and nothing here is approved. Please revise it, then ask me again.\n\nWhat to change: ${feedback.trim()}`);
}
