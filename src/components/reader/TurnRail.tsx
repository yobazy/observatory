// The rail of your messages down the side of the Read view.
import { useEffect, useMemo, useRef, useState } from "react";
import type { turnsOf } from "../../nebula/replyPassage";
import { readCard } from "../../nebula/replycard";
import { withoutAdded } from "../../nebula/addedLines";
import { messageTime, plainPreview } from "../../nebula/readerTurns";
import { RAIL_MAX, railFits, railTicks } from "../../nebula/railTicks";
import type { Entry } from "../../nebula/transcript";
import { ContextMenu } from "../Menu";

/** What the rail's card says of the turn at prompt `n`: its prompt and its
 *  last reply, as plain words, and when you sent it. */
export function previewOf(entries: Entry[], n: number) {
  const at = entries.findIndex((e) => e.n === n);
  const next = entries.findIndex((e, i) => i > at && e.kind === "you");
  const reply = entries
    .slice(at + 1, next < 0 ? undefined : next)
    .filter((e) => e.kind === "claude")
    .pop();
  const card = reply ? readCard(reply.text) : null;
  return {
    at: entries[at]?.at ?? 0,
    prompt: plainPreview(withoutAdded(entries[at]?.text ?? "")),
    reply: reply ? plainPreview(card?.headline ? `${card.headline} ${card.body}` : reply.text) : "",
  };
}

/** The thread's turns as ticks down the side: the one you're reading is
 *  lit, each is colored by how its last reply ended, and hovering or
 *  focusing one shows its prompt (two lines) and reply (three) in a card
 *  beside it. A click goes to it. A thread with more turns than fit shows
 *  some of them, spread from first to last (railTicks.ts), over three dots
 *  that list them all as a menu: each with its time, the one you're
 *  reading ticked, found by typing its first word.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/viewport/rail/NativeChatMessageRail.tsx */
export function TurnRail({
  turns,
  active,
  preview,
  onPick,
}: {
  turns: ReturnType<typeof turnsOf>;
  active: number | null;
  preview: (n: number) => { prompt: string; reply: string; at?: number };
  onPick: (n: number) => void;
}) {
  const [card, setCard] = useState<{ n: number; top: number } | null>(null);
  const rail = useRef<HTMLElement>(null);
  const leaving = useRef(0);
  const show = (n: number, tick: HTMLElement) => {
    window.clearTimeout(leaving.current);
    const box = rail.current?.offsetParent?.getBoundingClientRect();
    const at = tick.getBoundingClientRect();
    if (box) setCard({ n, top: at.top + at.height / 2 - box.top });
  };
  const hide = () => {
    window.clearTimeout(leaving.current);
    leaving.current = window.setTimeout(() => setCard(null), 100);
  };
  useEffect(() => () => window.clearTimeout(leaving.current), []);
  const said = card ? preview(card.n) : null;
  // As many ticks as the Read view's height has room for.
  const [max, setMax] = useState(RAIL_MAX);
  useEffect(() => {
    const view = rail.current?.offsetParent;
    if (!view) return;
    const watch = new ResizeObserver(() => setMax(railFits(view.clientHeight)));
    watch.observe(view);
    return () => watch.disconnect();
  }, []);
  // The dots take a tick's room.
  const some = turns.length > max;
  const ticks = railTicks(turns.length, active === null ? null : turns.findIndex((x) => x.n === active), some ? max - 1 : max);
  const [all, setAll] = useState<{ x: number; y: number } | null>(null);
  // Made as the menu opens, not on every draw: a long thread has hundreds.
  const items = useMemo(
    () =>
      (all ? turns : []).map((x) => {
        const at = preview(x.n).at;
        const said = /^(\[Image #\d+\]\s*)+$/.test(x.prompt) ? "" : x.prompt;
        // The time after the words, so typing its first word still finds one.
        return { label: `${said || "A picture"}${at ? `  ·  ${messageTime(at)}` : ""}`, checked: x.n === active, radio: true, run: () => onPick(x.n) };
      }),
    [all, turns, active],
  );
  return (
    <>
      <nav ref={rail} className={`rd-rail${card ? " is-open" : ""}`} aria-label="Your messages" onPointerLeave={hide}>
        {ticks.map((i) => ({ x: turns[i], i })).map(({ x, i }) => (
          <button
            key={x.n}
            className={`rd-rail-tick${x.tone ? ` is-${x.tone}` : ""}${x.n === (card?.n ?? active) ? " is-lit" : ""}`}
            aria-label={`Message ${i + 1} of ${turns.length}: ${x.prompt}`}
            aria-current={x.n === active ? "true" : undefined}
            onPointerEnter={(e) => e.pointerType !== "touch" && show(x.n, e.currentTarget)}
            onFocus={(e) => e.currentTarget.matches(":focus-visible") && show(x.n, e.currentTarget)}
            onBlur={hide}
            onClick={() => {
              setCard(null);
              onPick(x.n);
            }}
          >
            <span aria-hidden />
          </button>
        ))}
        {some && (
          <button
            className="rd-rail-all"
            aria-label={`All ${turns.length} of your messages`}
            title={`All ${turns.length} of your messages`}
            aria-haspopup="menu"
            aria-expanded={!!all}
            onClick={(e) => {
              const at = e.currentTarget.getBoundingClientRect();
              setCard(null);
              setAll({ x: at.left, y: at.top });
            }}
          >
            <span aria-hidden />
          </button>
        )}
      </nav>
      {all && (
        <ContextMenu
          label="Your messages"
          x={all.x}
          y={all.y}
          items={items}
          onClose={() => setAll(null)}
        />
      )}
      {card && said && (
        <div className="rd-rail-card" style={{ top: card.top }} aria-hidden onPointerEnter={() => window.clearTimeout(leaving.current)} onPointerLeave={hide}>
          <p className="rd-rail-prompt">{said.prompt}</p>
          {said.reply && <p className="rd-rail-reply">{said.reply}</p>}
        </div>
      )}
    </>
  );
}
