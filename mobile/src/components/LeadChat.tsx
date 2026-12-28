// Chat with a project (S77): a lead's thread opens as its project's chat,
// as on the desktop (ProjectChat.tsx), not as the reader or the terminal.
// Its face in the top bar (blinking, with a dot: idle, working, something
// for you), its replies on the left, yours on the right (S105: in the
// project's tint, with times as dividers), the
// app's [observatory] lines as small event lines, under a reply the tasks it
// started and its asks with Yes and No, and a reply box. A message sent
// while it's busy waits on the phone and goes when its turn ends. Terminal,
// in the top bar, is its raw session. S82: its face breathes while it works.
// S97: the assistant's chat too (opened from Home), with the tasks its replies name under
// them and a compact row when one finishes or needs you. Under a reply, a
// chip for each other thread it names, which opens it.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { router, Stack, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Agent } from "@shared/nebula/types";
import { lastReply, type LeadEntry } from "@shared/nebula/leadChat";
import { chatItems, leadActivity, splitAsks } from "@shared/nebula/projectChat";
import { assistantTasks, startedIn, systemRows, withSystemRows } from "@shared/nebula/assistant";
import { usePrLook } from "@/nebula/items";
import { useNamed } from "@/nebula/useNamed";
import { liveOf, useApp } from "@/nebula/store";
import { conn, errText } from "@/nebula/client";
import { terminalHref } from "@/nebula/routes";
import { NewestButton, useReadBack } from "@/lib/readBack";
import { useSettled } from "@/lib/settled";
import { useTranscriptRead } from "@/nebula/useTranscript";
import { useTerminalAsk } from "@/nebula/useTerminalAsk";
import { leadFeed } from "@/nebula/leadFeed";
import { markSeen, seenKey } from "@/nebula/leadSeen";
import { atRest, leadDeliver, noteTurnEnded } from "@/nebula/leadOutbox";
import { noteTranscript, useShownOutbox } from "@/nebula/outbox";
import { answerLeadAsk, useAnsweredHere } from "@/nebula/leadAsks";
import { threadActions } from "@/nebula/threadActions";
import { toast } from "@/nebula/toast";
import { clearShownThread, setShownThread } from "@/push/push";
import { stillNow } from "@/lib/motion";
import { keep, keepEach } from "@/lib/same";
import { mix } from "@/lib/colors";
import { AskPanel } from "./AskPanel";
import { tintOf } from "./ChatParts";
import { PlaceButton } from "./AppMover";
import { goPlainly } from "@/nebula/appMove";
import { LeadBox } from "./LeadBox";
import { LeadFace, type FaceStatus } from "./LeadFace";
import { LeadTitle } from "./LeadHead";
import { HeaderTools, ToolRow, type Tool } from "./tools";
import { LeadRow } from "./LeadRow";
import type { ReplyInput } from "./ReplyField";
import { leadRows, type LeadRow as Row } from "@/nebula/leadRows";
import { Skeleton, Veil } from "./Motion";
import { ToTop } from "@/lib/toTop";
import { OfflineBar } from "./OfflineBar";
import { ReadNotice } from "./ReadNotice";
import { useHeaderOffset } from "@/lib/keyboard";
import { C, LH, R, T, TAP } from "@/theme";
// S80: a lead's reply written as a card, its decisions answered with taps.
import { useThreadCards } from "@/nebula/useCards";
import { useTaps } from "@/nebula/cardPicks";
import { draftKey } from "@/nebula/drafts";
import { useFoot } from "@/nebula/footRoom";
import { eventLines } from "@/nebula/replyCards";
// S105: your bubbles in the project's tint, times only where time has passed.
import { mineTint } from "@/lib/bubbles";
import { useProjectHue } from "@/nebula/useProjectHue";
import { AnswerBar } from "./AnswerBar";
import { MediaHost, SentMedia } from "./Attach";

export function LeadChat({
  hostId,
  lead: leadNow,
  agent,
  assistant,
  bare,
  above,
}: {
  hostId: string;
  lead: LeadEntry;
  agent: Agent;
  assistant?: boolean;
  bare?: boolean;
  /** Above the conversation: the assistant's morning brief (S98). */ above?: ReactNode;
}) {
  // The same lead while it says the same: its rows go by it.
  const leadWas = useRef(leadNow);
  const lead = (leadWas.current = keep(leadWas.current, leadNow));
  const agents = useApp((s) => liveOf(s, hostId).world.agents);
  const projects = useApp((s) => liveOf(s, hostId).world.projects);
  const worktrees = useApp((s) => liveOf(s, hostId).world.worktrees);
  const up = useApp((s) => liveOf(s, hostId).socket === "up");
  const insets = useSafeAreaInsets();
  // Read at once, shown once the screen has slid in (settled.ts).
  const { transcript: got, error: unread, again } = useTranscriptRead(hostId, agent);
  const t = useSettled(!got) ? got : undefined;
  const entries = t?.entries;
  const here = useAnsweredHere(hostId);
  const hostName = useApp((s) => s.hosts.find((h) => h.id === hostId)?.machine ?? s.hosts.find((h) => h.id === hostId)?.name);
  const top = lead.projectId === null;

  // Its notifications don't show as banners while it's on screen; opening
  // it is seeing it, here and on the desktop.
  useFocusEffect(
    useCallback(() => {
      setShownThread(`${hostId}/${agent.id}`);
      return () => clearShownThread(`${hostId}/${agent.id}`);
    }, [hostId, agent.id]),
  );
  useEffect(() => {
    if (agent.unseen && up)
      void conn(hostId)
        .send("MarkAgentSeen", { id: agent.id })
        .catch(() => {});
  }, [hostId, agent.id, agent.unseen, up]);

  const feed = useMemo(() => leadFeed({ leadId: agent.id, entries: entries ?? [], agents, acts: lead.acts, answeredHere: here }), [agent.id, entries, agents, lead.acts, here]);
  // S97: the assistant's tasks are the ones its replies name, each with its
  // branch's pull request, so one that merged says so.
  const trees = useMemo(() => {
    if (!assistant) return [];
    const named = new Set((entries ?? []).flatMap((e) => (e.kind === "claude" ? startedIn(e.text).map((s) => s.branch) : [])));
    return Object.values(worktrees).filter((w) => !w.is_main && named.has(w.branch));
  }, [assistant, entries, worktrees]);
  const prOf = usePrLook(hostId, trees, up);
  const started = useMemo(() => (assistant ? assistantTasks(entries ?? [], { projects, worktrees, agents }, Date.now(), prOf) : []), [assistant, entries, projects, worktrees, agents, prOf]);
  const items = useMemo(
    () =>
      assistant
        ? withSystemRows(chatItems(entries ?? [], { leadId: agent.id, tasks: started.map((x) => x.task), name: (id) => agents[id]?.name, noOpening: true }), systemRows(started))
        : chatItems(entries ?? [], { leadId: agent.id, ...feed, name: (id) => agents[id]?.name }),
    [assistant, entries, feed, started, agent.id, agents],
  );
  const named = useNamed(items, entries, hostId, agent.id, lead.projectId);
  const reply = useMemo(() => lastReply(entries), [entries]);
  const cards = useThreadCards(hostId, agent.id, entries, eventLines); // S80
  const toLead = useMemo(() => leadDeliver(hostId, agent), [hostId, agent]);
  useEffect(() => {
    if (reply) markSeen(seenKey(hostId, agent.id), reply.n, reply.at);
  }, [hostId, agent.id, reply?.n, reply?.at]);

  // What you sent, shown at once, until its log has it (S84: the outbox's,
  // so it goes on if you leave the chat).
  const mine = useShownOutbox(hostId, agent.id);
  const lastN = entries?.length ? entries[entries.length - 1].n : -1;
  // Before it's drawn: the log's copy and the one on its way are never both there.
  useLayoutEffect(() => noteTranscript(hostId, agent.id, t === null ? null : entries), [hostId, agent.id, t, entries, mine]);
  const { queued, sent, failed } = useMemo(
    () => ({
      queued: mine.filter((o) => o.state === "held"),
      /** On its way or gone; a failed one waits on you instead. */
      sent: mine.filter((o) => o.state === "sending" || o.state === "sent"),
      failed: mine.filter((o) => o.state === "failed"),
    }),
    [mine],
  );
  useEffect(() => noteTurnEnded(hostId, agent.id, t?.turnEndedAt), [hostId, agent.id, t?.turnEndedAt]);

  // A prompt in its terminal (S78): a permission, a menu, or before its
  // first turn a question its hooks can't report (whether to trust the
  // folder), answered from the chat.
  const waiting = agent.status === "needs_feedback";
  const { ask, fresh } = useTerminalAsk(hostId, agent);
  const early = !waiting && !!ask;
  // Its turn over with only subagents out: at rest, as the desktop has it.
  const status0 = agent.status === "running" && atRest(hostId, agent) ? "finished" : agent.status;
  const activity = leadActivity({ status: status0, queued: queued.length, sending: sent.filter((o) => !o.parcel).length, onScreen: early });
  const working = activity === "working";

  // The latest reply, while nothing you said follows it: its questions for
  // you take an Answer.
  const latest = useMemo(() => {
    let n = -1;
    for (const it of items) n = it.kind === "pet" ? it.n : it.kind === "me" ? -1 : n;
    return n;
  }, [items]);
  const latestText = useMemo(() => {
    const it = items.find((x) => x.kind === "pet" && x.n === latest);
    return it?.kind === "pet" ? it.text : undefined;
  }, [items, latest]);
  const openAsk = latestText !== undefined && !sent.length && splitAsks(latestText).asks.length > 0;
  const status: FaceStatus = activity === "prompt" || openAsk || items.some((it) => it.kind === "ask" && !it.done) ? "calling" : working ? "working" : "idle";

  const [answering, setAnswering] = useState<string | null>(null);
  const input = useRef<ReplyInput>(null);
  const rowsAt = useRef<FlatList<Row>>(null);
  const media = useMemo(() => ({ hostId, thread: agent.id, Media: SentMedia }), [hostId, agent.id]);

  // The project's tint on your bubbles; the assistant's and the top lead's
  // chats have no project, and keep the plain colour.
  const hue = useProjectHue(hostId, lead.projectId);
  const mineColor = mineTint(hue);

  // Newest first, as the list draws them; a row that says what it said is
  // the row it was, so it isn't drawn again.
  const kept = useRef<readonly Row[]>([]);
  const rows = useMemo(
    () => (kept.current = keepEach(kept.current, leadRows({ items, agents, latest, named, failed, sent, queued, working }).reverse(), rowKey)),
    [items, agents, latest, named, failed, sent, queued, working],
  );

  const at = useRef({ agent, projectId: lead.projectId });
  at.current = { agent, projectId: lead.projectId };
  const onAsk = useCallback(
    (row: Extract<Row, { kind: "ask" }>, yes: boolean) =>
      answerLeadAsk(hostId, at.current.agent, at.current.projectId, row.n, row.at, row.ask, yes).then(
        (line) => {
          if (line && yes) toast(row.ask.what === "merge" ? `Merged #${row.ask.pr}` : "Archived");
        },
        (e) => toast(`Couldn't ${row.ask.what}: ${errText(e)}`),
      ),
    [hostId],
  );
  const onAnswer = useCallback((question: string) => {
    setAnswering(question);
    input.current?.focus();
  }, []);
  const renderItem = useCallback(
    ({ item }: { item: Row }) => {
      const n = item.kind === "said" ? item.e.n : -1;
      return <LeadRow hostId={hostId} lead={lead} agent={agent} row={item} tint={mineColor} live={n >= 0 && cards.live === n && !!cards.card} answered={cards.answered[n]} sentWord={cards.said[n]} after={cards.after.get(n)} deliver={toLead} onAsk={onAsk} onAnswer={onAnswer} />;
    },
    [hostId, lead, agent, mineColor, cards, toLead, onAsk, onAnswer],
  );

  // Reading back, a reply leaves your place alone.
  const newest = rows.find((r) => r.kind !== "typing");
  const { reading, news, list: place } = useReadBack(newest?.kind === "said" ? `${newest.key}:${newest.e.text.length}` : newest?.key);

  // What you send yourself is at the foot, and you're there for it.
  const mineCount = useRef(mine.length);
  useEffect(() => {
    if (mine.length > mineCount.current && reading.current) rowsAt.current?.scrollToOffset({ offset: 0, animated: !stillNow() });
    mineCount.current = mine.length;
  }, [mine.length, reading]);

  // Drawn again only when what it shows changed: a box being typed in, or
  // another thread's news, leaves it be.
  const read = t !== undefined;
  const empty = t === null;
  const list = useMemo(
    () => (
      <FlatList
        ref={rowsAt}
        inverted
        {...place}
        data={rows}
        keyExtractor={rowKey}
        renderItem={renderItem}
        // As a thread's: a screenful at once, then a few at a time either side.
        initialNumToRender={10}
        maxToRenderPerBatch={5}
        updateCellsBatchingPeriod={32}
        windowSize={9}
        contentContainerStyle={styles.list}
        ItemSeparatorComponent={Gap}
        // Any drag on the conversation puts the keyboard away.
        keyboardDismissMode="on-drag"
        ListEmptyComponent={
          !read && unread ? (
            <View><ReadNotice subject="the conversation" error={unread} hint={null} onAgain={again} /></View>
          ) : !read ? undefined : (
            <View style={styles.empty}>
              <LeadFace pet={lead.pet} size={64} />
              <Text style={styles.emptyTitle}>{assistant ? "Text it like a person" : `Talk to ${lead.name}`}</Text>
              <Text style={styles.emptyText}>{empty ? "Your conversation shows here once it starts." : assistant ? "Ask what's going on, or hand it something to do." : "Ask how the work stands, or give it a task."}</Text>
            </View>
          )
        }
      />
    ),
    [rows, renderItem, place.maintainVisibleContentPosition, read, unread, again, empty, assistant, lead],
  );

  const tint = tintOf(lead);
  // As a thread's: what you're writing stays under you till you're done, or tap a card's option.
  const [writing, setWriting] = useState(false);
  const [noting, setNoting] = useState(false);
  const picking = useTaps(draftKey(hostId, agent.id))?.n === cards.live && !!cards.card;
  const deciding = !!cards.card && !(writing && !picking);
  const asking = !!ask && !writing && !(noting && deciding);
  const onFoot = useFoot();
  const placeholder =
    answering && openAsk ? `Your answer: ${answering}` : assistant ? "Text the assistant" : top ? "Ask about any project, or hand one some work" : `Ask ${lead.name}, or give it a task`;
  const role = assistant ? (hostName ? `On ${hostName}` : "Yours") : top ? "Top lead" : "Lead";
  const label = assistant ? "Chat with the assistant" : top ? "Chat with every project's top lead" : `Chat with ${lead.name}`;
  const headerTitle = () => <LeadTitle pet={lead.pet} name={lead.name} role={`${role}${lead.model ? ` · ${lead.model}` : ""}`} label={label} color={mix(tint, C.text, 0.5)} status={status} working={working} />;
  const all: Tool[] = [
    { id: "more", symbol: "ellipsis", glyph: "more", label: `${lead.title}: actions`, menu: threadActions(hostId, agent, { here: "thread", machine: hostName }) },
  ];
  const foot = insets.bottom;

  return (
    <MediaHost.Provider value={media}>
    <OverKeyboard>
      {bare ? (
        <View style={styles.bareHead}>
          {headerTitle()}
          <ToolRow tools={all} />
        </View>
      ) : (
        <>
          <Stack.Screen options={{ headerTitle }} />
          <HeaderTools tools={all} />
        </>
      )}
      <OfflineBar />
      {above ? <View style={styles.above}>{above}</View> : null}
      <ToTop list={rowsAt} chat />
      <View style={{ flex: 1 }}>
        {list}
        <Veil on={!read && !unread}><Skeleton rows={4} kind="bubbles" label={`Reading ${assistant ? "the assistant's" : "the lead's"} thread`} /></Veil>
        {news ? <NewestButton list={rowsAt} /> : null}
      </View>
      <View style={styles.foot} onLayout={onFoot}>
      {asking && ask ? (
        <AskPanel key={agent.id} hostId={hostId} agent={agent} ask={ask} fresh={fresh} bottom={foot} />
      ) : activity === "prompt" ? (
        <View style={styles.prompt} accessibilityRole="alert">
          <Text style={styles.promptText}>{early ? `${lead.title} is waiting on this in its terminal before it starts.` : `${lead.title} is waiting on a prompt in its terminal.`}</Text>
          <Pressable onPress={() => router.push(terminalHref(hostId, agent.id))} accessibilityRole="button" style={styles.promptBtn}>
            <Text style={styles.promptBtnText}>Open terminal</Text>
          </Pressable>
        </View>
      ) : null}
      {!asking && deciding && cards.card ? (
        // S80: its latest reply asks you to decide: Send 1 A · 2 B.
        <AnswerBar
          hostId={hostId}
          agent={agent}
          at={{ n: cards.live, card: cards.card }}
          bottom={foot}
          deliver={toLead}
          skip={eventLines}
          placeholder={placeholder}
          sendWord={working || waiting ? "Queue" : "Send"}
          onWriting={setNoting}
        />
      ) : null}
      {assistant ? <PlaceButton /> : null}
      {!asking && !deciding && (
        <LeadBox
          ref={input}
          hostId={hostId}
          agent={agent}
          title={lead.title}
          placeholder={placeholder}
          border={mix(tint, C.panel, 0.35)}
          foot={foot}
          after={lastN}
          sendWord={working || waiting ? "Queue" : "Send"}
          deliver={toLead}
          onSent={() => setAnswering(null)}
          instead={assistant ? goPlainly : undefined}
          asking={ask ? "It's asking you something" : cards.card ? "It has questions for you" : null}
          onWriting={setWriting}
        />
      )}
      </View>
    </OverKeyboard>
    </MediaHost.Provider>
  );
}

/** Makes room for the keyboard under whatever header it's drawn below. */
function OverKeyboard({ children }: { children: ReactNode }) {
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={useHeaderOffset()}>
      {children}
    </KeyboardAvoidingView>
  );
}

const rowKey = (r: Row) => r.key;

function Gap() {
  return <View style={styles.gap} />;
}

const styles = StyleSheet.create({
  gap: { height: 12 },
  foot: { flexShrink: 1 },
  above: { paddingHorizontal: 12, paddingTop: 10 },
  bareHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.line,
  },
  list: { paddingHorizontal: 14, paddingVertical: 14 },
  empty: { alignItems: "center", gap: 8, paddingTop: 48, paddingHorizontal: 32 },
  emptyTitle: { color: C.text, fontSize: T.heading, lineHeight: LH.heading, fontWeight: "700", marginTop: 8, textAlign: "center" },
  emptyText: { color: C.muted, fontSize: T.label, lineHeight: LH.label, textAlign: "center" },
  prompt: { gap: 10, padding: 14, backgroundColor: C.panel, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  promptText: { color: C.waiting, fontSize: T.label },
  promptBtn: { alignSelf: "flex-start", backgroundColor: C.raised, borderRadius: R.pill, paddingHorizontal: 16, minHeight: TAP, justifyContent: "center" },
  promptBtnText: { color: C.accent, fontSize: T.label, fontWeight: "600" },
});
