// Parts of a Decisions card (Inbox.tsx): what you asked that set the turn
// off, and the decisions earlier replies left open, each with its options,
// Decline, Put away and Catch me up.

import { useLayoutEffect, useRef, useState } from "react";
import { flash } from "../nebula/store";
import { enqueue } from "../nebula/queue";
import type { Waiting } from "../nebula/decisions";
import { CATCH_UP, DECLINE } from "../nebula/replycard";
import type { Answer } from "../nebula/inboxAnswers";
import type { Agent } from "../nebula/types";
import type { CarriedAsk } from "../nebula/carriedAsks";
import { AskText, OptionText } from "./CardAsks";

/** What you said that set this turn off: one line, all of it on a click. */
export function Asked({ text }: { text: string }) {
  const [full, setFull] = useState(false);
  const [clamped, setClamped] = useState(false);
  const line = useRef<HTMLSpanElement>(null);
  const said = text.trim() === CATCH_UP ? "Catch me up" : text.trim();
  useLayoutEffect(() => {
    const el = line.current;
    if (el && !full) setClamped(el.scrollWidth > el.clientWidth || said.includes("\n"));
  }, [said, full]);
  return (
    <p className={`inbox-asked${full ? " is-full" : ""}`}>
      <span className="inbox-asked-label">You asked</span>
      <span className="inbox-asked-text" ref={line}>
        {said}
      </span>
      {(clamped || full) && (
        <button className="link-btn" onClick={() => setFull(!full)} aria-expanded={full}>
          {full ? "Less" : "All of it"}
        </button>
      )}
    </p>
  );
}

const plainText = (s: string) => s.replace(/\*\*|__|`/g, "");

/** The reply a carried question is from, and a way to be done with it. */
export function CarriedFrom({ on, onPutAway }: { on: CarriedAsk; onPutAway: (entry: number) => void }) {
  return (
    <p className="stage-from">
      <span title={on.quote}>
        From an earlier reply: “{on.quote}”
      </span>
      <button className="link-btn" onClick={() => onPutAway(on.entry)} title="Doesn't matter any more: don't ask again">
        {on.of === 1 ? "Put away" : on.of === 2 ? "Put both of its questions away" : `Put all ${on.of} of its questions away`}
      </button>
    </p>
  );
}

/** Asks the thread for a fresh card, in place of what's gone stale. */
export function StillMatter({ agent, disabled, leave }: { agent: Agent; disabled: boolean; /** The card goes from the list. */ leave: () => void }) {
  return (
    <p className="inbox-earlier-foot">
      Not sure these still matter?{" "}
      <button
        className="link-btn"
        disabled={disabled}
        onClick={() => {
          void enqueue(agent, CATCH_UP, { stay: true }).then(
            () => {
              flash(`Asked ${agent.name} to catch you up`);
              leave();
            },
            () => flash(`Couldn't ask ${agent.name} to catch you up`, 6000),
          );
        }}
        title="Ask for a fresh card: where it stands, and every decision still open"
      >
        Catch me up
      </button>
    </p>
  );
}

/** Decisions earlier replies left open, folded under the card while the
 *  latest reply asks its own. An option is said against its reply. */
export function EarlierDecisions({
  agent,
  earlier,
  answering,
  back,
  setBack,
  leaving,
  leave,
  onPutAway,
}: {
  agent: Agent;
  earlier: Waiting["earlier"];
  /** How many of the replies you're answering something on. */
  answering: number;
  back: Answer["back"];
  setBack: (f: (b: Answer["back"]) => Answer["back"]) => void;
  leaving: boolean;
  /** The card goes from the list. */
  leave: () => void;
  onPutAway: (entry: number) => void;
}) {
  const count = earlier.reduce((k, d) => k + d.asks.length, 0);
  return (
    <details className="inbox-earlier">
      <summary>
        <span>{count === 1 ? "1 more decision, from an earlier reply" : `${count} more decisions, from earlier replies`}</span>
        <span className="inbox-earlier-first">{plainText(earlier[0].asks[0].text)}</span>
        {answering > 0 && (
          <span className="inbox-earlier-picked"> · {answering === 1 ? "answering 1 reply" : `answering ${answering} replies`}</span>
        )}
      </summary>
      {earlier.map((d) => (
        <div key={d.entry} className="inbox-earlier-reply">
          <div className="inbox-earlier-head">
            <span className="rd-quote">“{d.quote}”</span>
            <button
              className="link-btn"
              onClick={() => onPutAway(d.entry)}
              title="These don't matter any more: don't list them again"
            >
              Put away
            </button>
          </div>
          {d.asks.map((a) => (
            <div key={a.n} className="rd-q">
              <AskText n={a.n} text={a.text} />
              <span className="rd-opts">
                {a.options.map((o) => {
                  const on = back[d.entry]?.[a.n] === o.letter;
                  return (
                    <button
                      key={o.letter}
                      className={`rd-opt${on ? " is-on" : ""}`}
                      aria-pressed={on}
                      onClick={() => setBack((b) => ({ ...b, [d.entry]: { ...b[d.entry], [a.n]: on ? "" : o.letter } }))}
                    >
                      <b>{o.letter}</b> <OptionText option={o} />
                    </button>
                  );
                })}
                <button
                  className={`rd-opt rd-decline${back[d.entry]?.[a.n] === DECLINE ? " is-on" : ""}`}
                  aria-pressed={back[d.entry]?.[a.n] === DECLINE}
                  title={`Answer "${a.n}: ${DECLINE}": none of these`}
                  onClick={() =>
                    setBack((b) => ({ ...b, [d.entry]: { ...b[d.entry], [a.n]: b[d.entry]?.[a.n] === DECLINE ? "" : DECLINE } }))
                  }
                >
                  Decline
                </button>
              </span>
            </div>
          ))}
        </div>
      ))}
      <StillMatter agent={agent} disabled={leaving} leave={leave} />
    </details>
  );
}
