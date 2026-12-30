import type { Choice, Question } from "../nebula/screen";
import { askedAs, choiceAs } from "../nebula/askWords";
import { AskSteps } from "./AskDetail";

/** The choices a session is waiting on, as buttons: the same menu its
 *  terminal shows, answered without clicking into it. */
export function ChoiceText({ choice: c, says, notes }: { choice: Choice; says?: string; notes?: boolean }) {
  return (
    <>
      {!c.keys && <kbd>{c.key}</kbd>}
      {c.checked !== undefined && <i className="qa-box" aria-hidden>{c.checked ? "☑" : "☐"}</i>}
      <span>{says ?? c.label}</span>
      {notes && c.note && <small>{c.note}</small>}
    </>
  );
}

export function AskChoices({ question, onPick }: { question: Question; onPick: (c: Choice) => void }) {
  return (
    <div className="ask-choices" role="group" aria-label={question.prompt || "Choices"}>
      {question.choices.map((c) => (
        <button
          key={c.key}
          className={`qa-choice${c.selected ? " is-current" : ""}`}
          aria-pressed={c.checked}
          onClick={() => onPick(c)}
          title={c.label}
        >
          <ChoiceText choice={c} says={choiceAs(question, c)} notes />
        </button>
      ))}
    </div>
  );
}

/** Above the terminal while a session waits on a menu. */
export function AskStrip({ question, onPick }: { question: Question; onPick: (c: Choice) => void }) {
  return (
    <div className="ask-strip" aria-label="Waiting on your choice">
      {question.steps && <AskSteps steps={question.steps} />}
      {question.prompt && <p className="ask-q">{askedAs(question)}</p>}
      <AskChoices question={question} onPick={onPick} />
    </div>
  );
}
