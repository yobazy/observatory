// A card's decisions (Reader.tsx's CardReply): each question with its
// options as buttons, the reply's own pick first among equals, Other… and
// Decline, and the folded line a decision asked again later leaves behind.

import { Fragment, useState, type ReactNode } from "react";
import { DECLINE, type Card } from "../nebula/replycard";
import { withReason } from "../nebula/needsYouWhy";
import { Md, toHtml } from "./reader/Md";

/** A question, its why muted, any command fenced under it as its own
 *  block, and a marker after it ("revised"). */
export function AskText({ n, text, tag }: { n: number; text: string; tag?: ReactNode }) {
  const at = text.search(/^(```|~~~)/m);
  const lead = at < 0 ? text : text.slice(0, at);
  const line = <span className="rd-q-text" dangerouslySetInnerHTML={{ __html: toHtml(`${n}. ${withReason(lead)}`, true) }} />;
  return (
    <>
      {tag ? (
        <span className="rd-q-line">
          {line} {tag}
        </span>
      ) : (
        line
      )}
      {at >= 0 && <Md className="rd-q-more" text={text.slice(at)} />}
    </>
  );
}

/** One decision on a card: its question, its options as buttons with the
 *  reply's own pick (`def`) first among equals, Other… and a quiet Decline.
 *  Focused, Enter takes the default. */
export function AskRow({
  ask: a,
  def,
  changed,
  live,
  sent,
  pick,
  onPick,
}: {
  ask: Card["asks"][number];
  def: string | undefined;
  changed: boolean;
  live: boolean;
  sent: boolean;
  pick: string;
  onPick: (n: number, letter: string) => void;
}) {
  const declined = pick === DECLINE;
  const written = pick.length > 1 && !declined ? pick : "";
  const takesEnter = live && !!def && a.options.length > 0;
  return (
    <div
      className={`rd-q${changed ? " is-changed" : ""}`}
      data-ask={a.n}
      tabIndex={takesEnter ? 0 : undefined}
      aria-label={takesEnter ? `Decision ${a.n}. Enter takes ${def}, the reply's pick` : undefined}
      onKeyDown={(e) => {
        if (!takesEnter || e.key !== "Enter" || e.target !== e.currentTarget || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        if (pick !== def) onPick(a.n, def!);
        // On to the next decision that has a default.
        let next = e.currentTarget.nextElementSibling;
        while (next && !(next instanceof HTMLElement && next.tabIndex === 0 && next.dataset.ask)) next = next.nextElementSibling;
        if (next instanceof HTMLElement) next.focus();
      }}
    >
      <AskText
        n={a.n}
        text={a.text}
        tag={a.revised ? <span className="rd-q-tag is-revised" title="An earlier reply asked this too. This is its newest version.">revised</span> : undefined}
      />
      {a.before && (
        <p className="rd-q-before">
          <span>When first asked:</span> <span dangerouslySetInnerHTML={{ __html: toHtml(a.before, true) }} />
        </p>
      )}
      {changed && (
        <p className="rd-q-changed" role="status">
          Changed after you picked, so your answer didn't go. Pick again.
        </p>
      )}
      {a.options.length > 0 && (
        <span className="rd-opts">
          {a.options.map((o) => (
            <button
              key={o.letter}
              className={`rd-opt${pick === o.letter ? (sent ? " is-on is-sent" : " is-on") : ""}${live && def === o.letter ? " is-default" : ""}`}
              disabled={!live}
              aria-pressed={pick === o.letter}
              title={sent && pick === o.letter ? "You answered this" : live && def === o.letter ? "The reply's pick" : undefined}
              onClick={() => onPick(a.n, o.letter)}
            >
              <b>{o.letter}</b> <span dangerouslySetInnerHTML={{ __html: toHtml(o.label, true) }} />
            </button>
          ))}
          {(live || written) && <OtherAnswer value={written} live={live} sent={sent} onSet={(v) => onPick(a.n, v)} />}
          {(live || declined) && (
            <button
              className={`rd-opt rd-decline${declined ? (sent ? " is-on is-sent" : " is-on") : ""}`}
              disabled={!live}
              aria-pressed={declined}
              title={sent && declined ? "You declined this" : `Answer "${a.n}: ${DECLINE}": none of these`}
              onClick={() => onPick(a.n, DECLINE)}
            >
              Decline
            </button>
          )}
        </span>
      )}
    </div>
  );
}

/** A decision a later reply asks again, folded to its question: that one is
 *  live, this is history. `said` is what you answered it with, if you did. */
export function SupersededAsk({ ask: a, said }: { ask: Card["asks"][number]; said: string }) {
  return (
    <details className="rd-q is-superseded">
      <summary title="A later reply asks this again. Answer it there.">
        <AskText
          n={a.n}
          text={a.text}
          tag={
            <>
              <span className="rd-q-tag">superseded</span>
              {said && <span className="rd-q-said"> · you answered {said}</span>}
            </>
          }
        />
      </summary>
      {a.options.length > 0 && (
        <p className="rd-q-old">
          {a.options.map((o, i) => (
            <Fragment key={o.letter}>
              {i > 0 && " · "}
              <b>{o.letter}</b> <span dangerouslySetInnerHTML={{ __html: toHtml(o.label, true) }} />
            </Fragment>
          ))}
        </p>
      )}
    </details>
  );
}

/** "Other…" after a decision's options: an answer of your own, written in. */
function OtherAnswer({ value, live, sent, onSet }: { value: string; live: boolean; sent: boolean; onSet: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  if (editing)
    return (
      <input
        className="rd-other"
        autoFocus
        value={text}
        placeholder="Your answer"
        aria-label="Your own answer"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          setEditing(false);
          if (text.trim() !== value) onSet(text.trim() || value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") {
            setText(value);
            setEditing(false);
          }
        }}
      />
    );
  return (
    <button
      className={`rd-opt${value ? (sent ? " is-on is-sent" : " is-on") : ""}`}
      disabled={!live}
      aria-pressed={!!value}
      onClick={() => {
        setText(value);
        setEditing(true);
      }}
    >
      {value || "Other…"}
    </button>
  );
}
