// A card's decisions (Reader.tsx's CardReply): each question with its
// options as radio rows (a bold label, what picking it does in grey under
// it, its letter at the right), the reply's own pick first among equals,
// Something else… (or Other… and Decline in a thread's reader), and the folded line a decision asked again later
// leaves behind. A pick waits for Confirm (CardReply), or a double-click or
// Enter on the picked row.

import { Fragment, useContext, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import "./decisionOptions.css";
import { optionText } from "../nebula/askOptions";
import { DECLINE, type Card, type Option } from "../nebula/replycard";
import { withReason } from "../nebula/needsYouWhy";
import { turnDown, turnedDown, turnedDownWords } from "../nebula/turnDown";
import { useGrow } from "./useGrow";
import { imagesIn, withoutImages } from "../nebula/replyImages";
import { previewUrl } from "../nebula/preview";
import { toHtml, Where } from "./reader/Md";
import { ReplyMd } from "./blocks/ReplyMd";
import { useEnlarged } from "./reader/Enlarged";
import { useShowable } from "./ReaderAttach";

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
      {at >= 0 && <ReplyMd className="rd-q-more" text={text.slice(at)} />}
    </>
  );
}

/** One decision on a card: its question, its options as radio rows with
 *  the reply's own pick (`def`) first among equals, Other… and a quiet
 *  Decline. A click or an option's letter picks it; a double-click or Enter
 *  on the picked one sends (`onConfirm`). Focused, Enter takes the default. */
export function AskRow({
  ask: a,
  def,
  changed,
  live,
  sent,
  pick,
  onPick,
  onConfirm,
  onChange,
  was,
  bare = false,
  roving = true,
  staged = false,
  onKept,
  noOwn,
  onContext,
  asking,
  pictures,
  from,
}: {
  ask: Card["asks"][number];
  def: string | undefined;
  changed: boolean;
  live: boolean;
  sent: boolean;
  pick: string;
  onPick: (n: number, letter: string) => void;
  onConfirm?: () => void;
  /** Answered already: take it up again, or leave it as it was. */
  onChange?: () => void;
  /** The answer that went, while it's being changed. */
  was?: string;
  /** Asks for this question again with the background, on a lead's pages. */
  onContext?: () => void;
  /** That's on its way. */
  asking?: boolean;
  /** Only a yes or a no is carried out, so your own words can't be gone ahead with. */
  noOwn?: boolean;
  /** Its question is shown by the caller, which has the keys too (a lead's
   *  desk): only its options. */
  bare?: boolean;
  /** One Tab stop for its options, and the arrows between them. Not in
   *  Decisions, where the arrows move between its cards. */
  roving?: boolean;
  /** Its question stands over it, and Enter is the page's (AskStage.tsx). */
  staged?: boolean;
  /** Enter in an answer of your own: done with this question. Given, as in
   *  Decisions and on the leads' pages, "Something else" is where it's written. */
  onKept?: (n: number) => void;
  /** In Decisions: each option's pictures by its letter (optionPictures.ts),
   *  and one "Something else" for an answer of your own. */
  pictures?: Record<string, string[]>;
  /** The thread that asks, whose disk its options' pictures are on; else
   *  the one the reply it's in is from. */
  from?: string;
}) {
  const { root, from: replyFrom } = useContext(Where);
  from ??= replyFrom;
  // Each option's pictures, drawn under it: to choose by looking.
  const named = useMemo(() => a.options.map((o) => pictures?.[o.letter] ?? imagesIn(optionText(o))), [a.options, pictures]);
  const shown = useShowable([...new Set(named.flat())], from, root || null);
  const pictured = shown.length > 0;
  const { open: enlarge, big, at } = useEnlarged(from, (path) => {
    const o = a.options[named.findIndex((ps) => shown.some((p) => p.file.path === path && ps.includes(p.path)))];
    return o && live ? { letter: o.letter, label: plainLabel(o.label), on: pick === o.letter, choose: () => choose(o.letter) } : null;
  });
  const change = turnedDown(pick);
  const declined = change !== null;
  const oneElse = (!!pictures || !!onKept) && live && a.options.length > 0;
  const written = !declined && !a.options.some((o) => o.letter === pick) ? pick : "";
  const takesEnter = !bare && !staged && live && !!def && a.options.length > 0;
  /** The option a click began on: a second one lands on another if the page moved. */
  const pressed = useRef("");
  // Picking is a radio's: the picked one stays picked.
  const choose = (letter: string) => {
    if (live && pick !== letter) onPick(a.n, letter);
  };
  // The arrows pick among the options, as in any radio group.
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step || !live || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey || !roving) return;
    const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]")];
    const next = (all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length;
    e.preventDefault();
    e.stopPropagation();
    all[next]?.focus();
    choose(a.options[next].letter);
  };
  return (
    <div
      className={`rd-q${changed ? " is-changed" : ""}`}
      data-ask={a.n}
      tabIndex={takesEnter ? 0 : undefined}
      aria-label={takesEnter ? `Decision ${a.n}. Enter takes ${def}, the reply's pick` : undefined}
      onKeyDown={(e) => {
        // An option's letter picks it, from anywhere in the decision but a text box.
        const byKey = !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) && e.key.length === 1;
        const keyed = byKey ? a.options.find((o) => o.letter === e.key.toUpperCase()) : undefined;
        if (live && keyed) {
          e.preventDefault();
          e.stopPropagation();
          choose(keyed.letter);
          // From another option, Enter would then pick that one.
          if (document.activeElement?.matches("[role=radio]")) e.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")[a.options.indexOf(keyed)]?.focus();
          return;
        }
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
      {!bare && !staged && (
        <AskText
          n={a.n}
          text={a.text}
          tag={a.revised ? <span className="rd-q-tag is-revised" title="An earlier reply asked this too. This is its newest version.">revised</span> : undefined}
        />
      )}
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
      {big}
      {a.options.length > 0 && (
        <div className={`rd-picks${pictured ? " is-pictured" : ""}`} role="radiogroup" aria-label={bare || staged ? plainLabel(a.text) : `Decision ${a.n}`} onKeyDown={arrows}>
          {a.options.map((o, i) => {
            const on = pick === o.letter;
            const pics = shown.filter((p) => named[i].includes(p.path));
            // Drawn under it, a picture's path needn't be read too.
            const said = (text: string) => toHtml(pics.length ? withoutImages(text) : text, true);
            const row = (
              <button
                key={o.letter}
                role="radio"
                className={`rd-pick${on ? (sent ? " is-on is-sent" : " is-on") : ""}${live && def === o.letter ? " is-default" : ""}`}
                disabled={!live}
                aria-checked={on}
                tabIndex={roving && !(on || (i === 0 && !a.options.some((x) => x.letter === pick))) ? -1 : undefined}
                title={sent && on ? "You answered this" : live && def === o.letter ? "The reply's pick" : undefined}
                onClick={(e) => {
                  if (e.detail < 2) pressed.current = o.letter;
                  if (pressed.current === o.letter) choose(o.letter);
                }}
                onDoubleClick={() => live && pressed.current === o.letter && onConfirm?.()}
                onKeyDown={(e) => {
                  // ⇧↵ in Decisions sends every answer, not this card's.
                  if (e.shiftKey && e.currentTarget.closest(".inbox-pane")) return;
                  if (e.key !== "Enter" || !on || !onConfirm || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  e.stopPropagation();
                  onConfirm();
                }}
              >
                <span className="rd-pick-mark" aria-hidden />
                <span className="rd-pick-text">
                  <span className="rd-pick-label">
                    <span dangerouslySetInnerHTML={{ __html: said(o.label) }} />
                    {bare && def === o.letter && <small>lead's pick</small>}
                    {live && was === o.letter && <small className="rd-was">your answer</small>}
                  </span>
                  {o.detail && <span className="rd-pick-detail" dangerouslySetInnerHTML={{ __html: said(o.detail) }} />}
                </span>
                <kbd className="rd-pick-key" aria-hidden>
                  {o.letter}
                </kbd>
              </button>
            );
            if (!pictured) return row;
            return (
              <div key={o.letter} className="rd-pick-cell">
                {row}
                {pics.map(({ path, file }) => (
                  <button
                    key={path}
                    className="rd-pic"
                    data-file={file.path}
                    aria-expanded={at === file.path}
                    title={at === file.path ? "Shrink it" : `Enlarge ${path}`}
                    onClick={(e) => enlarge(file, shown.map((p) => p.path), e)}
                  >
                    <img src={previewUrl(file.path, 0, false, file.machine)} alt={`Option ${o.letter}`} />
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}
      {oneElse && (
        <Beside more={onContext && <MoreContext asking={asking} onAsk={onContext} />}>
          <SomethingElse n={a.n} pick={pick} was={was} noOwn={noOwn} onSet={(v) => onPick(a.n, v)} onKept={() => onKept?.(a.n)} />
        </Beside>
      )}
      {staged && a.own && <OwnAnswer value={written} onSet={(v) => onPick(a.n, v)} onKept={() => onKept?.(a.n)} />}
      {!oneElse && !(staged && a.own) && (a.options.length > 0 || a.own) && (live || written || declined) && (
        <span className="rd-opts">
          {(live || written) && <OtherAnswer value={written} was={was && was.length > 1 && turnedDown(was) === null ? was : undefined} live={live} sent={sent} label={a.own ? "Write an answer…" : undefined} onSet={(v) => onPick(a.n, v)} />}
          {!a.own && (live || declined) && (
            <button
              className={`rd-opt rd-decline${declined ? (sent ? " is-on is-sent" : " is-on") : ""}`}
              disabled={!live}
              aria-pressed={declined}
              title={sent && declined ? "You declined this" : `Answer "${a.n}: ${DECLINE}": none of these`}
              onClick={() => onPick(a.n, DECLINE)}
            >
              {change ? turnedDownWords(change) : "Decline"}
            </button>
          )}
        </span>
      )}
      {onChange && (
        <button
          type="button"
          className="link-btn rd-change"
          onClick={(e) => {
            const row = e.currentTarget.closest(".rd-q");
            onChange();
            // Its options are back: the keys are on them.
            if (!live) requestAnimationFrame(() => row?.querySelector<HTMLElement>("[role=radio][tabindex='0'], [role=radio]:not([tabindex])")?.focus({ preventScroll: true }));
          }}
        >
          {live ? (was && turnedDown(was) !== null ? "Keep it declined" : was?.length === 1 ? `Keep ${was}` : "Keep my answer") : "Change"}
        </button>
      )}
    </div>
  );
}

const plainLabel = (s: string) => withoutImages(s).replace(/(\*\*|__|`)/g, "").trim();

/** "Something else…", with "More context" beside it where there is one. */
function Beside({ more, children }: { more: ReactNode; children: ReactNode }) {
  return more ? <div className="rd-else-row">{children}{more}</div> : children;
}

/** Not an answer: the lead asks the question again, with the background. */
export function MoreContext({ asking = false, disabled = false, onAsk }: { asking?: boolean; disabled?: boolean; onAsk: () => void }) {
  return (
    <button type="button" className="rd-else rd-context" disabled={asking || disabled} onClick={onAsk} title="Not an answer: it asks this again, with what it's about and what each choice changes">
      {asking ? "Getting more context…" : "More context"}
    </button>
  );
}

/** In Decisions and on the leads' pages, the one way to answer with none of the options: a line to
 *  write on, and whether that's to change and ask you again, which approves
 *  nothing, or your answer, to go ahead with. Left empty, it turns them all
 *  down. Enter keeps it and gives the keys back to the card, where Enter sends. */
export function SomethingElse({ n, pick, was = "", noOwn, onSet, onKept }: { n: number; pick: string; noOwn?: boolean; /** What went, while it's being changed. */ was?: string; onSet: (v: string) => void; onKept: () => void }) {
  const change = turnedDown(pick);
  const written = change === null && !/^[A-Z]?$/.test(pick) ? pick : "";
  const before = turnedDown(was) ?? (/^[A-Z]?$/.test(was) ? "" : was);
  const open = !!written || change !== null;
  const [mine, setMine] = useState(!!written || (!!before && turnedDown(was) === null));
  const [text, setText] = useState((change ?? written) || before);
  const box = useRef<HTMLTextAreaElement>(null);
  useGrow(box, text);
  const focus = () => box.current?.focus();
  // Written somewhere else (the strip over a lead's box, or the box itself): said here too.
  const last = useRef(pick);
  useLayoutEffect(() => {
    if (pick === last.current) return;
    const before = last.current;
    last.current = pick;
    // Cancelled there: your words don't come back here.
    if (!pick && !/^[A-Z]?$/.test(before)) setText("");
    if (!open || document.activeElement === box.current) return;
    setText(change ?? written);
    setMine(!!written);
  }, [pick, open, change, written]);
  // Typed on the way to a longer answer, a lone capital isn't an option's letter.
  const say = (words: string, asMine: boolean, done = false) => {
    setText(words);
    setMine(asMine);
    const said = words.replace(/\s*\n\s*/g, " ");
    const to = !asMine ? turnDown(said) : !said.trim() || (!done && /^[A-Z]$/.test(said.trim())) ? DECLINE : said;
    // The same answer again would take it back.
    if (to !== pick) onSet((last.current = to));
  };
  if (!open)
    return (
      <button className="rd-else" onClick={() => (flushSync(() => say(text, mine)), focus())} title={`None of these: say what to change, or answer in your own words (${n} then n)`}>
        Something else…
      </button>
    );
  return (
    <div className="rd-else-box">
      <textarea
        ref={box}
        className="rd-change-words"
        rows={1}
        value={text}
        placeholder={mine ? "Your own answer" : "None of these. What should change?"}
        aria-label={mine ? `Decision ${n}: your own answer` : `Decision ${n}: what should change`}
        onChange={(e) => say(e.target.value, mine)}
        onBlur={() => mine && /^\s*[A-Z]\s*$/.test(text) && say(text.trim(), true, true)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.shiftKey || (e.key !== "Enter" && e.key !== "Escape")) return;
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget.blur();
          if (e.key === "Enter") onKept();
        }}
      />
      <span className="rd-else-how" role="group" aria-label={`Decision ${n}: what happens next`}>
        <button aria-pressed={!mine} onClick={() => say(text, false)} title="Nothing is approved. It changes this, then asks you again">
          Change it, then ask me again
        </button>
        {!noOwn && (
          <button aria-pressed={mine} onClick={() => (say(text, true), !text.trim() && focus())} title="Your words are the answer: it goes ahead with them">
            Go ahead with this
          </button>
        )}
        <button className="rd-else-undo" onClick={() => (setText(""), onSet(pick))} aria-label={`Decision ${n}: back to the options`}>
          Cancel
        </button>
      </span>
    </div>
  );
}

/** A question with no options, on Decisions' page: a line for your answer. */
function OwnAnswer({ value, onSet, onKept }: { value: string; onSet: (v: string) => void; onKept: () => void }) {
  const [text, setText] = useState(value);
  const box = useRef<HTMLTextAreaElement>(null);
  useGrow(box, text);
  return (
    <textarea
      ref={box}
      className="rd-own"
      rows={1}
      value={text}
      placeholder="Write your answer"
      aria-label="Your answer"
      onChange={(e) => {
        setText(e.target.value);
        const to = e.target.value.replace(/\s*\n\s*/g, " ").trim();
        // The same answer again would take it back.
        if (to !== value) onSet(to);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.shiftKey || (e.key !== "Enter" && e.key !== "Escape")) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.blur();
        if (e.key === "Enter" && text.trim()) onKept();
      }}
    />
  );
}

/** An option on one line, as the folded and earlier-decision lists show it:
 *  its label, then what picking it does in grey after a dash. */
export function OptionText({ option: o }: { option: Option }) {
  return (
    <span>
      <span dangerouslySetInnerHTML={{ __html: toHtml(o.label, true) }} />
      {o.detail && <span className="rd-opt-detail" dangerouslySetInnerHTML={{ __html: ` — ${toHtml(o.detail, true)}` }} />}
    </span>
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
              <b>{o.letter}</b> <OptionText option={o} />
            </Fragment>
          ))}
        </p>
      )}
    </details>
  );
}

/** "Other…" after a decision's options: an answer of your own, written in. */
function OtherAnswer({ value, was = "", live, sent, label = "Other…", onSet }: { value: string; /** What you wrote, while it's being changed. */ was?: string; live: boolean; sent: boolean; label?: string; onSet: (v: string) => void }) {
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
          if (e.nativeEvent.isComposing) return;
          // The same press would land in the box that gets the focus next.
          if (e.key === "Enter" || e.key === "Escape") (e.preventDefault(), e.stopPropagation());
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
        setText(value || was);
        setEditing(true);
      }}
    >
      {value || label}
      {live && !value && was && <small className="rd-was">your answer: {was}</small>}
    </button>
  );
}
