// What a card in Decisions asks, a question at a time (InboxItem.tsx): the
// question in large type, a line or two of why, and its options, which have
// the page. With several, they come one after another, and all of them are
// there to look over before they go. What the thread reported stays folded.
import { useContext, useMemo, useState, type ReactNode, type Ref } from "react";
import { besidePlace, type Place } from "../nebula/askSteps";
import { askingIn } from "../nebula/blockHeld";
import { withReason } from "../nebula/needsYouWhy";
import { optionPictures } from "../nebula/optionPictures";
import { optionText } from "../nebula/askOptions";
import { partsOf, shotsIn } from "../nebula/replyBlocks";
import { imagesIn } from "../nebula/replyImages";
import { withoutPicks } from "../nebula/replyPicks";
import { suggested, type Ask, type Card } from "../nebula/replycard";
import { turnedDown, turnedDownWords } from "../nebula/turnDown";
import { AskRow, SupersededAsk } from "./CardAsks";
import { BlockView, ReplyMd } from "./blocks/ReplyMd";
import { BlockHomeContext } from "./blocks/context";
import { Md, toHtml } from "./reader";
import { Pictures, Videos } from "./reader/Media";
import "./askStage.css";

const CODE = /^(```|~~~)/m;
const plain = (s: string) => s.replace(/\*\*|__|`/g, "").trim();
/** A question without its lead's name for it, which stands over it, nor its why, which stands under. */
function bareText(a: Ask): string {
  let text = a.aside && a.text.endsWith(a.aside) ? a.text.slice(0, -a.aside.length).trimEnd() : a.text;
  const name = a.name ? `**${a.name}.** ` : "";
  if (name && text.startsWith(name)) text = text.slice(name.length);
  return text;
}

/** Its opening words, when they're prose that stands alone. */
function opening(body: string): string {
  const first = body.trim().split(/\n\s*\n/)[0];
  return first && !/^(```|~~~|\||[-*+] |\d+\. |#|>|!\[|<)/.test(first) && !/:\s*$/.test(first) ? first : "";
}

export interface StageProps {
  card: Card;
  from: string;
  asks: Ask[];
  at: Place;
  /** Which way it came from, for how it moves in. */
  way: "" | "fwd" | "back";
  picks: Record<number, string>;
  onPick: (n: number, letter: string) => void;
  /** Enter on a picked option, and a double-click. */
  onConfirm: () => void;
  /** Done with a question answered in your own words. */
  onKept: (n: number) => void;
  onPlace: (at: Place) => void;
  changed: number[];
  flashKey: number;
  heading: Ref<HTMLHeadingElement>;
  /** Where the question on screen is from, under it, when that isn't this reply. */
  about?: ReactNode;
}

export function AskStage({ card, from, asks, at, way, picks, onPick, onConfirm, onKept, onPlace, changed, flashKey, heading, about }: StageProps) {
  const defaults = useMemo(() => suggested(card), [card]);
  const byOption = useMemo(() => new Map(asks.map((a) => [a.n, optionPictures(card, a)])), [card, asks]);
  const compares = useMemo(() => partsOf(card.body).flatMap((p) => ("block" in p && p.block.kind === "compare" ? [p] : [])), [card]);
  // Pictures that are no option's: what it looks like is often what decides it.
  const loose = useMemo(() => {
    const theirs = new Set([
      ...shotsIn(`${card.body}\n\n${card.asksNote}\n\n${card.details ?? ""}`),
      ...card.asks.flatMap((a) => (a.superseded ? [] : a.options.flatMap((o) => imagesIn(optionText(o))))),
      ...[...byOption.values()].flatMap((by) => Object.values(by).flat()),
    ]);
    return card.images.filter((p) => !theirs.has(p));
  }, [card, byOption]);
  const note = useMemo(() => withoutPicks(card), [card]);
  const why = card.headline ?? opening(card.body);
  const home = useContext(BlockHomeContext);
  // Things only you can do, with nothing to pick.
  const todo = card.asks.filter((a) => !a.superseded && !asks.includes(a));
  const ask = asks.find((a) => a.n === at);
  const several = asks.length > 1;

  if (!ask && several)
    return (
      <div className={`ask-stage is-review${way ? ` is-${way}` : ""}`}>
        <Steps asks={asks} at={at} picks={picks} onPlace={onPlace} />
        <h2 className="stage-q" ref={heading} tabIndex={-1}>
          {asks.every((a) => picks[a.n]?.trim()) ? "Ready to send" : "Not all answered yet"}
        </h2>
        <ol className="stage-review">
          {asks.map((a) => (
            <li key={a.n}>
              <button onClick={() => onPlace(a.n)} title="Go back to this one">
                <span className="stage-review-q">{a.name ?? plain(bareText(a).split(CODE)[0])}</span>
                <AnswerWords ask={a} answer={picks[a.n] ?? ""} />
              </button>
            </li>
          ))}
        </ol>
        <Also todo={todo} />
      </div>
    );

  const [lead, code] = ask ? split(bareText(ask)) : ["", ""];
  const says = ask ? withReason(lead) : (card.headline ?? opening(card.body)) || "It needs you";
  const under = ask ? ask.aside || why : "";
  return (
    <div className={`ask-stage${way ? ` is-${way}` : ""}`}>
      {several && <Steps asks={asks} at={at} picks={picks} onPlace={onPlace} />}
      {(ask?.revised || (ask?.name && !several)) && (
        <p className="stage-name">
          {several ? "" : ask.name} {ask.revised && <span className="rd-q-tag is-revised" title="An earlier reply asked this too. This is its newest version.">revised</span>}
        </p>
      )}
      <h2 className={`stage-q${plain(lead || says).length > 90 ? " is-long" : ""}`} ref={heading} tabIndex={-1} dangerouslySetInnerHTML={{ __html: toHtml(says, true) }} />
      {code && <ReplyMd className="stage-code" text={code} />}
      {under && <Md className="stage-why" text={under} />}
      {about}
      <Pictures paths={loose} from={from} small={!!ask} />
      {ask && compares.filter((p) => p.block.kind === "compare" && p.block.ask === ask.n).map((p) => <BlockView key={`${home.id} ${p.raw}`} block={p.block} raw={p.raw} />)}
      {ask && (
        <AskRow
          key={changed.includes(ask.n) ? `${ask.n}:${flashKey}` : ask.n}
          ask={ask}
          def={defaults[ask.n]}
          changed={changed.includes(ask.n)}
          live
          sent={false}
          roving={false}
          staged
          pictures={byOption.get(ask.n) ?? {}}
          pick={picks[ask.n] ?? ""}
          onPick={onPick}
          onConfirm={onConfirm}
          onKept={onKept}
          from={from}
        />
      )}
      <Also todo={todo} only={!ask} />
      {note && (!several || !ask) && <Md className="stage-note" text={note} />}
    </div>
  );
}

/** A question, and any command fenced under it. */
function split(text: string): [string, string] {
  const at = text.search(CODE);
  return at < 0 ? [text, ""] : [text.slice(0, at), text.slice(at)];
}

/** What's needed of you beside the questions: a command to run, a file to look at. */
function Also({ todo, only = false }: { todo: Ask[]; only?: boolean }) {
  if (!todo.length) return null;
  return (
    <div className="stage-also">
      {!only && <p>It also needs you to:</p>}
      {todo.map((a) => (
        <ReplyMd key={a.n} text={a.text} />
      ))}
    </div>
  );
}

function AnswerWords({ ask, answer }: { ask: Ask; answer: string }) {
  const down = turnedDown(answer);
  const said = down !== null ? turnedDownWords(down) : plain(ask.options.find((o) => o.letter === answer)?.label ?? answer);
  return <span className={`stage-review-a${said ? "" : " is-open"}`}>{said || "No answer yet"}</span>;
}

/** Where you are among a card's questions, each a way to it. */
function Steps({ asks, at, picks, onPlace }: { asks: Ask[]; at: Place; picks: Record<number, string>; onPlace: (at: Place) => void }) {
  const i = asks.findIndex((a) => a.n === at);
  const back = besidePlace(asks, at, -1);
  return (
    <div className="stage-steps-row">
      <button className="stage-back" disabled={back === null} onClick={() => back !== null && onPlace(back)} aria-label="Previous question" title="Previous question (←)">
        ←
      </button>
      <span className="stage-steps-n">
        {i < 0 ? asks.length === 2 ? "Both questions" : `All ${asks.length} questions` : `Question ${i + 1} of ${asks.length}`}
        {asks[i]?.name && <b> · {asks[i].name}</b>}
      </span>
      <span className="stage-pips" aria-hidden>
        {asks.map((a) => (
          <i key={a.n} className={`${a.n === at ? "is-on" : ""}${picks[a.n]?.trim() ? " is-done" : ""}`} />
        ))}
      </span>
    </div>
  );
}

/** What the thread reported, folded until it's asked for, and open when the
 *  question says too little without it. */
export function Report({ card, from, prompt = false, beside = false, children }: { card: Card; from: string; /** Under a terminal's prompt, which says what it asks. */ prompt?: boolean; /** Under questions of other replies, so its headline is said here. */ beside?: boolean; children?: ReactNode }) {
  const said = card.headline ?? opening(card.body);
  const old = card.asks.filter((a) => a.superseded);
  // A form in it is part of the answer.
  const asksThere = useMemo(() => askingIn(card).some((p) => p.block.kind === "form"), [card]);
  const [open, setOpen] = useState(!prompt && !beside && (asksThere || (!said && !!card.body.trim())));
  if (!((prompt || beside) && card.headline) && !card.body.trim() && !card.details && !card.chips.length && !card.videos.length && !old.length && !children) return null;
  return (
    <details className="rd-fold stage-report" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span>{prompt ? "What it said before" : beside ? "Its latest reply" : "What it reported"}</span>
        {beside && !open && said && <span className="inbox-earlier-first">{plain(said)}</span>}
      </summary>
      {open && (
        <div className="stage-report-body">
          {children}
          {(prompt || beside) && card.headline && <ReplyMd text={`**${card.headline}**`} />}
          {card.chips.length > 0 && (
            <div className="rd-chips">
              {card.chips.map((c, i) => (
                <span key={i} className={`rd-chip is-${c.tone}`}>
                  {c.text}
                </span>
              ))}
            </div>
          )}
          <Videos paths={card.videos} from={from} />
          {card.body && <ReplyMd text={card.body} />}
          {old.map((a) => (
            <SupersededAsk key={a.n} ask={a} said="" />
          ))}
          {card.asksNote && <ReplyMd text={card.asksNote} />}
          {card.details && <ReplyMd text={card.details} />}
        </div>
      )}
    </details>
  );
}
