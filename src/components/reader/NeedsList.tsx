// What this thread still needs from you, folded to a line over the reply box
// and kept up through the thread (needsList.ts): a question you skipped, or a
// step you haven't done, stays here whatever the replies after it say.
import { useMemo, useRef, useState, type ReactNode } from "react";
import { answerText, DECLINE } from "../../nebula/replycard";
import { backIn, needsList, withBack, type Need } from "../../nebula/needsList";
import { tick, tickedIn } from "../../nebula/needsTicked";
import { withReason } from "../../nebula/needsYouWhy";
import { putAway, putAwayIn } from "../../nebula/putAway";
import { tellAway } from "../../nebula/tellAway";
import { dayTime } from "../../nebula/chatTime";
import { toHtml } from "./Md";
import type { Entry } from "../../nebula/transcript";
import { OptionText } from "../CardAsks";
import { useFlip } from "../useFlip";
import { DockFold } from "./DockFold";
import "./needsList.css";

/** The rows, one leaving as it's ticked. Its own, as the fold mounts them when it opens. */
function Rows({ ids, children }: { ids: string; children: ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  useFlip(list, { enter: true, exit: true, deps: [ids] });
  return (
    <ul className="rd-need-list" ref={list}>
      {children}
    </ul>
  );
}

export function NeedsList({
  entries,
  thread,
  latest,
  picks,
  onPick,
  draft,
  onDraft,
  onShow,
}: {
  entries: Entry[];
  /** Its agent and session. */
  thread: string;
  /** The reply whose card is up to be answered; -1 once you've spoken. */
  latest: number;
  /** What's picked on that card, and picking there. */
  picks: Record<number, string>;
  onPick: (n: number, letter: string) => void;
  draft: string;
  /** Puts an answer to an earlier reply in the box. */
  onDraft: (text: string) => void;
  onShow: (n: number) => void;
}) {
  const [ticked, setTicked] = useState(() => tickedIn(thread));
  const [away, setAway] = useState(() => putAwayIn(thread));
  const [undo, setUndo] = useState<{ ids: string[]; away: number[] } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const all = useMemo(() => needsList(entries), [entries]);
  const open = all.filter((x) => !ticked.has(x.id) && !(x.ask && away.has(x.entry)));
  // Only what's on the card right above: that says it already.
  if (!undo && !open.some((x) => x.entry !== latest)) return null;

  const keep = (ids: string[], entriesAway: number[], back: boolean) => {
    tick(thread, ids, back);
    // A reply with no question left is put away as Decisions and the phone know it.
    for (const n of entriesAway) (putAway(thread, n, back), tellAway(thread.slice(0, thread.lastIndexOf(":")), n, back));
    setTicked(tickedIn(thread));
    setAway(putAwayIn(thread));
  };
  const off = (gone: Need[]) => {
    const ids = gone.map((x) => x.id);
    const left = open.filter((x) => !ids.includes(x.id));
    const done = [...new Set(gone.filter((x) => x.ask && x.entry !== latest).map((x) => x.entry))].filter((n) => !left.some((x) => x.ask && x.entry === n));
    keep(ids, done, false);
    setUndo({ ids, away: done });
  };
  const answer = (x: Need, letter: string) => (x.entry === latest ? onPick(x.ask!.n, letter) : onDraft(withBack(draft, x, answerText({ [x.ask!.n]: letter }, ""))));
  const now = Date.now();

  return (
    <DockFold line={<span>{open.length ? `Needs you · ${open.length}` : "Needs you · nothing left"}</span>}>
      <Rows ids={open.map((x) => x.id).join(" ")}>
        {open.map((x) => {
          const picked = x.ask ? (x.entry === latest ? (picks[x.ask.n] ?? "") : backIn(draft, x)) : "";
          const shown = asking === x.id || !!picked;
          return (
            <li key={x.id} data-flip={x.id} className="rd-need">
              <button className="rd-need-tick" onClick={() => off([x])} aria-label={x.ask ? "Take it off the list" : "Mark it done"} title={x.ask ? "Not needed any more: take it off the list" : "Done: take it off the list"} />
              <div className="rd-need-body">
                <span className="rd-q-text" dangerouslySetInnerHTML={{ __html: toHtml(withReason(x.text), true) }} />
                {x.ask && shown && (
                  <span className="rd-opts">
                    {x.ask.options.map((o) => (
                      <button key={o.letter} className={`rd-opt${picked === o.letter ? " is-on" : ""}`} aria-pressed={picked === o.letter} onClick={() => answer(x, o.letter)}>
                        <b>{o.letter}</b> <OptionText option={o} />
                      </button>
                    ))}
                    <button className={`rd-opt rd-decline${picked === DECLINE ? " is-on" : ""}`} aria-pressed={picked === DECLINE} onClick={() => answer(x, DECLINE)} title="None of these">
                      Decline
                    </button>
                  </span>
                )}
              </div>
              {x.ask && !picked && (
                <button className="link-btn" aria-expanded={shown} onClick={() => setAsking(shown ? null : x.id)}>
                  {shown ? "Close" : "Answer"}
                </button>
              )}
              <button className="link-btn rd-need-at" onClick={() => onShow(x.entry)} title={`Show the reply that asked: “${x.quote}”`}>
                {x.at ? dayTime(x.at, now) : "Show"}
              </button>
            </li>
          );
        })}
      </Rows>
      <div className="rd-need-foot">
        {undo && (
          <button className="link-btn" onClick={() => (keep(undo.ids, undo.away, true), setUndo(null))}>
            Undo
          </button>
        )}
        {open.length > 1 && (
          <button className="link-btn" onClick={() => off(open)} title="Take everything off the list. Undo brings it back">
            Clear all
          </button>
        )}
      </div>
    </DockFold>
  );
}
