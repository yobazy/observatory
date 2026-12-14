// A thread's conversation, newest at the foot (the reader of thread/[id]):
// your messages in the project's tint and its replies in grey bubbles, a
// time divider where time has passed (S105), your messages on their way
// (S84), and how the reply to your last one is getting on (S106): Seen
// under it, the pill whose word changes where the reply will appear, the
// reply landing with its chips just behind, and a light tap as it lands.
import { useEffect, useMemo, useRef } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { doingLine, liveStep, type Entry, type Transcript } from "@shared/nebula/transcript";
import type { Agent } from "@shared/nebula/types";
import type { OutItem } from "@/nebula/outbox";
import type { ThreadCards } from "@/nebula/useCards";
import type { ThreadFiles } from "@/nebula/previewFiles";
import type { LiveLine } from "@/nebula/liveLine";
import { statusWord } from "@/nebula/home";
import { terminalHref } from "@/nebula/routes";
import { entryDividers } from "@/nebula/chatDividers";
import { useArrival } from "@/nebula/useArrival";
import { track } from "@/metrics/track";
import { haptic } from "@/lib/haptics";
import { EntryView } from "./Entry";
import { ReplyEntry, typeInto } from "./ReplyEntry";
import { OutBubble } from "./Outgoing";
import { AutoContinueCard, IdleDivider } from "./Health";
import { Skeleton } from "./Motion";
import { TimeDivider } from "./Bubble";
import { ARRIVE, ArrivalPill, Fade, Land, Seen, pillWord } from "./Arrival";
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

  return (
    <FlatList
      inverted
      data={rows}
      keyExtractor={(e: Row) => ("out" in e ? e.out.id : String(e.n))}
      extraData={[cards, files, tint, times, arrival]}
      renderItem={({ item }) =>
        "out" in item ? (
          <OutBubble item={item.out} tint={tint} />
        ) : (
          <View style={styles.row}>
            {times.has(item.n) ? <TimeDivider label={times.get(item.n)!} /> : null}
            {
              // S80: a reply written as a card reads as one. S106: a reply
              // just in lands, its chips following.
              item.kind === "claude" ? (
                <Land on={fresh(item.n)}>
                  <ReplyEntry hostId={hostId} agent={agent} e={item} cards={cards} deliver={typeInto(hostId, agent)} files={files.byEntry[item.n]} bubble land={fresh(item.n)} />
                </Land>
              ) : item.kind === "summary" ? (
                <View>
                  <IdleDivider hostId={hostId} agentId={agent.id} entry={item} />
                  <EntryView e={item} last={item.n === lastN} />
                </View>
              ) : (
                <EntryView e={item} last={item.n === lastN} tint={tint} />
              )
            }
            {arrival.seen && item.n === arrival.message ? <Seen /> : null}
          </View>
        )
      }
      contentContainerStyle={styles.list}
      ItemSeparatorComponent={() => <View style={{ height: 14 }} />}
      keyboardDismissMode="interactive"
      ListHeaderComponent={
        <View>
          <AutoContinueCard hostId={hostId} agentId={agent.id} />
          {going ? null : (
            <Fade on={opened.current} delay={ARRIVE.word}>
              <Text style={styles.state}>{statusWord(agent.status)}</Text>
            </Fade>
          )}
          <ArrivalPill
            show={going}
            word={pillWord(arrival, doing)}
            since={arrival.since ?? agent.status_changed_at}
            hue={hue}
            printed={printed}
            onPress={() => {
              haptic.tap();
              track("action", "live_line.open", {}, hostId);
              router.push(terminalHref(hostId, agent.id));
            }}
          />
        </View>
      }
      ListEmptyComponent={transcript === undefined ? <Skeleton rows={4} kind="bubbles" label="Reading" /> : <Text style={styles.state}>Nothing said yet.</Text>}
    />
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: 16, paddingVertical: 14 },
  row: { gap: 10 },
  state: { color: C.faint, fontSize: 13, marginTop: 12, textAlign: "center" },
});
