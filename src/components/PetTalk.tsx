// What you asked from the pet's box and what came back, over the box: the
// question, that it's being answered (or what holds it up), then the answer
// set as its chat sets one, its choices one click to answer.
import { useMemo } from "react";
import { openAssistant } from "../nebula/quickEntryBridge";
import type { Asked } from "../nebula/petAsks";
import { withoutClose } from "../nebula/projectChat";
import { readCard } from "../nebula/replycard";
import { useAppState } from "../nebula/store";
import { Md } from "./reader";

export function PetTalk({ asked, name, onAnswer, onOpen, onDrop }: { asked: Asked; name: string; onAnswer: (words: string) => void; onOpen: () => void; onDrop: () => void }) {
  const { agents, hubs, machineOf, queue } = useAppState();
  const agent = agents[asked.agentId];
  const machine = machineOf[asked.agentId];
  const card = useMemo(() => (asked.answer ? readCard(asked.answer) : null), [asked.answer]);
  const choices = card?.asks.filter((a) => a.options.length) ?? [];
  // The decisions are drawn as buttons, so their list isn't said twice.
  const words = useMemo(() => {
    const text = withoutClose(asked.answer ?? "");
    return choices.length ? text.split(/^\s*(?:#+\s*)?\**Needs you\**:?\s*$/im)[0].trim() || text : text;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked.answer, choices.length]);
  const held = machine && hubs[machine]?.state !== "connected" ? `${machine} can't be reached. The answer shows here when it's back.` : null;
  const wait = !agent || agent.archived
    ? `${name} stopped before it answered.`
    : (held ?? (agent.status === "needs_feedback" ? `${name} is waiting on a choice in its chat.` : queue[asked.agentId]?.length ? `${name} is busy. It gets this when its turn ends.` : agent.status === "terminated" || agent.status === "disconnected" ? `${name} isn't running now. Restart it in Settings.` : `${name} is thinking…`));
  const open = () => {
    openAssistant(asked.agentId);
    onOpen();
  };
  return (
    <section className="cpet-talk" aria-label={`You asked: ${asked.text}`}>
      <header>
        <p title={asked.text}>{asked.text}</p>
        {agent && !agent.archived && (
          <button type="button" className="link-btn" onClick={open}>
            Open chat
          </button>
        )}
        <button type="button" className="link-btn" onClick={onDrop} aria-label="Put this away" title="Put this away">
          ×
        </button>
      </header>
      {asked.answer ? <Md text={words} className="chat-md cpet-answer" /> : <p className="cpet-wait" role="status">{wait}</p>}
      {choices.map((a) => (
        <div key={a.n} className="cpet-choices" role="group" aria-label={a.text}>
          <p>{a.text}</p>
          {a.options.map((o) => (
            <button key={o.letter} type="button" className="btn btn-sm" title={`Answer ${a.n} ${o.letter}`} onClick={() => onAnswer(`${a.n} ${o.letter}`)}>
              {o.letter} {o.label}
            </button>
          ))}
        </div>
      ))}
    </section>
  );
}
