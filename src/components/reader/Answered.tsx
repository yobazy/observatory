// Permission prompts in the Read view: the choices, with a field to turn
// one down in your own words ("Deny and send"), and, once answered, one
// quiet line in the thread saying what you allowed or denied (approvals.ts).
import { useKept } from "../useKept";
import { useEffect, useState } from "react";
import { answeredAbout, answeredIn, answeredLine, declineCopy, onAnswered, type Answered } from "../../nebula/approvals";
import { findQuestion, readScreen, type Choice, type Question } from "../../nebula/screen";
import { sendNow } from "../../nebula/queue";
import type { Agent } from "../../nebula/types";
import { AskChoices } from "../AskStrip";

/** Who the words go to, as the field names it. */
export const whoReads = (a: Agent) => (a.kind === "claude" ? "Claude" : a.kind === "codex" ? "Codex" : a.name);

/** The prompt's choices; with words typed in the field under them, only
 *  the one that turns it down, which then sends them. */
export function AskWithWords({
  question,
  decline,
  agent,
  onPick,
  onDecline,
}: {
  question: Question;
  decline: { choice: Choice; plan: boolean } | null;
  agent: Agent;
  onPick: (c: Choice) => void;
  onDecline: (c: Choice, words: string) => void;
}) {
  const [words, setWords] = useKept(`deny:${agent.id}:${question.prompt}`, "");
  if (!decline) return <AskChoices question={question} onPick={onPick} />;
  const copy = declineCopy(decline.plan, whoReads(agent));
  const said = words.trim();
  const go = () => {
    if (!said) return;
    setWords("");
    onDecline(decline.choice, said);
  };
  return (
    <>
      {said ? (
        <div className="ask-choices" role="group" aria-label={question.prompt || "Choices"}>
          <button className="qa-choice is-current rd-deny" onClick={go} title={`Picks “${decline.choice.label}”, then sends your words`}>
            {copy.button}
          </button>
          <button className="link-btn" onClick={() => setWords("")} aria-label="Cancel note">
            Cancel <kbd>esc</kbd>
          </button>
        </div>
      ) : (
        <AskChoices question={question} onPick={onPick} />
      )}
      <input
        className="rd-deny-words"
        value={words}
        placeholder={copy.placeholder}
        aria-label={copy.placeholder}
        maxLength={16_384}
        onChange={(e) => setWords(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey && !e.repeat && said) {
            e.preventDefault();
            go();
          } else if (e.key === "Escape" && words) {
            e.preventDefault();
            e.stopPropagation();
            setWords("");
          }
        }}
      />
    </>
  );
}

/** After picking the decline: once the prompt has left the screen, your
 *  words go in as the next thing it reads. Throws when it's still asking. */
export async function sayInstead(agent: Agent, words: string): Promise<void> {
  const until = Date.now() + 5_000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 250));
    const lines = await readScreen(agent, undefined, { sure: true }).catch(() => null);
    if (lines && !findQuestion(lines)) return sendNow(agent, words, "steer", true);
  }
  throw new Error(`${agent.name} is still asking`);
}

/** The prompts answered from here in `thread`, kept as they're answered. */
export function useAnswered(thread: string): Answered[] {
  const [list, setList] = useState(() => answeredIn(thread));
  useEffect(() => {
    setList(answeredIn(thread));
    return onAnswered((t) => t === thread && setList(answeredIn(thread)));
  }, [thread]);
  return list;
}

/** Answered prompts, each as one line: its mark, what you did, and what
 *  it was about; your words under one you turned down. */
export function AnsweredLines({ list }: { list: Answered[] }) {
  return (
    <>
      {list.map((a) => {
        const line = answeredLine(a);
        return (
          <div key={a.at} className={`rd-answered is-${a.verdict}`}>
            <p>
              <span className="rd-answered-mark" aria-hidden>
                {line.mark}
              </span>
              {line.lead} <span className="rd-answered-tool">{answeredAbout(a)}</span>
              {a.detail && <code title={a.detail}>{a.detail}</code>}
              {line.tail}
            </p>
            {a.words && <blockquote>{a.words}</blockquote>}
          </div>
        );
      })}
    </>
  );
}
