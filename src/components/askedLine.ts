// What a waiting thread asks, in the one line that Decisions' list and Home's
// "Needs you" both give it.
import { useMemo } from "react";
import type { Waiting } from "../nebula/decisions";
import { firstQuestion } from "../nebula/inboxAnswers";
import { withoutFences } from "../nebula/replyBlocks";
import { promptLine } from "../nebula/resolvedDecisions";
import { useTerminalAsk } from "./terminalAsk";

/** `held`: it has moved on, so its screen no longer says. */
export function useAskedLine({ agent, card, prompt, said, asked, earlier }: Waiting, held = false): string {
  const about = useMemo(() => (prompt ? promptLine(said, asked) : ""), [prompt, said, asked]);
  // The command or file it asks about, once its screen is read.
  const ask = useTerminalAsk(agent, prompt && !held);
  if (prompt) return ask ?? about;
  const q = firstQuestion(card);
  if (q) return q.text;
  if (earlier.length) return "Decisions left open earlier";
  return (withoutFences(card?.asksNote ?? "").split("\n").find((l) => l.trim()) ?? "Waits on your reply").replace(/(\*\*|__|`)/g, "");
}
