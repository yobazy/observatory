// Decisions left open on earlier replies, over the reply box.
import { DECLINE } from "../../nebula/replycard";
import { type openDecisions } from "../../nebula/openDecisions";
import { AskText, OptionText, SomethingElse } from "../CardAsks";

export type Undecided = ReturnType<typeof openDecisions>[number];

/** Decisions left open on earlier replies, folded to a line above the box.
 *  An option puts its answer in the box, said against that reply. */
export function OpenDecisions({
  open,
  onShow,
  onAnswer,
  onDismiss,
  onConfirm,
  onKept,
  picked,
  unfolded,
}: {
  open: Undecided[];
  onShow: (n: number) => void;
  onAnswer: (d: Undecided, n: number, letter: string) => void;
  onDismiss: (d: Undecided) => void;
  /** A double click on an option sends it. */
  onConfirm?: () => void;
  /** Enter in an answer of your own; given, "Something else" takes Decline's place. */
  onKept?: () => void;
  /** What the box answers one with so far. */
  picked?: (d: Undecided) => Record<number, string>;
  /** Open to start with, where they're what the page is for. */
  unfolded?: boolean;
}) {
  const count = open.reduce((k, d) => k + d.asks.length, 0);
  return (
    <details className="rd-open" open={unfolded}>
      {/* Stays at the top while the list scrolls, with Hide at the right to
          fold it from wherever you are. */}
      <summary>
        <span>{count === 1 ? "1 earlier decision still open" : `${count} earlier decisions still open`}</span>
        <span className="rd-open-fold" aria-hidden />
      </summary>
      {open.map((d) => (
        <div key={d.entry} className="rd-open-reply">
          <div className="rd-open-head">
            <button className="link-btn rd-quote" onClick={() => onShow(d.entry)} title="Show this reply">
              “{d.quote}”
            </button>
            <button className="link-btn" onClick={() => onDismiss(d)} title="Stop asking. They stay on their card">
              Put away
            </button>
          </div>
          {d.asks.map((a) => (
            <div key={a.n} className="rd-q">
              <AskText n={a.n} text={a.text} />
              <span className="rd-opts">
                {a.options.map((o) => (
                  <button key={o.letter} className={`rd-opt${picked?.(d)[a.n] === o.letter ? " is-on" : ""}`} aria-pressed={picked && picked(d)[a.n] === o.letter} onClick={(e) => (e.detail < 2 || !onConfirm) && onAnswer(d, a.n, o.letter)} onDoubleClick={() => picked?.(d)[a.n] === o.letter && onConfirm?.()}>
                    <b>{o.letter}</b> <OptionText option={o} />
                  </button>
                ))}
                {!onKept && <button className={`rd-opt rd-decline${picked?.(d)[a.n] === DECLINE ? " is-on" : ""}`} aria-pressed={picked && picked(d)[a.n] === DECLINE} onClick={() => onAnswer(d, a.n, DECLINE)} title={`Answer "${a.n}: ${DECLINE}": none of these`}>
                  Decline
                </button>}
              </span>
              {onKept && <SomethingElse n={a.n} pick={picked?.(d)[a.n] ?? ""} onSet={(v) => onAnswer(d, a.n, v)} onKept={onKept} />}
            </div>
          ))}
        </div>
      ))}
    </details>
  );
}
