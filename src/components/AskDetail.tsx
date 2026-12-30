import { useId, useState } from "react";
import { cardOf, needsWords, SHORT as GLANCE, type AskCard } from "../nebula/askCard";
import { askedAs, askingCard, okayTo, saysAll } from "../nebula/askWords";
import { askKey, type Question } from "../nebula/question";
import type { Agent } from "../nebula/types";
import { AppIcon } from "./AppIcon";
import { useAskSummary } from "./askSummary";
import "./askCard.css";
import { stepLine, type Step } from "../nebula/claudeAsk";
import { aboutOf } from "../nebula/tallPrompt";

/** Lines a command can have and still be set large, on Decisions' page. */
const SHORT = 6;

/** What a permission prompt is about, so a Yes is never said blind: a card in
 *  plain words where it can be read as one, else a line saying what it is over
 *  the command or the edit itself. */
export function AskDetail({ q, agent }: { q: Question; agent: Agent }) {
  const card = cardOf(q);
  if (card?.app) return <ConnectorCard card={card} app={card.app} asks={!!askingCard(q)} />;
  // By question, so the next one's command doesn't open as this one's was.
  if (card) return <CommandCard key={askKey(q)} card={card} q={q} agent={agent} />;
  const { about, body } = aboutOf(q.detail ?? []);
  return (
    <>
      {about && <p className="qa-about">{about}</p>}
      {body.length > 0 && <Raw lines={body} />}
    </>
  );
}

const Raw = ({ lines, id }: { lines: string[]; id?: string }) => (
  <pre id={id} className={`rd-ask-detail${lines.length <= SHORT ? " is-short" : ""}`}>
    {lines.join("\n")}
  </pre>
);

/** What a connector asks to do, and everything it would be given. When it `asks`,
 *  the question is its title, and the prompt's own isn't said again (AskPrompt). */
function ConnectorCard({ card, app, asks }: { card: AskCard; app: string; asks: boolean }) {
  return (
    <div className="ask-card">
      <div className="ask-card-head">
        <AppIcon app={app} />
        <div>
          <p className="ask-card-title">{asks ? okayTo(card) : card.title}</p>
          <p className="ask-card-sub">
            {app}
            {card.about && !(asks && saysAll(card)) && ` · ${card.about}`}
          </p>
        </div>
      </div>
      {card.cut && <p className="ask-card-note">The start of this is cut off. Open its terminal to read all of it.</p>}
      {card.fields.length > 0 && (
        <dl className="ask-card-fields">
          {card.fields.map((f, n) => (
            <div key={n}>
              <dt>{f.name ?? "…"}</dt>
              <dd>{f.value || "Empty"}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** The question over the choices, unless its card has asked it. */
export function AskPrompt({ q, className }: { q: Question; className: string }) {
  if (!q.prompt || askingCard(q) || cardOf(q)?.leave) return null;
  return <p className={className}>{askedAs(q)}</p>;
}

/** What a command is for and what stands out in it, with the command itself
 *  put away when it's long, unless a tag says it does something you can't
 *  take back. */
function CommandCard({ card, q, agent }: { card: AskCard; q: Question; agent: Agent }) {
  const summary = useAskSummary(agent, q, needsWords(card) ? card : null);
  const lines = card.command.length;
  const title = card.title ?? summary.text;
  const [picked, setOpen] = useState<boolean | null>(null);
  const long = lines > GLANCE;
  // With nothing to say in its place, the command shows.
  const open = !long || (picked ?? (card.flags.some((f) => f.danger) || (!title && !summary.asking)));
  const id = useId();
  return (
    <div className="ask-card">
      {card.leave && <p className="ask-card-title">{card.leave.ask}</p>}
      <div aria-live="polite">
        <p className={`${card.leave ? "ask-card-what" : "ask-card-title"}${title ? "" : " is-plain"}`}>{title ?? (summary.asking ? "Reading what this does…" : long ? "Run a long command" : "Run a command")}</p>
        {card.title && long && <p className="ask-card-sub">In the thread&apos;s own words</p>}
        {!card.title && summary.text && <p className="ask-card-sub">A small model&apos;s summary of the command</p>}
      </div>
      {card.leave && <p className="ask-card-why">{card.leave.why}</p>}
      {card.flags.length > 0 && (
        <ul className="ask-card-flags" aria-label="Stands out in the command">
          {card.flags.map((f) => (
            <li key={f.says} className={f.danger ? "is-danger" : undefined}>
              {f.says}
            </li>
          ))}
        </ul>
      )}
      {card.cut && <p className="ask-card-note">Only the end of the command can be read here. Open its terminal to read all of it.</p>}
      {card.notes.map((n) => (
        <p key={n} className="ask-card-note">
          {n}
        </p>
      ))}
      {long && (
        <button className="link-btn ask-card-more" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
          {open ? "Hide the command" : `Show the command · ${card.cut ? `last ${lines}` : lines} lines`}
        </button>
      )}
      {open && <Raw id={id} lines={card.command} />}
    </div>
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
