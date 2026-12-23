// What you asked from the pet's box and what came back, over the box: who
// was asked, that it's being answered (or what holds it up), then the answer
// set as its chat sets one, with its choices to pick. One choice goes as you
// click it; several go together.
import { useMemo, useState } from "react";
import { ASSISTANT_PET, petOf } from "../nebula/leadChat";
import { openAssistant } from "../nebula/quickEntryBridge";
import { answeredHere, openIn, type Asked } from "../nebula/petAsks";
import { withoutClose } from "../nebula/projectChat";
import { answerText, readCard } from "../nebula/replycard";
import { useAppState } from "../nebula/store";
import { restartAssistant } from "../nebula/assistantSync";
import { isConnecting } from "../nebula/reach";
import { LeadAvatar } from "./LeadAvatar";
import { Md } from "./reader";

interface Props {
  asked: Asked;
  /** The top lead was asked, not the assistant. */
  lead: boolean;
  busy: boolean;
  /** What you're typing picks on it. */
  typed: Readonly<Record<number, string>> | null;
  /** Something newer is up: its open decisions fold to a line. */
  older: boolean;
  /** The picks ("1 A, 2 B"), and in words for the line over their answer. */
  onAnswer: (picks: string, about: string) => void;
  /** Take an answer given here up again. */
  onChange: (n: number) => void;
  onOpen: () => void;
  onDrop: () => void;
}

export function PetTalk({ asked, lead, busy, typed, older, onAnswer, onChange, onOpen, onDrop }: Props) {
  const { agents, hubs, machineOf, queue, prefs } = useAppState();
  const agent = agents[asked.agentId];
  // Its thread is only here to see once its machine has been reached.
  const machine = machineOf[asked.agentId] ?? asked.machine;
  const name = lead ? "The top lead" : "The assistant";
  const card = useMemo(() => (asked.answer ? readCard(asked.answer) : null), [asked.answer]);
  const choices = card?.asks.filter((a) => a.options.length) ?? [];
  // One you've asked past stays to read; its choices are in the chat.
  const live = openIn(asked);
  const [picks, setPicks] = useState<Record<number, string>>({});
  // The decisions are drawn as buttons, so their list isn't said twice.
  const words = useMemo(() => {
    const text = withoutClose(asked.answer ?? "");
    if (!choices.length) return text;
    // Or asked with no heading, a line each (replycard.ts bareAsks).
    const isAsk = (l: string) => /^\s*(?:\*\*|__)?\d+[.)]\s/.test(l) && choices.some((c) => l.includes(c.text.replace(/\*\*/g, "").slice(0, 40)));
    return text.split(/^\s*(?:#+\s*)?\**Needs you\**:?\s*$/im)[0].split("\n").filter((l) => !isAsk(l)).join("\n").trim();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked.answer, choices.length]);
  const away = machine && hubs[machine]?.state !== "connected" ? machine : null;
  const gone = !away && (!agent || agent.archived);
  const wait = away
    ? isConnecting(hubs[away])
      ? `Connecting to ${away}…`
      : `${away} can't be reached. The answer shows here when it's back.`
    : !agent || agent.archived
      ? `${name} stopped before it answered.`
      : agent.status === "terminated" || agent.status === "disconnected"
        ? `${name} ${agent.status === "terminated" ? "isn't running now" : "was cut off before it finished"}.`
        : agent.status === "needs_feedback"
          ? `${name} is waiting on a choice in its chat.`
          : queue[asked.agentId]?.some((q) => q.text.includes(asked.text.slice(0, 200)))
            ? `${name} is busy. It gets this when its turn ends.`
            : asked.missed && agent.status === "finished"
              ? "Answered in its chat."
              : `${name} is thinking…`;
  const go = (chosen: Record<number, string>) => {
    const said = choices.flatMap((a) => {
      const o = a.options.find((x) => x.letter === chosen[a.n]);
      return o ? [`${a.text} ${o.label}`] : [];
    });
    onAnswer(answerText(chosen, ""), said.join(" · ").replace(/\*\*|`/g, ""));
  };
  const pick = (n: number, letter: string) => {
    if (live.length === 1) return go({ [n]: letter });
    setPicks((p) => ({ ...p, [n]: p[n] === letter ? "" : letter }));
  };
  const [shown, setShown] = useState(false);
  const folded = older && !shown && live.length > 0;
  const picked = live.length ? answerText(picks, "") : "";
  const title = asked.about ?? asked.text;
  return (
    <section className={`cpet-talk${asked.past ? " is-past" : ""}${typed ? " is-answering" : ""}`} aria-label={asked.text === "Asks you" ? `${name} asks you` : `You asked ${name.toLowerCase()}: ${title}`}>
      <header>
        <LeadAvatar pet={lead ? petOf(prefs.topLead, null) : ASSISTANT_PET} size={18} />
        <b>{lead ? "Top lead" : "Assistant"}</b>
        <p title={title}>{folded ? live.map((a) => a.text).join(" · ").replace(/\*\*|`/g, "") : title}</p>
        {folded && (
          <button type="button" className="link-btn" onClick={() => setShown(true)}>
            Answer
          </button>
        )}
        {!folded && agent && !agent.archived && (
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              openAssistant(asked.agentId);
              onOpen();
            }}
          >
            Open chat
          </button>
        )}
        <button type="button" className="link-btn" onClick={onDrop} aria-label="Put this away" title="Put this away">
          ×
        </button>
      </header>
      {folded ? null : asked.answer ? words && <Md text={words} className="chat-md cpet-answer" /> : (
        <p className="cpet-wait" role="status">
          {wait}{" "}
          {!away && !gone && (agent?.status === "terminated" || agent?.status === "disconnected") && (
            <button type="button" className="link-btn" onClick={() => void restartAssistant(agent.id, name.toLowerCase())}>
              Restart it
            </button>
          )}
        </p>
      )}
      {!folded && !asked.retired && answeredHere(asked).map((a) => (
        <p key={a.n} className="cpet-given">
          {choices.length > 1 ? `${a.n}. ` : ""}You answered “{a.text}”{" "}
          <button type="button" className="link-btn" disabled={busy || !!away || gone} onClick={() => onChange(a.n)}>
            Change
          </button>
        </p>
      ))}
      {!folded && live.map((a) => (
        <div key={a.n} className="cpet-choices" role="group" aria-label={a.text}>
          <p>{choices.length > 1 ? `${a.n}. ` : ""}{a.text}</p>
          {a.options.map((o) => (
            <button key={o.letter} type="button" className={`btn btn-sm${(typed?.[a.n] ?? picks[a.n]) === o.letter ? " is-on" : ""}`} aria-pressed={live.length > 1 || typed ? (typed?.[a.n] ?? picks[a.n]) === o.letter : undefined} title={`Answer ${a.n} ${o.letter}`} disabled={busy || !!away || gone} onClick={() => pick(a.n, o.letter)}>
              {o.letter} {o.label}
            </button>
          ))}
        </div>
      ))}
      {asked.retired && <p className="cpet-wait">{name} was turned off or moved since. Ask it again.</p>}
      {!folded && live.length > 0 && (away || gone) && <p className="cpet-wait">{away ? (isConnecting(hubs[away]) ? `Connecting to ${away}…` : `${away} can't be reached, so these wait until it's back.`) : `${name} stopped, so these can't be answered here.`}</p>}
      {picked && !folded && (
        <div className="cpet-choices">
          <button type="button" className="btn btn-sm btn-primary" disabled={busy || !!away || gone} onClick={() => go(picks)}>
            Send {picked}
          </button>
        </div>
      )}
    </section>
  );
}
