// A thread's conversation, newest at the foot (the reader of thread/[id]):
// your messages in the project's tint and its replies in grey bubbles, a
// time divider where time has passed (S105), your messages on their way
// (S84), and how the reply to your last one is getting on (S106): Seen
// under it, the pill whose word changes where the reply will appear, the
// reply landing with its chips just behind, and a light tap as it lands.
// S111, as Duet moves: the rows glide to their place on a spring (Glide),
// Seen comes SEEN_DELAY_MS after the send and fades when the next goes,
// "• • •" waits where the reply will go and widens into it.
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { doingLine, liveStep, type Entry, type Transcript } from "@shared/nebula/transcript";
import type { Agent } from "@shared/nebula/types";
import type { OutItem } from "@/nebula/outbox";
import type { ThreadCards } from "@/nebula/useCards";
import type { ThreadFiles } from "@/nebula/previewFiles";
import type { LiveLine } from "@/nebula/liveLine";
import { onItsWay, restWord } from "@/nebula/threadWords";
import { terminalHref } from "@/nebula/routes";
import { entryDividers } from "@/nebula/chatDividers";
import { useArrival, waitingDots } from "@/nebula/useArrival";
import { track } from "@/metrics/track";
import { haptic } from "@/lib/haptics";
import { EntryView } from "./Entry";
import { ReplyEntry, typeInto } from "./ReplyEntry";
import { OutBubble } from "./Outgoing";
import { AutoContinueCard, IdleDivider } from "./Health";
import { Skeleton } from "./Motion";
import { TimeDivider } from "./Bubble";
import { ARRIVE, ArrivalPill, Fade, Seen, pillWord, useSeenAfter } from "./Arrival";
import { GlideRow, useGlide } from "./Glide";
import { DOTS_SIZE, WaitingBubble, type Size } from "./Waiting";
import { C } from "@/theme";

/** A row of the conversation: an entry of its transcript, or a message of yours on its way (S84). */
type Row = Entry | { out: OutItem };

export function ThreadChat({
  hostId,
  agent,
  transcript,
  out,
  cards,
  files,
  tint,
  hue,
  live,
  onLiveSeen,
}: {
  hostId: string;
  agent: Agent;
  /** undefined while it's first read. */
  transcript: Transcript | undefined;
  out: OutItem[];
  cards: ThreadCards;
  files: Pick<ThreadFiles, "byEntry">;
  tint: string;
  hue: number | null;
  /** What its terminal shows while it works (round 1). */
  live: LiveLine | null;
  /** Its printed line is on screen. */
  onLiveSeen(): void;
}) {
  const list = transcript?.entries;
  const lastN = list?.length ? list[list.length - 1].n : -1;
  const rows = useMemo((): Row[] => [...out.map((o): Row => ({ out: o })).reverse(), ...[...(list ?? [])].reverse()], [list, out]);
  const times = useMemo(() => entryDividers(list ?? []), [list]);
  const { arrival, going, fresh } = useArrival(agent, list, transcript?.turnEndedAt, out);

  // Your message is on its way: the last turn's "Done" isn't about it.
  const rest = restWord(agent.status, onItsWay(agent.status, arrival.phase, out));

  // While it works: the step its log is on, else its spinner's words, and
  // the last line its terminal printed, under the pill.
  const step = going ? liveStep(list, false) : null;
  const doing = step ? doingLine(step) : (live?.busy ?? "Working");
  const printed = going && live?.line && live.line !== doing && !doing.endsWith(live.line) ? live.line : null;
  useEffect(() => {
    if (printed) onLiveSeen();
  }, [!!printed, onLiveSeen]);
  // Drawn since the thread opened: the line under a turn just ended waits
  // for the pill to fade before it comes in.
  const opened = useRef(false);
  useEffect(() => void (opened.current = true), []);

  // S111: Seen a moment after the send; the one before fades as it goes.
  const seenOn = useSeenAfter(arrival.seen, arrival.since) ? arrival.message : null;
  const leaving = useLeaving(seenOn);
  // The waiting bubble, and its size for the reply that grows out of it.
  const dots = going && waitingDots(arrival, list ?? []);
  const dotsSize = useRef<Size>(DOTS_SIZE);
  const { glider, Provider } = useGlide();
  // Your message's own copy takes the place of the one on its way.
  const outWas = useRef(out);
  const went = outWas.current.filter((o) => !out.some((x) => x.id === o.id));
  const sentOne = out[out.length - 1] ?? went[went.length - 1];
  if (sentOne && arrival.message !== null) glider.alias(String(arrival.message), sentOne.id);
  outWas.current = out;
  // What the rows show besides their entry, kept as one value between renders.
  const extra = useMemo(() => [cards, files, tint, times, arrival, seenOn, leaving], [cards, files, tint, times, arrival, seenOn, leaving]);

  return (
    <Provider value={glider}>
    <View style={styles.frame} ref={(n: unknown) => glider.frame(n as Parameters<typeof glider.frame>[0])}>
    <FlatList
      inverted
      onScrollBeginDrag={glider.cancel}
      onScroll={glider.rebase}
      scrollEventThrottle={16}
      data={rows}
      keyExtractor={(e: Row) => ("out" in e ? e.out.id : String(e.n))}
      extraData={extra}
      renderItem={({ item }) =>
        "out" in item ? (
          <GlideRow id={item.out.id}>
            <OutBubble item={item.out} tint={tint} />
          </GlideRow>
        ) : (
          <GlideRow id={String(item.n)} style={styles.row}>
            {times.has(item.n) ? <TimeDivider label={times.get(item.n)!} /> : null}
            {
              // S80: a reply written as a card reads as one. S106: a reply
              // just in lands, its chips following; S111: growing out of
              // the waiting bubble.
              item.kind === "claude" ? (
                <ReplyEntry
                  hostId={hostId}
                  agent={agent}
                  e={item}
                  cards={cards}
                  deliver={typeInto(hostId, agent)}
                  files={files.byEntry[item.n]}
                  bubble
                  land={fresh(item.n)}
                  grow={fresh(item.n) ? dotsSize.current : undefined}
                />
              ) : item.kind === "summary" ? (
                <View>
                  <IdleDivider hostId={hostId} agentId={agent.id} entry={item} />
                  <EntryView e={item} last={item.n === lastN} />
                </View>
              ) : (
                <EntryView e={item} last={item.n === lastN} tint={tint} />
              )
            }
            {item.n === seenOn ? <Seen /> : item.n === leaving ? <Seen leaving /> : null}
          </GlideRow>
        )
      }
      contentContainerStyle={styles.list}
      ItemSeparatorComponent={Gap}
      // Any drag on the conversation puts the keyboard away.
      keyboardDismissMode="on-drag"
      ListHeaderComponent={
        <GlideRow id="foot">
          <AutoContinueCard hostId={hostId} agentId={agent.id} said={!!transcript?.limit} />
          {/* The dots and what it's doing are one line, not two. The status
              takes that line's place, so the pill fades out over it. */}
          <View style={styles.working}>
            {going ? null : (
              <View style={styles.rest}>
                {/* Its line stays while there's nothing to say, so the conversation doesn't move. */}
                <Fade key={rest ?? ""} on={opened.current} delay={ARRIVE.fade}>
                  <Text style={styles.state}>{rest ?? " "}</Text>
                </Fade>
              </View>
            )}
            {dots ? (
              <View style={styles.dots}>
                <WaitingBubble onSize={(size) => (dotsSize.current = size)} />
              </View>
            ) : null}
            <ArrivalPill
              show={going}
              word={pillWord(arrival, doing)}
              since={arrival.since ?? agent.status_changed_at}
              hue={hue}
              printed={printed}
              beside={dots}
              onPress={() => {
                haptic.tap();
                track("action", "live_line.open", {}, hostId);
                router.push(terminalHref(hostId, agent.id));
              }}
            />
          </View>
        </GlideRow>
      }
      ListEmptyComponent={transcript === undefined ? <Skeleton rows={4} kind="bubbles" label="Reading" /> : <Text style={styles.state}>Nothing said yet.</Text>}
    />
    </View>
    </Provider>
  );
}

function Gap() {
  return <View style={styles.gap} />;
}

/** The message whose Seen is fading out: the one that had it, for as long
 *  as the fade takes once it goes. */
function useLeaving(on: number | null): number | null {
  const was = useRef(on);
  const [leaving, setLeaving] = useState<number | null>(null);
  if (was.current !== on) {
    if (was.current !== null) setLeaving(was.current);
    was.current = on;
  }
  useEffect(() => {
    if (leaving === null) return;
    const t = setTimeout(() => setLeaving(null), ARRIVE.fade);
    return () => clearTimeout(t);
  }, [leaving]);
  return leaving === on ? null : leaving;
}

const styles = StyleSheet.create({
  frame: { flex: 1 },
  list: { paddingHorizontal: 16, paddingVertical: 14 },
  gap: { height: 14 },
  row: { gap: 10 },
  state: { color: C.faint, fontSize: 13, marginTop: 12, textAlign: "center" },
  working: { flexDirection: "row", alignItems: "flex-start", gap: 2 },
  rest: { flex: 1 },
  dots: { paddingTop: 14 },
});
