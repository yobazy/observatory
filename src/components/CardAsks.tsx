// A card's decisions (Reader.tsx's CardReply): each question with its
// options as radio rows (a bold label, what picking it does in grey under
// it, its letter at the right), the reply's own pick first among equals,
// Other… and Decline, and the folded line a decision asked again later
// leaves behind. A pick waits for Confirm (CardReply), or a double-click or
// Enter on the picked row.

import { Fragment, useContext, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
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
  /** Its question is shown by the caller, which has the keys too (a lead's
   *  desk): only its options. */
  bare?: boolean;
  /** One Tab stop for its options, and the arrows between them. Not in
   *  Decisions, where the arrows move between its cards. */
  roving?: boolean;
  /** In Decisions: each option's pictures by its letter (optionPictures.ts),
   *  and "None of these" asks what should change. */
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
  const written = !declined && !a.options.some((o) => o.letter === pick) ? pick : "";
  const takesEnter = !bare && live && !!def && a.options.length > 0;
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
      {!bare && (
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
        <div className={`rd-picks${pictured ? " is-pictured" : ""}`} role="radiogroup" aria-label={bare ? a.text : `Decision ${a.n}`} onKeyDown={arrows}>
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
      {(a.options.length > 0 || a.own) && (live || written || declined) && (
        <span className="rd-opts">
          {(live || written) && <OtherAnswer value={written} was={was && was.length > 1 && turnedDown(was) === null ? was : undefined} live={live} sent={sent} label={a.own ? "Write an answer…" : undefined} onSet={(v) => onPick(a.n, v)} />}
          {!a.own && (live || declined) && (
            <button
              className={`rd-opt rd-decline${declined ? (sent ? " is-on is-sent" : " is-on") : ""}`}
              disabled={!live}
              aria-pressed={declined}
              title={sent && declined ? "You declined this" : pictures ? `Turn them all down, and say what to change (${a.n} then n)` : `Answer "${a.n}: ${DECLINE}": none of these`}
              onClick={(e) => {
                const row = e.currentTarget.closest(".rd-q");
                onPick(a.n, DECLINE);
                if (pictures && !declined) requestAnimationFrame(() => row?.querySelector<HTMLElement>(".rd-change-words")?.focus());
              }}
            >
              {pictures ? "None of these" : change ? turnedDownWords(change) : "Decline"}
            </button>
          )}
        </span>
      )}
      {pictures && declined && live && <WhatToChange n={a.n} value={change} onSet={(v) => onPick(a.n, turnDown(v))} />}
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

/** What you'd have instead of the options you turned down. Enter keeps it
 *  and gives the keys back to the card, where Enter sends. */
function WhatToChange({ n, value, onSet }: { n: number; value: string; onSet: (v: string) => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  useGrow(box, value);
  return (
    <textarea
      ref={box}
      className="rd-change-words"
      rows={1}
      value={value}
      placeholder="What should change?"
      aria-label={`Decision ${n}: what should change`}
      onChange={(e) => onSet(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.shiftKey || (e.key !== "Enter" && e.key !== "Escape")) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.blur();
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
