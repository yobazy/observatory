// The line saying what a long command does (nebula/askSummary.ts), asked for
// once per prompt for as long as the app runs, wherever its card shows.
import { useEffect, useState } from "react";
import type { AskCard } from "../nebula/askCard";
import { buildSummaryPrompt, previewSummary, readSummary } from "../nebula/askSummary";
import { runSuggester } from "../nebula/client";
import { suggestAsk, suggestsFor } from "../nebula/nextprompts";
import { askKey, type Question } from "../nebula/question";
import { getState } from "../nebula/store";
import type { Agent } from "../nebula/types";

/** By prompt: the line, null when there's none, or the asking of it. */
const lines = new Map<string, string | null | Promise<string | null>>();
const KEEP = 100;

/** Whether its agent can be asked, and what about. */
function ask(agent: Agent, card: AskCard): Promise<string | null> | null {
  const { prefs, worktrees } = getState();
  const folder = worktrees[agent.worktree_id]?.path;
  if (!folder || !suggestsFor(agent.kind, prefs.suggestNext, prefs.suggestCommand)) return null;
  const asked = agent.recent_prompts[agent.recent_prompts.length - 1]?.text ?? "";
  // Off, not here, not signed in or slow: the command shows instead.
  return runSuggester(buildSummaryPrompt(card, asked), suggestAsk(agent, folder, prefs.suggestCommand), previewSummary).then(readSummary, () => null);
}

/** The line for `q`'s command, or that it's on its way; `card` is null for
 *  one that needs none. */
export function useAskSummary(agent: Agent, q: Question, card: AskCard | null): { text: string | null; asking: boolean } {
  const key = card ? `${agent.id}:${askKey(q)}` : "";
  const [, bump] = useState(0);
  // Asked for once drawn, so until then it's on its way.
  const got = key ? lines.get(key) : null;
  useEffect(() => {
    if (!key || !card) return;
    let live = true;
    if (!lines.has(key)) {
      if (lines.size >= KEEP) lines.delete(lines.keys().next().value!);
      const asking = ask(agent, card);
      lines.set(key, asking);
      void asking?.then((text) => lines.set(key, text));
    }
    void Promise.resolve(lines.get(key)).then(() => live && bump((n) => n + 1));
    return () => {
      live = false;
    };
    // The key says which command; the agent's other fields don't change it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { text: typeof got === "string" ? got : null, asking: got === undefined || got instanceof Promise };
}
