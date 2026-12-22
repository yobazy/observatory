// A reply as the Read view sets it: a card (headline, status, pictures,
// decisions to tap, Details, the verdict) when it's written as one, else
// prose. The Inbox and the project chat draw replies with these too.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { IS_WEB } from "../../nebula/client";
import { reveal } from "../../nebula/reveal";
import { untilText } from "../../nebula/checkin";
import { beforeAfter, imagesIn } from "../../nebula/replyImages";
import { optionText } from "../../nebula/askOptions";
import { isCard, readCard, suggested, type Card, type Chip } from "../../nebula/replycard";
import { withBefore, withRevisions } from "../../nebula/askVersions";
import { markReasons } from "../../nebula/needsYouWhy";
import { canConfirm } from "../../nebula/confirmPick";
import type { Entry } from "../../nebula/transcript";
import { reducedMotion } from "../ReaderArrival";
import { AskRow, SupersededAsk } from "../CardAsks";
import { Md, openLink, toHtml } from "./Md";
import { Pictures, Videos } from "./Media";

/** How the reply closes: safe to close, with the button that does it while
 *  this is the latest reply, or what's keeping it open, with what's left to
 *  ship beside it. */
function VerdictLine({
  verdict,
  onClose,
  ship,
  landed,
  checkIn,
}: {
  verdict: Chip;
  onClose?: () => void;
  ship?: Ship | null;
  landed?: string | null;
  checkIn?: CheckInView | null;
}) {
  return (
    <div className="rd-verdict-row">
      <p className={`rd-verdict is-${verdict.tone}`}>
        <span className="rd-verdict-text" dangerouslySetInnerHTML={{ __html: toHtml(verdict.text, true) }} />
        {landed && (
          <span className="rd-verdict-landed" title="Every pull request this waited on has landed since">
            {landed} since
          </span>
        )}
      </p>
      {verdict.tone === "done" && onClose && (
        <button className="btn btn-primary btn-sm" onClick={onClose} title="Archives the thread; Undo brings it back">
          Close thread
        </button>
      )}
      {checkIn && verdict.tone === "wait" && !IS_WEB && <CheckInButton view={checkIn} />}
      {ship && verdict.tone !== "done" && (
        <button className="btn btn-sm" onClick={ship.run} title={ship.title}>
          {ship.label}
        </button>
      )}
    </div>
  );
}

/** Whether the app asks this thread how its running work is going, and
 *  when it next will (checkinRunner.ts). */
export type CheckInView = { on: boolean; next: number | null; toggle: () => void };

function CheckInButton({ view }: { view: CheckInView }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!view.on) return;
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [view.on]);
  if (!view.on)
    return (
      <button className="btn btn-sm btn-rare" onClick={view.toggle} title="Ask this thread for a status card every 30 minutes while it says something is running">
        Check in every 30m
      </button>
    );
  const now = Date.now();
  const when = view.next == null ? "paused" : view.next <= now ? "checking soon" : `next in ${untilText(view.next, now)}`;
  return (
    <button
      className="btn btn-sm rd-checkin is-on"
      onClick={view.toggle}
      title="The app asks this thread for a status card every 30 minutes while its reply says something is running, and stops once it doesn't. Click to stop."
    >
      <span className="rd-checkin-dot" aria-hidden />
      Checking in · {when}
    </button>
  );
}

/** A chip that says it waits on you ("Two choices are yours"), not how something is going. */
const ASKS_CHIP = /\b(?:you|yours?|decisions?|choices?|questions?|picks?|answers?|approv\w+)\b/i;

/** A reply written as a card: headline, status, pictures, decisions to tap,
 *  and details folded away. Decisions only take taps on the latest reply. */
export function CardReply({
  card,
  pair,
  ship = null,
  compact = false,
  from,
  live,
  sent,
  picks,
  answered,
  given,
  onChange,
  onPick,
  onConfirm,
  onClose,
  landed,
  checkIn,
  changed,
  flashKey,
}: {
  card: Card;
  /** Its two pictures as before and after, when it says which is which. */
  pair: [string, string] | null;
  /** What git says is left to ship, offered beside a verdict that keeps the
   *  thread open: Commit & push, Push or Resolve. */
  ship?: Ship | null;
  /** Just the headline, status and decisions, as Decisions lists it. */
  compact?: boolean;
  from: string;
  live: boolean;
  /** The picks are what you answered with, not taps waiting to be sent. */
  sent: boolean;
  picks: Record<number, string>;
  /** Decisions of a live card you've answered already: the rest stay open. */
  answered?: Record<number, string>;
  /** Every answer that went, the ones being changed too. */
  given?: Record<number, string>;
  /** Take an answer that went up again, or leave it as it was. */
  onChange?: (n: number) => void;
  onPick: (n: number, letter: string) => void;
  /** Sends the picks: Confirm, and a double-click or Enter on a picked option. */
  onConfirm?: () => void;
  onClose?: () => void;
  /** The PRs its verdict waits on, once they've all landed: "#134 merged". */
  landed?: string | null;
  /** The latest reply's check-ins, while its verdict keeps the thread open. */
  checkIn?: CheckInView | null;
  /** Decisions that changed after you picked: your pick didn't go. */
  changed?: number[];
  /** Bumped to play the changed mark again. */
  flashKey?: number;
}) {
  const headline = useMemo(() => (card.headline ? toHtml(card.headline, true) : ""), [card.headline]);
  // The option each decision's reply marks as its pick, offered first.
  const defaults = useMemo(() => suggested(card), [card]);
  // An option's own pictures are by the option (CardAsks.tsx), not up here.
  const pictures = useMemo(() => {
    const theirs = new Set(card.asks.flatMap((a) => (a.superseded ? [] : a.options.flatMap((o) => imagesIn(optionText(o))))));
    return card.images.filter((p) => !theirs.has(p));
  }, [card]);
  return (
    <article className="rd-card" data-thread={from}>
      {headline && <h3 className="rd-head" dangerouslySetInnerHTML={{ __html: headline }} onClick={openLink} />}
      {card.chips.length > 0 && (
        <div className="rd-chips">
          {card.chips.map((c, i) => (
            <span key={i} className={`rd-chip is-${c.tone}${ASKS_CHIP.test(c.text) ? " is-asks" : ""}`}>
              {c.text}
            </span>
          ))}
        </div>
      )}
      {/* Small in Decisions' list, but there: what it looks like is often what decides it. */}
      <Pictures paths={pictures} from={from} pair={pair} small={compact} />
      {!compact && <Videos paths={card.videos} from={from} />}
      {!compact && card.body && <Md text={card.body} />}
      {compact && <More card={card} from={from} />}
      {/* Needs you without numbered decisions still says what to do: a command to run, a file to look at. */}
      {(card.asks.length > 0 || card.asksNote) && (
        <section className="rd-needs" aria-label="Needs you">
          <h4>Needs you</h4>
          {card.asks.map((a) =>
            a.superseded ? (
              <SupersededAsk key={a.n} ask={a} said={sent ? (picks[a.n] ?? "") : ""} />
            ) : (
              <AskRow
                key={changed?.includes(a.n) ? `${a.n}:${flashKey ?? 0}` : a.n}
                ask={a}
                def={defaults[a.n]}
                changed={!!changed?.includes(a.n)}
                live={live && !answered?.[a.n]}
                sent={sent || !!answered?.[a.n]}
                roving={!compact}
                pick={answered?.[a.n] ?? picks[a.n] ?? ""}
                onPick={onPick}
                was={given?.[a.n]}
                onChange={onChange && (given?.[a.n] ?? answered?.[a.n] ?? (sent && picks[a.n])) ? () => onChange(a.n) : undefined}
                onConfirm={onConfirm}
                from={from}
              />
            ),
          )}
          {card.asksNote && <Md text={markReasons(card.asksNote)} />}
          {/* One Confirm for the card, off until something's picked. Decisions has its Send for it. */}
          {onConfirm && live && !sent && !compact && card.asks.some((a) => !a.superseded && a.options.length > 0 && !answered?.[a.n]) && (
            <div className="rd-confirm-row">
              <button
                className="btn btn-primary btn-sm rd-confirm"
                disabled={!canConfirm(card, picks)}
                onClick={onConfirm}
                title={canConfirm(card, picks) ? "Send your picks, with anything typed in the reply box" : "Pick an option first"}
              >
                Confirm
              </button>
            </div>
          )}
        </section>
      )}
      {!compact && card.details && (
        <details className="rd-fold">
          <summary>Details</summary>
          <Md text={card.details} />
        </details>
      )}
      {card.verdict && <VerdictLine verdict={card.verdict} onClose={onClose} ship={ship} landed={landed} checkIn={checkIn} />}
    </article>
  );
}

export type Ship = { label: string; title: string; run: () => void };

/** The rest of a compact card, folded: what was done and why, its
 *  videos and Details, for when the headline isn't enough to decide on.
 *  Nothing in it loads until it's opened. */
function More({ card, from }: { card: Card; from: string }) {
  const [open, setOpen] = useState(false);
  const videos = card.videos.length;
  const what = [
    card.body && "what it did",
    videos && (videos === 1 ? "1 video" : `${videos} videos`),
    card.details && "Details",
  ].filter(Boolean);
  if (!what.length) return null;
  // Its opening words, unfolded, when they're prose: often what decides it.
  const lead = card.body.trim().split(/\n\s*\n/)[0];
  // Not one that leads into what's folded ("…like this:").
  const prose = !!lead && !/^(```|~~~|\||[-*+] |\d+\. |#|>|!\[|<)/.test(lead) && !/:\s*$/.test(lead);
  return (
    <>
      {prose && !open && <Md className="rd-lead" text={lead} />}
      <details className="rd-fold rd-more" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>More: {what.join(", ")}</summary>
        {open && (
          <>
            <Videos paths={card.videos} from={from} />
            {card.body && <Md text={card.body} />}
            {card.details && <Md text={card.details} />}
          </>
        )}
      </details>
    </>
  );
}

/** Fades a reply in word by word when `on`, as a streamed one would. It's
 *  held hidden from the first paint, then split into words once the
 *  reply's own effects (Copy buttons, PR links) have made its text. */
export function useReveal(el: React.RefObject<HTMLElement | null>, on: boolean) {
  const go = useRef(on && !reducedMotion());
  useLayoutEffect(() => {
    if (go.current) el.current?.classList.add("rv-hold");
  }, [el]);
  useEffect(() => {
    const root = el.current;
    if (!go.current || !root) return;
    // Run again before it's done (as React's dev checks do), it starts over.
    const end = reveal(root, () => (go.current = false));
    root.classList.remove("rv-hold");
    return end;
  }, [el]);
}

/** A reply's box, faded in word by word when it's new. */
export function Revealed({ on, whole, children, ...rest }: { on: boolean; whole: boolean; children: React.ReactNode; className: string; "data-n": number }) {
  const el = useRef<HTMLDivElement>(null);
  // With chat bubbles it lands whole instead (arrival.css).
  useReveal(el, on && !whole);
  return (
    <div ref={el} {...rest}>
      {children}
    </div>
  );
}

/** A reply as the Read view sets it: a card when it's written as one, else
 *  prose. The project chat draws its lead's replies with it too. */
export function Reply(props: {
  ship?: Ship | null;
  text: string;
  from: string;
  live: boolean;
  sent: boolean;
  picks: Record<number, string>;
  /** Decisions of a live card you've answered already: the rest stay open. */
  answered?: Record<number, string>;
  /** Every answer that went, the ones being changed too. */
  given?: Record<number, string>;
  /** Take an answer that went up again, or leave it as it was. */
  onChange?: (n: number) => void;
  onPick: (n: number, letter: string) => void;
  onConfirm?: () => void;
  onClose?: () => void;
  landed?: string | null;
  checkIn?: CheckInView | null;
  /** The thread up to it, for what earlier replies said about the
   *  decisions it asks again. */
  thread?: { n: number; entries: Entry[] };
  /** Classes for a prose reply's text, which isn't a card. */
  prose?: string;
  /** Its decisions a later reply asks again, or that it asks again. */
  marks?: Record<number, "revised" | "superseded">;
  changed?: number[];
  flashKey?: number;
}) {
  const { thread, prose, marks, ...rest } = props;
  const card = useMemo(
    () => withRevisions(thread ? withBefore(readCard(props.text), thread.entries, thread.n) : readCard(props.text), marks),
    [props.text, thread, marks],
  );
  const pair = useMemo(() => beforeAfter(card.images, props.text), [card.images, props.text]);
  if (isCard(card)) return <CardReply card={card} pair={pair} {...rest} />;
  return (
    <>
      <Md className={prose} text={props.text} />
      <Pictures paths={card.images} from={props.from} pair={pair} />
      <Videos paths={card.videos} from={props.from} />
    </>
  );
}
