// One of the agent's replies in the reader (S80): read as a card when it's
// written as one (replycard.ts), its decisions' buttons live while it's the
// latest reply, else Markdown as before. Also Home's Needs you rows: a card
// simple enough to answer there gets its buttons and a Send under the row.
import { memo, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { isCard, readCard, type Card } from "@shared/nebula/replycard";
import { thoughtLine, type Entry } from "@shared/nebula/transcript";
import type { Agent } from "@shared/nebula/types";
import { threadKey } from "@shared/nebula/projectThreads";
import { pick, sendPicks, sendQuick, setTaps, useSent, useTaps } from "@/nebula/cardPicks";
import { answerableInline, picksLine } from "@/nebula/replyCards";
import type { ThreadCards } from "@/nebula/useCards";
import { reply } from "@/nebula/screen";
import { errText } from "@/nebula/client";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { Markdown } from "./Markdown";
import { ReplyCard } from "./ReplyCard";
import { FileChips } from "./FileChips";
import { C, R } from "@/theme";

/** A reply typed into the thread, woken first when it's asleep. */
export const typeInto = (hostId: string, agent: Agent) => async (text: string) => {
  if (!agent.alive) toast(`Starting ${agent.name}…`);
  await reply(hostId, agent, text);
};

async function quick(hostId: string, agent: Agent, n: number, text: string, deliver: (t: string) => Promise<unknown>) {
  haptic.press();
  try {
    await sendQuick(hostId, agent, n, text, deliver);
    haptic.ok();
  } catch (e) {
    haptic.warn();
    toast(errText(e), 4_000);
  }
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
  deliver(text: string): Promise<unknown>;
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
        onQuick={(text) => void quick(hostId, agent, e.n, text, deliver)}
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
  const [busy, setBusy] = useState(false);
  if (sent?.n === n) return <Text style={styles.sent}>Sent {sent.said ?? picksLine(sent.picks)}</Text>;
  if (!answerableInline(card)) return null;
  const picks = taps?.n === n ? taps.picks : {};
  const line = picksLine(picks);
  const deliver = typeInto(hostId, agent);
  const send = async () => {
    setBusy(true);
    haptic.press();
    try {
      await sendPicks(hostId, agent, { n, card }, picks, "", deliver);
      haptic.ok();
    } catch (e) {
      haptic.warn();
      toast(errText(e), 4_000);
    } finally {
      setBusy(false);
    }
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
        onQuick={(text) => void quick(hostId, agent, n, text, deliver)}
      />
      {line ? (
        <Pressable onPress={() => void send()} disabled={busy} style={({ pressed }) => [styles.send, pressed && { opacity: 0.8 }]} accessibilityRole="button" accessibilityLabel={`Send ${line} to ${agent.name}`}>
          {busy ? <ActivityIndicator color={C.accentInk} size="small" /> : <Text style={styles.sendText}>Send {line}</Text>}
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  note: { color: C.faint, fontSize: 13, fontStyle: "italic" },
  inline: { gap: 10, paddingLeft: 38, paddingRight: 16, paddingBottom: 12 },
  send: { height: 42, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center" },
  sendText: { color: C.accentInk, fontSize: 15, fontWeight: "800" },
  sent: { color: C.done, fontSize: 14, paddingLeft: 38, paddingBottom: 10 },
});
