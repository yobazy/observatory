// More context, under a question on Decide: what you asked for, what you last
// decided there, what the reply says about each choice, and the way to ask for
// something else instead. All from the thread's own words.
import { useEffect, useState } from "react";
import { transcriptOf, type Waiting } from "../../nebula/decisions";
import { withoutAdded } from "../../nebula/addedLines";
import type { Ask } from "../../nebula/replycard";
import { lastDecision, plain, recommendedIn } from "../../nebula/home/words";
import { Md, Where } from "../reader";

export function MoreContext({ w, ask, root, changes, canChange, onChanges, onThread }: { w: Waiting; ask: Ask | undefined; root: string; changes: boolean; canChange: boolean; onChanges: () => void; onThread: () => void }) {
  const { agent, card } = w;
  const [last, setLast] = useState<ReturnType<typeof lastDecision> | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void transcriptOf(agent).then((t) => live && setLast(t ? lastDecision(t.entries, w.n) : null));
    return () => {
      live = false;
    };
  }, [agent.id, w.n]);
  const pick = ask && recommendedIn(card, ask);
  const means = ask?.options.filter((o) => o.detail) ?? [];
  const asked = withoutAdded(w.asked).trim();
  const said = [card?.headline && `**${card.headline}**`, card?.body].filter(Boolean).join("\n\n");
  return (
    <section className="hub-more" aria-label="More context">
      <dl>
        {asked && (
          <div>
            <dt>You asked</dt>
            <dd>{asked}</dd>
          </div>
        )}
        <div>
          <dt>Last decision here</dt>
          <dd>{last === undefined ? "Reading…" : last ? `${last.question} ${last.answer}` : "None in this thread yet"}</dd>
        </div>
        {(means.length > 0 || ask?.before) && (
          <div>
            <dt>What it changes</dt>
            <dd>
              {ask?.before && <p>{plain(ask.before)}</p>}
              {means.map((o) => (
                <p key={o.letter}>
                  <b>{o.letter}</b> {plain(o.detail!)}
                </p>
              ))}
            </dd>
          </div>
        )}
        {(pick || (ask && card?.asksNote)) && (
          <div>
            <dt>{pick ? `The thread suggests ${pick}` : "The thread adds"}</dt>
            <dd>{card?.asksNote ? plain(card.asksNote) : "It doesn't say why."}</dd>
          </div>
        )}
      </dl>
      {said && (
        <details>
          <summary>Its reply</summary>
          <Where.Provider value={{ from: agent.id, root, prUrl: null, turnEndedAt: null }}>
            <Md className="hub-reply" text={said} />
          </Where.Provider>
        </details>
      )}
      <div className="hub-actions">
        {!changes && canChange && (
          <button className="btn" onClick={onChanges} title="None of them: say what to change, and it asks again. Nothing gets approved">
            Request changes
          </button>
        )}
        <button className="btn" onClick={onThread}>
          View thread
        </button>
      </div>
    </section>
  );
}
