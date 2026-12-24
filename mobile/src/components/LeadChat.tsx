// Chat with a project (S77): a lead's thread opens as its project's chat,
// as on the desktop (ProjectChat.tsx), not as the reader or the terminal.
// Its face in the top bar (blinking, with a dot: idle, working, something
// for you), its replies on the left, yours on the right (S105: in the
// project's tint, with times as dividers), the
// app's [observatory] lines as small event lines, under a reply the tasks it
// started and its asks with Yes and No, and a reply box. A message sent
// while it's busy waits on the phone and goes when its turn ends. Terminal,
// in the top bar, is its raw session. S82: its face breathes while it works.
// S97: the assistant's chat too (the Chat tab, `bare` there: its own header
// row in place of the top bar's), with the tasks its replies name under
// them and a compact row when one finishes or needs you. Under a reply, a
// chip for each other thread it names, which opens it.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { router, Stack, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Agent } from "@shared/nebula/types";
import { lastReply, type LeadEntry } from "@shared/nebula/leadChat";
import { chatItems, chatPreview, leadActivity, runStarts, splitAsks, type ChatItem } from "@shared/nebula/projectChat";
import { assistantTasks, systemRows, withSystemRows } from "@shared/nebula/assistant";
import { replyThreads, type ThreadMention } from "@shared/nebula/threadMentions";
import { useMachines } from "@/nebula/fleet";
import { liveOf, useApp } from "@/nebula/store";
import { conn, errText } from "@/nebula/client";
import { terminalHref } from "@/nebula/routes";
import { useTranscript } from "@/nebula/useTranscript";
import { useTerminalAsk } from "@/nebula/useTerminalAsk";
import { draftKey, useDraft } from "@/nebula/drafts";
import { leadFeed } from "@/nebula/leadFeed";
import { markSeen, seenKey } from "@/nebula/leadSeen";
import { atRest, leadDeliver, noteTurnEnded } from "@/nebula/leadOutbox";
import { noteTranscript, sendFromBox, useShownOutbox } from "@/nebula/outbox";
import { OutNote } from "./Outgoing";
import { answerLeadAsk, useAnsweredHere } from "@/nebula/leadAsks";
import { threadActions } from "@/nebula/threadActions";
import { toast } from "@/nebula/toast";
import { clearShownThread, setShownThread } from "@/push/push";
import { withHeard } from "@/lib/dictation";
import { haptic } from "@/lib/haptics";
import { mix } from "@/lib/colors";
import { AskPanel } from "./AskPanel";
import { ThreadChips } from "./ThreadChips";
import { AskRow, EventLine, Mine, Question, Said, TaskCard, tintOf, Typing } from "./ChatParts";
import { LeadFace, useBlink, type FaceStatus } from "./LeadFace";
import { Mic, useDictation } from "./Mic";
import { Breathe } from "./Motion";
import { OfflineBar } from "./OfflineBar";
import { Sheet } from "./Sheet";
import { useHeaderOffset, useKeyboardUp } from "@/lib/keyboard";
import { C, R, TAP } from "@/theme";
// S80: a lead's reply written as a card, its decisions answered with taps.
import { useThreadCards } from "@/nebula/useCards";
import { eventLines } from "@/nebula/replyCards";
import { ReplyEntry } from "./ReplyEntry";
// S105: your bubbles in the project's tint, times only where time has passed.
import { chatDividers } from "@/nebula/chatDividers";
import { mineTint } from "@/lib/bubbles";
import { useProjectHue } from "@/nebula/useProjectHue";
import { TimeDivider } from "./Bubble";
import { AnswerBar } from "./AnswerBar";
import { AttachButton, Attached, MediaHost, SentMedia } from "./Attach";
import { unsentOf, useAttachments } from "@/nebula/attachments";

type Row = { key: string; view: () => React.ReactNode };

export function LeadChat({
  hostId,
  lead,
  agent,
  assistant,
  bare,
  above,
  tools,
}: {
  hostId: string;
  lead: LeadEntry;
  agent: Agent;
  assistant?: boolean;
  bare?: "tab" | "embedded";
  /** Above the conversation: the morning brief on Chat (S98). */ above?: ReactNode;
  /** First in the header's right: Go to on Chat (S107). */ tools?: ReactNode;
}) {
  const agents = useApp((s) => liveOf(s, hostId).world.agents);
  const projects = useApp((s) => liveOf(s, hostId).world.projects);
  const worktrees = useApp((s) => liveOf(s, hostId).world.worktrees);
  const up = useApp((s) => liveOf(s, hostId).socket === "up");
  const insets = useSafeAreaInsets();
  const headerOffset = useHeaderOffset();
  // The reply bar drops the home indicator's room while it sits on the keyboard.
  const keyboard = useKeyboardUp(true);
  const t = useTranscript(hostId, agent);
  const entries = t?.entries;
  const here = useAnsweredHere(hostId);
  const hostName = useApp((s) => s.hosts.find((h) => h.id === hostId)?.machine ?? s.hosts.find((h) => h.id === hostId)?.name);
  const top = lead.projectId === null;
  const [menu, setMenu] = useState(false);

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
  // S97: the assistant's tasks are the ones its replies name.
  const started = useMemo(() => (assistant ? assistantTasks(entries ?? [], { projects, worktrees, agents }, Date.now()) : []), [assistant, entries, projects, worktrees, agents]);
  const items = useMemo(
    () =>
      assistant
        ? withSystemRows(chatItems(entries ?? [], { leadId: agent.id, tasks: started.map((x) => x.task), name: (id) => agents[id]?.name, noOpening: true }), systemRows(started))
        : chatItems(entries ?? [], { leadId: agent.id, ...feed, name: (id) => agents[id]?.name }),
    [assistant, entries, feed, started, agent.id, agents],
  );
  // The threads each reply names, on any machine, but not those whose task
  // card is already under it.
  const machines = useMachines();
  const named = useMemo(() => {
    const carded = new Map<number, string[]>();
    for (const it of items) if (it.kind === "task" && it.task.n !== undefined && it.task.agentId) carded.set(it.task.n, [...(carded.get(it.task.n) ?? []), it.task.agentId]);
    const out = new Map<number, ThreadMention[]>();
    for (const it of items) {
      if (it.kind !== "pet") continue;
      const found = replyThreads(entries ?? [], it.n, machines, { here: hostId, skip: [agent.id], projectId: lead.projectId, shown: carded.get(it.n) });
      if (found.length) out.set(it.n, found);
    }
    return out;
  }, [items, entries, machines, hostId, agent.id, lead.projectId]);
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
  useEffect(() => noteTranscript(hostId, agent.id, t === null ? null : entries), [hostId, agent.id, t, entries, mine]);
  const queued = mine.filter((o) => o.state === "held");
  /** On its way or gone; a failed one waits on you instead. */
  const sent = mine.filter((o) => o.state === "sending" || o.state === "sent");
  const failed = mine.filter((o) => o.state === "failed");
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
  const frame = useBlink();

  const [text, setText] = useDraft(draftKey(hostId, agent.id));
  const [answering, setAnswering] = useState<string | null>(null);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const dictation = useDictation(hostId);
  // Photos and videos going up are a message too.
  useAttachments();
  const canSend = !agent.archived && (!!text.trim() || unsentOf(draftKey(hostId, agent.id)).length > 0);
  const media = useMemo(() => ({ hostId, thread: agent.id, Media: SentMedia }), [hostId, agent.id]);

  // S84: taken at the tap, the box cleared in the same moment.
  const submit = () => {
    if (!sendFromBox(hostId, agent.id, toLead, { after: lastN })) return;
    haptic.press();
    setAnswering(null);
  };

  // The project's tint on your bubbles; the assistant's and the top lead's
  // chats have no project, and keep the plain colour.
  const hue = useProjectHue(hostId, lead.projectId);
  const mineColor = mineTint(hue);

  const rows = useMemo((): Row[] => {
    const out: Row[] = [];
    const starts = runStarts(items);
    const times = chatDividers(items);
    for (const it of items) {
      const time = times.get(it.key);
      if (time) out.push({ key: `d${it.key}`, view: () => <TimeDivider label={time} /> });
      out.push(...itemRows(it, starts.has(it.key)));
    }
    for (const m of [...failed, ...sent, ...queued]) out.push({ key: m.id, view: () => <Mine text={m.text} attach={m.attach} tint={mineColor} dim={m.state !== "sent"} footer={<OutNote item={m} />} /> });
    const lastIsPet = items.length > 0 && items[items.length - 1].kind === "pet" && !sent.length && !queued.length;
    if (working) out.push({ key: "typing", view: () => <Typing lead={lead} first={!lastIsPet} /> });
    return out;

    function itemRows(it: ChatItem, first: boolean): Row[] {
      switch (it.kind) {
        case "me":
          return [{ key: it.key, view: () => <Mine text={it.text} tint={mineColor} /> }];
        case "event":
          return [{ key: it.key, view: () => <EventLine hostId={hostId} text={it.answer ? `${it.text}\n${chatPreview(it.answer.text, 200)}` : it.text} thread={it.thread && agents[it.thread] && !agents[it.thread].archived ? it.thread : undefined} /> }];
        case "task":
          return [{ key: it.key, view: () => <TaskCard hostId={hostId} task={it.task} /> }];
        case "ask":
          return [
            {
              key: it.key,
              view: () => (
                <AskRow
                  lead={lead}
                  ask={it.ask}
                  done={it.done}
                  threadName={it.ask.what === "archive" ? agents[it.ask.agentId]?.name : undefined}
                  onAnswer={(yes) =>
                    answerLeadAsk(hostId, agent, lead.projectId, it.n, it.at, it.ask, yes).then(
                      (line) => {
                        if (line && yes) toast(it.ask.what === "merge" ? `Merged #${it.ask.pr}` : "Archived");
                      },
                      (e) => toast(`Couldn't ${it.ask.what}: ${errText(e)}`),
                    )
                  }
                />
              ),
            },
          ];
        case "pet": {
          const { body, asks } = splitAsks(it.text);
          const live = it.n === latest && !sent.length;
          const threads = named.get(it.n);
          return [
            ...(body
              ? [
                  {
                    key: it.key,
                    view: () => (
                      <Said lead={lead} first={first}>
                        {/* S80: Markdown, or a card with its buttons. */}
                        <ReplyEntry hostId={hostId} agent={agent} e={{ n: it.n, kind: "claude", text: body, at: it.at, steps: [] }} cards={cards} deliver={toLead} skip={eventLines} />
                      </Said>
                    ),
                  },
                ]
              : []),
            ...(threads ? [{ key: `${it.key}.threads`, view: () => <ThreadChips threads={threads} /> }] : []),
            ...asks.map((q, i) => ({
              key: `${it.key}.q${i}`,
              view: () => (
                <Question
                  lead={lead}
                  first={!body && !i && first}
                  text={q}
                  onAnswer={
                    live
                      ? () => {
                          setAnswering(q);
                          input.current?.focus();
                        }
                      : undefined
                  }
                />
              ),
            })),
          ];
        }
      }
    }
  }, [items, sent, queued, failed, working, lead, agents, latest, agent, cards, toLead, mineColor, named]);

  const tint = tintOf(lead);
  const asking = !!ask;
  const placeholder =
    answering && openAsk ? `Your answer: ${answering}` : assistant ? "Text the assistant" : top ? "Ask about any project, or hand one some work" : `Ask ${lead.name}, or give it a task`;
  const role = assistant ? `Assistant${hostName ? ` · on ${hostName}` : ""}` : top ? "Top lead" : "Lead";
  const headerTitle = () => (
    <View
      style={styles.title}
      accessibilityRole="header"
      accessibilityLabel={`${assistant ? "Chat with the assistant" : top ? "Chat with every project's top lead" : `Chat with ${lead.name}`}, ${statusWord(status)}`}
    >
      <Breathe on={working}>
        <LeadFace pet={lead.pet} size={32} frame={frame} status={status} />
      </Breathe>
      <View style={{ flexShrink: 1 }}>
        <Text style={[styles.name, { color: mix(tint, C.text, 0.5) }]} numberOfLines={1}>
          {assistant ? "Chat" : lead.name}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {role}
          {lead.model ? ` · ${lead.model}` : ""}
        </Text>
      </View>
    </View>
  );
  const headerRight = () => (
    <View style={styles.right}>
      {tools}
      <Pressable onPress={() => router.push(terminalHref(hostId, agent.id))} hitSlop={8} accessibilityRole="button" accessibilityLabel="Open its terminal, the raw session">
        <Text style={styles.link}>Terminal</Text>
      </Pressable>
      <Pressable
        hitSlop={10}
        onPress={() => {
          haptic.tap();
          setMenu(true);
        }}
        accessibilityLabel={`${lead.title}: actions`}
      >
        <Text style={styles.more}>⋯</Text>
      </Pressable>
    </View>
  );
  // On a tab, the tab bar holds the foot's safe area.
  const foot = bare === "tab" ? 0 : insets.bottom;

  return (
    <MediaHost.Provider value={media}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} // The header above it, which a tab hasn't.
      keyboardVerticalOffset={bare === "tab" ? 0 : headerOffset}>
      {bare ? (
        <View style={[styles.bareHead, { paddingTop: bare === "tab" ? insets.top + 6 : 4 }]}>
          {headerTitle()}
          {headerRight()}
        </View>
      ) : (
        <Stack.Screen options={{ headerTitle, headerRight }} />
      )}
      <OfflineBar />
      {above ? <View style={styles.above}>{above}</View> : null}
      <FlatList
        inverted
        data={[...rows].reverse()}
        keyExtractor={(r) => r.key}
        renderItem={({ item }) => <>{item.view()}</>}
        contentContainerStyle={styles.list}
        ItemSeparatorComponent={Gap}
        // Any drag on the conversation puts the keyboard away.
        keyboardDismissMode="on-drag"
        ListEmptyComponent={
          <Text style={styles.empty}>
            {t === undefined ? `Reading ${assistant ? "the assistant's" : "the lead's"} thread…` : t === null ? "Its conversation shows here once it writes some." : "Nothing said yet."}
          </Text>
        }
      />
      {ask ? (
        <AskPanel key={agent.id} hostId={hostId} agent={agent} ask={ask} fresh={fresh} bottom={foot} />
      ) : activity === "prompt" ? (
        <View style={styles.prompt} accessibilityRole="alert">
          <Text style={styles.promptText}>{early ? `${lead.title} is waiting on this in its terminal before it starts.` : `${lead.title} is waiting on a prompt in its terminal.`}</Text>
          <Pressable onPress={() => router.push(terminalHref(hostId, agent.id))} accessibilityRole="button" style={styles.promptBtn}>
            <Text style={styles.promptBtnText}>Open terminal</Text>
          </Pressable>
        </View>
      ) : null}
      {!asking && cards.card ? (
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
        />
      ) : null}
      {!asking && !cards.card && (
        <View style={[styles.foot, { paddingBottom: (keyboard ? 0 : foot) + 8 }]}>
        {agent.archived ? null : <Attached hostId={hostId} agentId={agent.id} draft={text} />}
        <View style={styles.bar}>
          {agent.archived ? null : <AttachButton hostId={hostId} agentId={agent.id} />}
          <TextInput
            ref={input}
            value={text}
            onChangeText={setText}
            placeholder={placeholder}
            placeholderTextColor={C.faint}
            multiline
            editable={!agent.archived}
            style={[styles.input, { borderColor: mix(tint, C.panel, 0.35) }]}
            accessibilityLabel={`Message ${lead.title}`}
          />
          {dictation && <Mic hostId={hostId} onText={(heard) => setText((s) => withHeard(s, heard))} />}
          <Pressable onPress={submit} disabled={!canSend} style={[styles.send, !canSend && { opacity: 0.35 }]} accessibilityRole="button">
            <Text style={styles.sendText}>{working || waiting ? "Queue" : "Send"}</Text>
          </Pressable>
        </View>
        </View>
      )}
      <Sheet open={menu} title={lead.title} groups={threadActions(hostId, agent, { here: "thread", machine: hostName })} onClose={() => setMenu(false)} />
    </KeyboardAvoidingView>
    </MediaHost.Provider>
  );
}

const statusWord = (s: FaceStatus) => (s === "idle" ? "idle" : s === "working" ? "working" : "has something for you");

function Gap() {
  return <View style={styles.gap} />;
}

const styles = StyleSheet.create({
  gap: { height: 12 },
  title: { flexDirection: "row", alignItems: "center", gap: 9, maxWidth: 230, flexShrink: 1 },
  above: { paddingHorizontal: 12, paddingTop: 10 },
  bareHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.line,
  },
  name: { fontSize: 16, fontWeight: "700" },
  meta: { color: C.faint, fontSize: 12 },
  right: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 4 },
  link: { color: C.accent, fontSize: 16 },
  more: { color: C.accent, fontSize: 24, lineHeight: 26 },
  list: { paddingHorizontal: 14, paddingVertical: 14 },
  empty: { color: C.faint, fontSize: 14, textAlign: "center", marginTop: 12, transform: [{ scaleY: -1 }] },
  prompt: { gap: 10, padding: 14, backgroundColor: C.panel, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  promptText: { color: C.waiting, fontSize: 15 },
  promptBtn: { alignSelf: "flex-start", backgroundColor: C.raised, borderRadius: R.pill, paddingHorizontal: 16, paddingVertical: 9 },
  promptBtnText: { color: C.accent, fontSize: 15, fontWeight: "600" },
  foot: { backgroundColor: C.night, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  bar: { flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 12, paddingTop: 8 },
  input: {
    flex: 1,
    color: C.text,
    fontSize: 16,
    lineHeight: 21,
    backgroundColor: C.panel,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingTop: 9,
    paddingBottom: 9,
    minHeight: 40,
    maxHeight: 140,
  },
  send: { minHeight: TAP, borderRadius: R.pill, backgroundColor: C.accent, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  sendText: { color: C.accentInk, fontSize: 15, fontWeight: "800" },
});
