// One of the agent's replies in the reader (S80): read as a card when it's
// written as one (replycard.ts), its decisions' buttons live while it's the
// latest reply, else Markdown as before. S82: what went shows as a green
// "✓ Sent …" for a moment. S84: a quick answer is taken at the tap.
// Decisions round 2: the card's main button, "Send ★ 1 B · 2 A" held a
// moment with Undo (the same hold as the Decisions tab's, by the same id,
// sending only the picks: what's in the reply box stays there), or "Use its
// 2 ★ picks". Round 3: a tap on an option while its picks are held stops
// them going and changes them (`tapOption`, as the Decisions card does);
// held when the app was closed, the card says it wasn't sent. S105: in the
// reader, what it said sits in a grey bubble (`bubble`), its thinking line
// above and its files under; a lead's chat has its own bubble around it.
// S106: a reply just in (`land`) has its chips follow it in, 60 ms apart.
// S111: in the reader, a reply just in grows out of the waiting bubble
// (`grow`, its size) with its text swept in, and its chips follow that.
import { memo, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { isCard, readCard } from "@shared/nebula/replycard";
import { thoughtLine, type Entry } from "@shared/nebula/transcript";
import type { Agent } from "@shared/nebula/types";
import { threadKey } from "@shared/nebula/projectThreads";
import { decisionKey } from "@shared/nebula/waiting";
import type { Card } from "@shared/nebula/replycard";
import { alongQuick, answering, sendPicks, sendQuick, setTaps, tapsOf, answerFor, useTaps } from "@/nebula/cardPicks";
import { picksLine, type Picks, type Skip } from "@/nebula/replyCards";
import { holdPicks, tapOption, undoSoon } from "@/nebula/decisionSend";
import { sendNow, useLater, useUnsent } from "@/nebula/laterSend";
import type { Main } from "./CardSend";
import { onOutbox, replyDeliver, type Deliver } from "@/nebula/outbox";
import { sent as sentToast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { same } from "@/lib/same";
import { shotsIn } from "@shared/nebula/replyBlocks";
import { sendAnswer } from "@/nebula/answer";
import { alongWith, blocksId, NOTHING } from "@/nebula/replyBlocks";
import { BlockHomeContext, type BlockHome } from "./blocks/context";
import { ReplyMd } from "./blocks/ReplyMd";
import { ReplyCard } from "./ReplyCard";
import { FileChips } from "./FileChips";
import { ReplyBubble } from "./Bubble";
import { Land } from "./Arrival";
import { GrowBubble, type Size } from "./Waiting";
import { chipDelay } from "@/lib/glide";
import { C, LH, T } from "@/theme";

/** The reader's Deliver: a reply typed into the thread through the outbox
 *  (S84), woken first when it's asleep. */
export const typeInto = replyDeliver;

/** The card's picks as they are now, without a note: what "Send ★ its
 *  picks" sends once its Undo has run out. */
function sendHeld(hostId: string, agent: Agent, at: { n: number; card: Card }, deliver: Deliver, skip?: Skip) {
  const t = tapsOf(threadKey(hostId, agent.id));
  const picked = t?.n === at.n ? t.picks : {};
  const along = answering(hostId, agent.id, at.n) ? NOTHING : alongWith(blocksId(hostId, agent, at.n), at.card, "");
  const said = [picksLine(picked), ...along.names].filter(Boolean).join(" · ");
  if (!said) return;
  sendPicks(hostId, agent, at, picked, "", deliver, skip, () => {
    haptic.ok();
    sentToast(`Sent ${said}`);
  }, along);
}

/** Go ahead, Yes…: taken at the tap, its row or card answered at once. */
function quick(hostId: string, agent: Agent, at: { n: number; card: Card }, text: string, deliver: Deliver, skip?: Skip) {
  haptic.press();
  const { names } = alongQuick(hostId, agent, at);
  sendQuick(hostId, agent, at, text, deliver, () => {
    haptic.ok();
    sentToast(`Sent ${[text, ...names].join(" · ")}`);
  }, skip);
}

interface ReplyProps {
  hostId: string;
  agent: Agent;
  e: Entry;
  /** It's the latest, with a card whose buttons still answer. */
  live: boolean;
  /** What its card was answered with. */
  answered?: Picks;
  /** The quick answer this phone sent to it. */
  sentWord?: string;
  /** Your message after it, whole. */
  after?: string;
  deliver: Deliver;
  /** S81: the files this reply names, to open full screen. */
  files?: string[];
  /** Messages that aren't you speaking (a lead's event lines). */
  skip?: Skip;
  /** Draw what it said in a reply's bubble (the reader's; S105). */
  bubble?: boolean;
  /** Just in (S106): its card's chips and its files follow it, one after another. */
  land?: boolean;
  /** Just in, in the reader (S111): grow out of the waiting bubble, this size. */
  grow?: Size;
}

export const ReplyEntry = memo(function ReplyEntry({
  hostId,
  agent,
  e,
  live,
  answered,
  sentWord,
  after,
  deliver,
  files,
  skip,
  bubble,
  land: landing,
  grow: growing,
}: ReplyProps) {
  // As it was when first drawn: the time it's new for running out must not
  // draw its bubble afresh.
  const [land] = useState(landing);
  const [grow] = useState(growing);
  const card = useMemo(() => readCard(e.text), [e.text]);
  const key = threadKey(hostId, agent.id);
  const taps = useTaps(key);
  const held = { id: decisionKey(key, { prompt: false, n: e.n, agent }), hostId, agent, n: e.n };
  const later = useLater(held.id);
  const unsent = useUnsent(held.id);
  const thought = e.thought ? <Text style={styles.note}>{thoughtLine(e.thought.secs)}</Text> : null;
  // After the card's own chips and its Needs you, when it has them.
  const before = isCard(card) ? card.chips.length + (card.asks.length || card.asksNote ? 1 : 0) : 0;
  // Those its own `shots` show aren't offered again under it.
  const drawn = useMemo(() => shotsIn(e.text).map((p) => p.replace(/^(?:~|\.{1,2})?\//, "/")), [e.text]);
  const rest = files?.filter((f) => !drawn.some((p) => f === p || f.endsWith(p.startsWith("/") ? p : `/${p}`)));
  const picks = answered ?? (live && taps?.n === e.n ? taps.picks : {});
  const onPick = (n: number, letter: string) => void tapOption(held.id, key, e.n, n, letter);
  // What you'd put in is in the message answering it, sent or to Retry or Edit.
  const out = useSyncExternalStore(onOutbox, () => answerFor(hostId, agent.id, e.n));
  const home: BlockHome = {
    hostId,
    agentId: agent.id,
    id: blocksId(hostId, agent, e.n),
    live: live && !answered && !out,
    latest: after === undefined && !answered && !out,
    waits: out?.state === "failed",
    asks: card.asks,
    picks,
    pick: onPick,
    said: out?.text ?? after ?? null,
    send: () => void sendAnswer(hostId, agent, { n: e.n, card }, deliver, { skip, all: true }),
  };
  const chips = rest?.length ? (
    <Land on={!!land} delay={chipDelay(before)}>
      <FileChips hostId={hostId} paths={rest} thread={agent.id} />
    </Land>
  ) : null;
  const said = (body: ReactNode) => <BlockHomeContext.Provider value={home}>{!bubble ? body : grow ? <GrowBubble from={grow}>{body}</GrowBubble> : <ReplyBubble>{body}</ReplyBubble>}</BlockHomeContext.Provider>;
  if (!isCard(card))
    return (
      <View style={{ gap: 8 }}>
        {thought}
        {said(<ReplyMd text={e.text} />)}
        {chips}
      </View>
    );
  return (
    <View style={{ gap: 8 }}>
      {thought}
      {said(
      <ReplyCard
        card={card}
        picks={picks}
        answered={!!answered}
        said={sentWord}
        live={live}
        land={land}
        onPick={onPick}
        hold={{
          later,
          unsent,
          onMain: (m: Main) => (m.kind === "hold" ? holdPicks(held, m.picks, () => sendHeld(hostId, agent, { n: e.n, card }, deliver, skip), "reader", true, { names: alongQuick(hostId, agent, { n: e.n, card }).names }) : setTaps(key, e.n, { ...(taps?.n === e.n ? taps.picks : {}), ...m.picks })),
          onNow: () => sendNow(held.id),
          onUndo: () => undoSoon(held),
        }}
        onQuick={(text) => quick(hostId, agent, { n: e.n, card }, text, deliver, skip)}
      />,
      )}
      {chips}
    </View>
  );
}, alike);

/** Whether a reply would be drawn just as it is. Only the one still to be
 *  answered goes by its thread's own state and how to reach it. */
function alike(a: ReplyProps, b: ReplyProps): boolean {
  return (
    a.hostId === b.hostId &&
    a.agent.id === b.agent.id &&
    a.e === b.e &&
    a.live === b.live &&
    a.sentWord === b.sentWord &&
    a.after === b.after &&
    a.skip === b.skip &&
    a.bubble === b.bubble &&
    same(a.answered, b.answered) &&
    same(a.files, b.files) &&
    (!b.live || (a.agent === b.agent && a.deliver === b.deliver))
  );
}

const styles = StyleSheet.create({
  note: { color: C.faint, fontSize: T.note, lineHeight: LH.note, fontStyle: "italic" },
});
