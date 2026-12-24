// What you might send next, suggested under the latest reply.
import { useEffect, useMemo, useState } from "react";
import { runSuggester } from "../../nebula/client";
import { buildSuggestPrompt, freshReply, previewSuggestions, readSuggestions, suggestAsk, suggestsFor } from "../../nebula/nextprompts";
import type { DesktopPrefs } from "../../nebula/theme";
import { isIdle } from "../../nebula/queue";
import type { Entry } from "../../nebula/transcript";
import type { Agent } from "../../nebula/types";

/** Next prompts suggested for a thread's latest reply, keyed by thread and
 *  entry; asked once per reply for as long as the app runs. */
const nextFor = new Map<string, string[] | "asking">();

/** What you might send next, asked of the thread's own agent once the latest
 *  reply is in and the agent has stopped. Only for a reply that's new to you, not
 *  an old thread opened to read. Null while there's nothing to offer. */
export function useSuggestions(agent: Agent, folder: string, thread: string, latest: Entry | undefined, entries: Entry[], prefs: DesktopPrefs): string[] | null {
  const key = latest ? `${thread}:${latest.n}` : "";
  const [, setGot] = useState(0);
  const next = key ? nextFor.get(key) : undefined;
  // Taken when the thread opens, before opening marks it seen.
  const opened = useMemo(() => ({ unseen: agent.unseen, worked: { current: false } }), [agent.id]);
  if (!isIdle(agent)) opened.worked.current = true;
  const suggesting = suggestsFor(agent.kind, prefs.suggestNext, prefs.suggestCommand) && isIdle(agent) && freshReply(opened.unseen, opened.worked.current);
  useEffect(() => {
    if (!key || !latest || !suggesting || nextFor.has(key)) return;
    const you = [...entries].reverse().find((e) => e.kind === "you" && e.n < latest.n)?.text ?? "";
    if (!latest.text.trim()) return;
    nextFor.set(key, "asking");
    runSuggester(buildSuggestPrompt(you, latest.text), suggestAsk(agent, folder, prefs.suggestCommand), previewSuggestions).then(
      (text) => {
        nextFor.set(key, readSuggestions(text) ?? []);
        setGot((n) => n + 1);
      },
      // Off, not here, not signed in or slow: no chips, and no asking again for this reply.
      () => nextFor.set(key, []),
    );
  }, [key, suggesting]);
  return suggesting && Array.isArray(next) && next.length ? next : null;
}

/** What you might send next, as chips under the latest reply: one goes in
 *  the reply box, to send as is or change first. */
export function NextChips({ prompts, onChoose }: { prompts: string[]; onChoose: (p: string) => void }) {
  return (
    <div className="rd-next" role="group" aria-label="Suggested next prompts">
      {prompts.map((p) => (
        <button key={p} className="rd-next-chip" title="Put this in the reply box, to send as is or change first" onClick={() => onChoose(p)}>
          {p}
        </button>
      ))}
    </div>
  );
}
