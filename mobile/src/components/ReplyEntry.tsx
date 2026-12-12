// One of the agent's replies in the reader (S80): read as a card when it's
// written as one (replycard.ts), its decisions' buttons live while it's the
// latest reply, else Markdown as before. Also Home's Needs you rows: a card
// simple enough to answer there gets its buttons and a Send under the row.
// S82: its Send gives under the finger, and what went shows as a green
// "✓ Sent …" for a moment (and on the row, rising in, until it leaves).
import { memo, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { isCard, readCard, type Card } from "@shared/nebula/replycard";
import { thoughtLine, type Entry } from "@shared/nebula/transcript";
import type { Agent } from "@shared/nebula/types";
import { threadKey } from "@shared/nebula/projectThreads";
import { pick, sendPicks, sendQuick, setTaps, useSent, useTaps } from "@/nebula/cardPicks";
import { answerableInline, picksLine } from "@/nebula/replyCards";
import type { ThreadCards } from "@/nebula/useCards";
import { replyDeliver, useOutbox, type Deliver } from "@/nebula/outbox";
import { sent as sentToast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { Markdown } from "./Markdown";
import { ReplyCard } from "./ReplyCard";
import { FileChips } from "./FileChips";
import { Appear, Press } from "./Motion";
import { OutNote } from "./Outgoing";
import { C, R } from "@/theme";

/** The reader's Deliver: a reply typed into the thread through the outbox
 *  (S84), woken first when it's asleep. */
export const typeInto = replyDeliver;

/** Go ahead, Yes…: taken at the tap, its row or card answered at once. */
function quick(hostId: string, agent: Agent, n: number, text: string, deliver: Deliver) {
  haptic.press();
  sendQuick(hostId, agent, n, text, deliver, () => {
    haptic.ok();
    sentToast(`Sent ${text}`);
  });
}

export const ReplyEntry = memo(function ReplyEntry({
  hostId,
  agent,
  e,
  cards,
  deliver,
  files,
}: {
  hostId: string;
  agent: Agent;
  e: Entry;
  cards: ThreadCards;
  deliver: Deliver;
  /** S81: the files this reply names, to open full screen. */
  files?: string[];
}) {
  const card = useMemo(() => readCard(e.text), [e.text]);
  const key = threadKey(hostId, agent.id);
  const taps = useTaps(key);
  const thought = e.thought ? <Text style={styles.note}>{thoughtLine(e.thought.secs)}</Text> : null;
  const chips = files?.length ? <FileChips hostId={hostId} paths={files} thread={agent.id} /> : null;
  if (!isCard(card))
    return (
      <View style={{ gap: 8 }}>
        {thought}
        <Markdown text={e.text} />
        {chips}
      </View>
    );
  const live = cards.live === e.n && !!cards.card;
  const answered = cards.answered[e.n];
  return (
    <View style={{ gap: 8 }}>
      {thought}
      <ReplyCard
        card={card}
        picks={answered ?? (live && taps?.n === e.n ? taps.picks : {})}
        answered={!!answered}
        said={cards.said[e.n]}
        live={live}
        onPick={(n, letter) => pick(key, e.n, n, letter)}
        onSuggested={(p) => setTaps(key, e.n, p)}
        onQuick={(text) => quick(hostId, agent, e.n, text, deliver)}
      />
      {chips}
    </View>
  );
});

/** Under a Needs you row on Home: the card's decisions to tap and Send, or
 *  its Go ahead / Yes, when it's simple enough to answer without opening the
 *  thread. Nothing otherwise: the row opens it. */
export function CardAnswer({ hostId, agent, n, card }: { hostId: string; agent: Agent; n: number; card: Card }) {
  const key = threadKey(hostId, agent.id);
  const taps = useTaps(key);
  const sent = useSent(key);
  // S84: what was sent from here, from the tap: Sending…, Sent, Not sent.
  const out = useOutbox(hostId, agent.id).find((i) => i.card === n);
  if (out)
    return (
      <Appear style={styles.outRow}>
        {out.state === "failed" ? (
          <OutNote item={out} />
        ) : (
          <Text style={[styles.sent, out.state !== "sent" && styles.going]}>
            {out.state === "sent" ? `✓ Sent ${out.label ?? ""}` : `Sending ${out.label ?? ""}…`}
          </Text>
        )}
      </Appear>
    );
  if (sent?.n === n)
    return (
      <Appear>
        <Text style={[styles.sent, styles.outRow]}>✓ Sent {sent.said ?? picksLine(sent.picks)}</Text>
      </Appear>
    );
  if (!answerableInline(card)) return null;
  const picks = taps?.n === n ? taps.picks : {};
  const line = picksLine(picks);
  const deliver = typeInto(hostId, agent);
  const send = () => {
    if (!line) return;
    haptic.press();
    sendPicks(hostId, agent, { n, card }, picks, "", deliver, undefined, () => {
      haptic.ok();
      sentToast(`Sent ${line}`);
    });
  };
  return (
    <View style={styles.inline}>
      <ReplyCard
        compact
        card={card}
        picks={picks}
        answered={false}
        live
        onPick={(a, letter) => pick(key, n, a, letter)}
        onSuggested={(p) => setTaps(key, n, p)}
        onQuick={(text) => quick(hostId, agent, n, text, deliver)}
      />
      {line ? (
        <Press onPress={send} style={styles.send} accessibilityRole="button" accessibilityLabel={`Send ${line} to ${agent.name}`}>
          <Text style={styles.sendText}>Send {line}</Text>
        </Press>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  note: { color: C.faint, fontSize: 13, fontStyle: "italic" },
  inline: { gap: 10, paddingLeft: 38, paddingRight: 16, paddingBottom: 12 },
  send: { height: 42, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center" },
  sendText: { color: C.accentInk, fontSize: 15, fontWeight: "800" },
  sent: { color: C.done, fontSize: 14 },
  going: { color: C.muted },
  outRow: { paddingLeft: 38, paddingRight: 16, paddingBottom: 10, alignItems: "flex-start" },
});
