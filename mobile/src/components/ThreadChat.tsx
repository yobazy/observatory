// A thread's conversation, newest at the foot (the reader of thread/[id]):
// your messages in the project's tint and its replies in grey bubbles, a
// time divider where time has passed (S105), your messages on their way
// (S84), and how the reply to your last one is getting on (S106): Seen
// under it, the pill whose word changes where the reply will appear, the
// reply landing with its chips just behind, and a light tap as it lands.
// S111, as Duet moves: the rows glide to their place on a spring (Glide),
// Seen comes SEEN_DELAY_MS after the send and fades when the next goes,
// "• • •" waits where the reply will go and widens into it.
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { MORPH_MS, SWEEP_MS } from "@shared/nebula/motion";
import { doingLine, liveStep, type Entry, type Transcript } from "@shared/nebula/transcript";
import type { Agent } from "@shared/nebula/types";
import type { Deliver, OutItem } from "@/nebula/outbox";
import type { ThreadCards } from "@/nebula/useCards";
import type { ThreadFiles } from "@/nebula/previewFiles";
import type { LiveLine } from "@/nebula/liveLine";
import { useThreadWord } from "@/nebula/threadState";
import { onItsWay, restWord } from "@/nebula/threadWords";
import { terminalHref } from "@/nebula/routes";
import { entryDividers } from "@/nebula/chatDividers";
import { useArrival, waitingDots } from "@/nebula/useArrival";
import { track } from "@/metrics/track";
import type { Picks } from "@/nebula/replyCards";
import { haptic } from "@/lib/haptics";
import { stillNow } from "@/lib/motion";
import { NewestButton, useReadBack } from "@/lib/readBack";
import { same } from "@/lib/same";
import { EntryView } from "./Entry";
import { ReplyEntry, typeInto } from "./ReplyEntry";
import { OutBubble } from "./Outgoing";
import { AutoContinueCard, IdleDivider } from "./Health";
import { Skeleton, Veil } from "./Motion";
import { TimeDivider } from "./Bubble";
import { ARRIVE, ArrivalPill, Fade, Seen, pillWord, useSeenAfter } from "./Arrival";
import { useLinger } from "@/lib/linger";
import { GlideBase, GlidePlayer, GlideRow, useGlide } from "./Glide";
import { DOTS_SIZE, WaitingBubble, type Size } from "./Waiting";
import { C, T } from "@/theme";

/** A row of the conversation: an entry of its transcript, or a message of yours on its way (S84). */
type Row = Entry | { out: OutItem };

export const ThreadChat = memo(function ThreadChat({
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
  // Sliding in with the screen, only what shows is drawn with it.
  const [atOnce] = useState(list ? 3 : 8);
  const lastN = list?.length ? list[list.length - 1].n : -1;
  // By which messages are on their way, not how far each is: a send takes
  // half a dozen steps, and its own bubble alone says them (OutRow).
  const sending = out.map((o) => o.id).join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo((): Row[] => [...out.map((o): Row => ({ out: o })).reverse(), ...[...(list ?? [])].reverse()], [list, sending]);
  const times = useMemo(() => entryDividers(list ?? []), [list]);
  const { arrival, going, fresh } = useArrival(agent, list, transcript?.turnEndedAt, out);

  // Your message is on its way: the last turn's "Done" isn't about it.
  const label = useThreadWord(hostId, agent);
  const rest = restWord(label, onItsWay(agent.status, arrival.phase, out));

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
  const dots = useLinger(going && waitingDots(arrival, list ?? []), lastN);
  const dotsSize = useRef<Size>(DOTS_SIZE);
  // Reading back, a reply or a step of your send leaves your place alone.
  const at = useRef<FlatList<Row>>(null);
  const { reading, news, list: place } = useReadBack(newestOf(list?.at(-1)));
  const { glider, Provider } = useGlide(reading);
  // What you send yourself is at the foot, and you're there for it.
  const outCount = useRef(out.length);
  useEffect(() => {
    if (out.length > outCount.current && reading.current) at.current?.scrollToOffset({ offset: 0, animated: !stillNow() });
    outCount.current = out.length;
  }, [out.length, reading]);
  const frameAt = useCallback((n: unknown) => glider.frame(n as Parameters<typeof glider.frame>[0]), [glider]);
  // Your message's own copy takes the place of the one on its way.
  const outWas = useRef(out);
  const went = outWas.current.filter((o) => !out.some((x) => x.id === o.id));
  const sentOne = out[out.length - 1] ?? went[went.length - 1];
  if (sentOne && arrival.message !== null) glider.alias(String(arrival.message), sentOne.id);
  outWas.current = out;
  // The thread as the rows go by it: its status moving is only a card still
  // to answer's business (`alike`), and mustn't draw the list again.
  const asks = !!cards.card;
  const held = useRef(agent);
  if (asks || held.current.id !== agent.id) held.current = agent;
  const rowAgent = held.current;
  const deliver = useMemo(() => typeInto(hostId, rowAgent), [hostId, rowAgent]);
  // Each row is handed only what it shows, so one whose words, answer and
  // files are as they were isn't drawn again (ChatRow, ReplyEntry).
  const freshRef = useRef(fresh);
  freshRef.current = fresh;
  const renderItem = useCallback(
    ({ item }: { item: Row }) =>
      "out" in item ? (
        <GlideRow id={item.out.id} own={MORPH_MS}>
          <OutRow item={item.out} tint={tint} />
        </GlideRow>
      ) : (
        <ChatRow
          hostId={hostId}
          agent={rowAgent}
          e={item}
          last={item.n === lastN}
          tint={tint}
          time={times.get(item.n)}
          seen={item.n === seenOn ? "on" : item.n === leaving ? "leaving" : null}
          live={cards.live === item.n && !!cards.card}
          answered={cards.answered[item.n]}
          sentWord={cards.said[item.n]}
          after={cards.after.get(item.n)}
          files={files.byEntry[item.n]}
          deliver={deliver}
          fresh={freshRef.current(item.n)}
          dotsSize={dotsSize}
        />
      ),
    [hostId, rowAgent, lastN, tint, times, seenOn, leaving, cards, files, deliver],
  );

  // Kept while its rows are: the pill's every word would otherwise draw the
  // list and each row's wrapping again. What moves under them has its own way
  // in (FootContext).
  const unread = transcript === undefined;
  const shownList = useMemo(
    () => (
      <FlatList
        ref={at}
        inverted
        {...place}
        data={rows}
        keyExtractor={rowKey}
        // A screenful at once, then a few at a time either side, so a long
        // thread opens and scrolls without drawing all of it.
        initialNumToRender={atOnce}
        maxToRenderPerBatch={4}
        updateCellsBatchingPeriod={32}
        windowSize={7}
        renderItem={renderItem}
        contentContainerStyle={styles.list}
        ItemSeparatorComponent={Gap}
        // Any drag on the conversation puts the keyboard away.
        keyboardDismissMode="on-drag"
        ListHeaderComponent={FOOT}
        ListEmptyComponent={unread ? undefined : <Text style={styles.state}>Nothing said yet.</Text>}
      />
    ),
    [rows, renderItem, unread, place.maintainVisibleContentPosition],
  );
  const onSize = useCallback((size: Size) => (dotsSize.current = size), []);
  const since = arrival.since ?? agent.status_changed_at;
  const word = pillWord(arrival, doing);
  const said = !!transcript?.limit;
  const foot = useMemo<FootSays>(
    () => ({ hostId, agentId: agent.id, rest, said, going, dots, word, since, hue, printed, late: opened.current, onSize }),
    [hostId, agent.id, rest, said, going, dots, word, since, hue, printed, onSize],
  );

  return (
    <Provider value={glider}>
      <OutContext.Provider value={out}>
        <FootContext.Provider value={foot}>
          <View style={styles.frame} ref={frameAt}>
            {shownList}
            <Veil on={unread}><Skeleton rows={4} kind="bubbles" label="Reading" /></Veil>
            {news ? <NewestButton list={at} /> : null}
          </View>
          <GlidePlayer />
        </FootContext.Provider>
      </OutContext.Provider>
    </Provider>
  );
});

const OutContext = createContext<OutItem[]>([]);

/** A message on its way, as it stands now. */
function OutRow({ item, tint }: { item: OutItem; tint: string }) {
  const now = useContext(OutContext).find((o) => o.id === item.id) ?? item;
  return <OutBubble item={now} tint={tint} />;
}

/** What the line under the conversation says. */
interface FootSays {
  hostId: string;
  agentId: string;
  /** The status, or null while your message is on its way. */
  rest: string | null;
  /** The reply above says it stopped at a limit. */
  said: boolean;
  going: boolean;
  dots: boolean;
  word: string;
  since: number;
  hue: number | null;
  printed: string | null;
  /** The thread was already open: the status line fades in. */
  late: boolean;
  onSize(s: Size): void;
}
const FootContext = createContext<FootSays | null>(null);

function Foot() {
  const f = useContext(FootContext)!;
  const { hostId, agentId, going, dots } = f;
  return (
    <View>
      <GlideRow id="foot">
        <AutoContinueCard hostId={hostId} agentId={agentId} said={f.said} />
        {/* The dots and what it's doing are one line, not two. The status
            takes that line's place, so the pill fades out over it. */}
        <View style={styles.working}>
          {going || dots ? null : (
            <View style={styles.rest}>
              {/* Its line stays while there's nothing to say, so the conversation doesn't move. */}
              <Fade key={f.rest ?? ""} on={f.late} delay={ARRIVE.fade}>
                <Text style={styles.state}>{f.rest ?? " "}</Text>
              </Fade>
            </View>
          )}
          {dots ? (
            <View style={styles.dots}>
              <WaitingBubble onSize={f.onSize} />
            </View>
          ) : null}
          <ArrivalPill
            show={going}
            word={f.word}
            since={f.since}
            hue={f.hue}
            printed={f.printed}
            beside={dots}
            onPress={() => {
              haptic.tap();
              track("action", "live_line.open", {}, hostId);
              router.push(terminalHref(hostId, agentId));
            }}
          />
        </View>
      </GlideRow>
      {/* Outside the row, which glides itself: the mark never does. */}
      <GlideBase />
    </View>
  );
}

const FOOT = <Foot />;
/** What tells the newest thing said from another, or from itself with more
 *  written. Not your own on its way: that's no news to you. */
const newestOf = (e: Entry | undefined) => e && `${e.n}:${e.text.length}`;
const rowKey = (e: Row) => ("out" in e ? e.out.id : String(e.n));

interface ChatRowProps {
  hostId: string;
  agent: Agent;
  e: Entry;
  /** The newest entry: a tool call still going says so. */
  last: boolean;
  tint: string;
  /** The time over it, where time has passed. */
  time?: string;
  seen: "on" | "leaving" | null;
  live: boolean;
  answered?: Picks;
  sentWord?: string;
  /** Your message after it, whole. */
  after?: string;
  files?: string[];
  deliver: Deliver;
  /** Just in: it lands, or grows out of the waiting bubble. */
  fresh: boolean;
  dotsSize: { current: Size };
}

/** An entry of the conversation. Its thread's status moving, or another
 *  entry coming, draws it again only where that changes what it shows. */
const ChatRow = memo(function ChatRow({ hostId, agent, e, last, tint, time, seen, live, answered, sentWord, after, files, deliver, fresh, dotsSize }: ChatRowProps) {
  return (
    <GlideRow id={String(e.n)} own={e.kind === "claude" && fresh ? SWEEP_MS : null} above={time ? <View style={styles.time}><TimeDivider label={time} /></View> : null}>
      {
        // S80: a reply written as a card reads as one. S106: a reply just in
        // lands, its chips following; S111: growing out of the waiting bubble.
        e.kind === "claude" ? (
          <ReplyEntry hostId={hostId} agent={agent} e={e} live={live} answered={answered} sentWord={sentWord} after={after} deliver={deliver} files={files} bubble land={fresh} grow={fresh ? dotsSize.current : undefined} />
        ) : e.kind === "summary" ? (
          <View>
            <IdleDivider hostId={hostId} agentId={agent.id} entry={e} />
            <EntryView e={e} last={last} />
          </View>
        ) : (
          <EntryView e={e} last={last} tint={tint} />
        )
      }
      {seen ? <Seen leaving={seen === "leaving"} /> : null}
    </GlideRow>
  );
}, alike);

/** Whether a row would be drawn just as it is. `fresh` counts only as it's
 *  first drawn, and its thread's state only for a card still to answer. */
function alike(a: ChatRowProps, b: ChatRowProps): boolean {
  return (
    a.e === b.e &&
    a.hostId === b.hostId &&
    a.agent.id === b.agent.id &&
    a.tint === b.tint &&
    a.time === b.time &&
    a.seen === b.seen &&
    a.live === b.live &&
    a.sentWord === b.sentWord &&
    (a.last === b.last || b.e.kind !== "steps") &&
    same(a.answered, b.answered) &&
    a.after === b.after &&
    same(a.files, b.files) &&
    (!b.live || (a.agent === b.agent && a.deliver === b.deliver))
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
  time: { paddingBottom: 10 },
  state: { color: C.faint, fontSize: T.note, marginTop: 12, textAlign: "center" },
  working: { flexDirection: "row", alignItems: "flex-start", gap: 2 },
  rest: { flex: 1 },
  dots: { paddingTop: 14 },
});
