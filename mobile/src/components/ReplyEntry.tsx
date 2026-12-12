// One of the agent's replies in the reader (S80): read as a card when it's
// written as one (replycard.ts), its decisions' buttons live while it's the
// latest reply, else Markdown as before. S82: what went shows as a green
// "✓ Sent …" for a moment. S84: a quick answer is taken at the tap.
import { memo, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { isCard, readCard } from "@shared/nebula/replycard";
import { thoughtLine, type Entry } from "@shared/nebula/transcript";
import type { Agent } from "@shared/nebula/types";
import { threadKey } from "@shared/nebula/projectThreads";
import { pick, sendQuick, setTaps, useTaps } from "@/nebula/cardPicks";
import type { ThreadCards } from "@/nebula/useCards";
import { replyDeliver, type Deliver } from "@/nebula/outbox";
import { sent as sentToast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { Markdown } from "./Markdown";
import { ReplyCard } from "./ReplyCard";
import { FileChips } from "./FileChips";
import { C } from "@/theme";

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

const styles = StyleSheet.create({
  note: { color: C.faint, fontSize: 13, fontStyle: "italic" },
});
