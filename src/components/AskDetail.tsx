import { stepLine, type Step } from "../nebula/claudeAsk";
import { aboutOf } from "../nebula/tallPrompt";

/** What a permission prompt is about: a line saying what it is, over the
 *  command or the edit itself, so a Yes is never said blind. */
/** Lines a command can have and still be set large, on Decisions' page. */
const SHORT = 6;

export function AskDetail({ detail }: { detail: string[] }) {
  const { about, body } = aboutOf(detail);
  return (
    <>
      {about && <p className="qa-about">{about}</p>}
      {body.length > 0 && <pre className={`rd-ask-detail${body.length <= SHORT ? " is-short" : ""}`}>{body.join("\n")}</pre>}
    </>
  );
}

/** Where a question sits in the form it's one of: "Question 2 of 4", then
 *  each one's name, ticked once answered. */
export function AskSteps({ steps }: { steps: Step[] }) {
  return (
    <p className="ask-steps">
      <span>{stepLine(steps)}</span>
      {steps.slice(0, -1).map((s, n) => (
        <span key={n} className={s.now ? "ask-step is-now" : "ask-step"} aria-current={s.now ? "step" : undefined}>
          {s.answered && <i aria-label="Answered">✓</i>}
          {s.label}
        </span>
      ))}
    </p>
  );
}
