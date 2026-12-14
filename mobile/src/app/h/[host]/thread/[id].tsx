// A thread: its conversation (what you said, what it said, its tool calls
// folded), what it's doing now, its question as buttons when it waits on
// you, and a reply box. ⋯ in the top bar has its other actions. S82: a
// thread just started from New task lands with a ring going out from its
// dot, and its conversation loads behind pulsing placeholders. S84: a
// message you send shows at once, marked Sending…, then Sent, until the
// transcript's own copy takes its place. S96: a Progress strip over the
// conversation, folded: its todo list, changes, PR and checks, context.
// S107: "2 ›" by ⋯ opens the next thread waiting on you.
// S105: your messages in the project's tint, its replies in grey bubbles,
// and the time only where time has passed.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { liveStep, type Entry } from "@shared/nebula/transcript";
import { useApp, useHost, useLive } from "@/nebula/store";
import { conn } from "@/nebula/client";
import { terminalHref, useHostId } from "@/nebula/routes";
import { useTranscript } from "@/nebula/useTranscript";
import { useTerminalAsk } from "@/nebula/useTerminalAsk";
import { threadActions } from "@/nebula/threadActions";
import { statusWord } from "@/nebula/home";
import { EntryView } from "@/components/Entry";
import { AskPanel } from "@/components/AskPanel";
import { Composer } from "@/components/Composer";
import { StatusDot } from "@/components/StatusDot";
import { OfflineBar } from "@/components/OfflineBar";
import { Sheet } from "@/components/Sheet";
import { Empty } from "@/components/Empty";
import { haptic } from "@/lib/haptics";
import { setShownThread } from "@/push/push";
import { quickList, runQuick } from "@/nebula/quick";
import { LeadChat } from "@/components/LeadChat";
import { useLeadOf } from "@/nebula/useLeads";
import { isAssistant } from "@shared/nebula/assistant";
import { assistantLead } from "@/nebula/assistant";
// S80: replies read as cards, their decisions answered with taps.
import { ReplyEntry, typeInto } from "@/components/ReplyEntry";
import { AnswerBar } from "@/components/AnswerBar";
import { useThreadCards } from "@/nebula/useCards";
// S81: what it made, to preview full screen.
import { useThreadFiles } from "@/nebula/useThreadFiles";
import { FileChips } from "@/components/FileChips";
import { Ripple, Skeleton } from "@/components/Motion";
import { isStarted, takeStarted } from "@/lib/joy";
// S84: what you send shows at once, and goes on if you leave.
import { noteTranscript, useShownOutbox, type OutItem } from "@/nebula/outbox";
import { OutBubble } from "@/components/Outgoing";
import { LiveLine } from "@/components/LiveLine";
import { readLive } from "@/nebula/liveLine";
import { useReadIn } from "@/nebula/useTaskMemory";
import { track } from "@/metrics/track";
// S85: how full its context is, idle compactions, auto-continue.
import { AutoContinueCard, ContextMeter, IdleDivider } from "@/components/Health";
// S96: where its work stands, folded over the conversation.
import { Progress } from "@/components/Progress";
// S107: the next thread waiting on you, from the header.
import { NextNeeding, useHopRun } from "@/components/NextNeeding";
import { foldPr, type PullRequest } from "@shared/nebula/prFold";
import { C } from "@/theme";
import { mineTint } from "@/lib/bubbles";
import { useProjectHue } from "@/nebula/useProjectHue";
import { TimeDivider } from "@/components/Bubble";
import { entryDividers } from "@/nebula/chatDividers";

/** A row of the conversation: an entry of its transcript, or a message of yours on its way (S84). */
type Row = Entry | { out: OutItem };

/** A lead's thread is its project's chat (S77), as on the desktop. */
export default function ThreadScreen() {
  const { id, via } = useLocalSearchParams<{ id: string; via?: string }>();
  const hostId = useHostId();
  // S107: Next needing you's run goes on only through Next.
  useHopRun(via);
  const { agents, worktrees } = useLive(hostId).world;
  const agent = agents[id];
  const lead = useLeadOf(hostId, id);
  // New task opens on this project next (round 1).
  const projectId = agent ? worktrees[agent.worktree_id]?.project_id : undefined;
  useReadIn(projectId ? { hostId, projectId } : null);
  // S97: the assistant's thread is its chat too (a notification opens it here).
  const { projects } = useLive(hostId).world;
  if (agent && projectId && isAssistant(projects[projectId])) return <LeadChat key={`${hostId}/${id}`} hostId={hostId} lead={assistantLead(agent)} agent={agent} assistant />;
  return lead && agent ? <LeadChat key={`${hostId}/${id}`} hostId={hostId} lead={lead} agent={agent} /> : <Thread key={`${hostId}/${id}`} hostId={hostId} id={id} />;
}

function Thread({ hostId, id }: { hostId: string; id: string }) {
  const host = useHost(hostId);
  const { world, socket } = useLive(hostId);
  const agent = world.agents[id];
  const wt = agent ? world.worktrees[agent.worktree_id] : undefined;
  const project = wt ? world.projects[wt.project_id] : undefined;
  const loaded = world.loaded;
  const up = socket === "up";
  const many = useApp((s) => s.hosts.length > 1);
  const insets = useSafeAreaInsets();
  const transcript = useTranscript(hostId, agent);
  // What its terminal asks while it's on screen (S78): answered here. Read
  // every 2 s while it works, for the live line too (round 1).
  const { ask, screen, fresh: askFresh } = useTerminalAsk(hostId, agent, 2_000);
  const cards = useThreadCards(hostId, id, transcript?.entries); // S80
  const files = useThreadFiles(hostId, id, transcript?.entries, wt?.path); // S81
  const [menu, setMenu] = useState(false);
  const [quick, setQuick] = useState(false);
  const [pr, setPr] = useState<PullRequest | null>(null);
  const [fresh] = useState(() => isStarted(`${hostId}/${id}`));
  useEffect(() => void takeStarted(`${hostId}/${id}`), [hostId, id]);

  // Its own notifications don't show as banners while it's on screen.
  useEffect(() => {
    setShownThread(`${hostId}/${id}`);
    return () => setShownThread(null);
  }, [hostId, id]);

  // Opened here counts as seen, as on the desktop.
  useEffect(() => {
    if (agent?.unseen && up) void conn(hostId).send("MarkAgentSeen", { id: agent.id }).catch(() => {});
  }, [hostId, agent?.id, agent?.unseen, up]);

  // Its pull request, for ⋯ and the Progress strip (S96: its checks too,
  // asked again as its status moves).
  useEffect(() => {
    if (!wt || wt.is_main || !up) return;
    let live = true;
    conn(hostId)
      .invoke<{ kind: string; pr?: Record<string, unknown> }>("gh_pr", { path: wt.path })
      .then((r) => live && r.kind === "found" && r.pr && typeof r.pr.url === "string" && setPr(foldPr(r.pr)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [hostId, wt?.id, up, agent?.status_changed_at]);

  // S84: what you sent, from the tap until the transcript has its copy.
  const out = useShownOutbox(hostId, id);
  useEffect(() => noteTranscript(hostId, id, transcript === null ? null : transcript?.entries), [hostId, id, transcript, out]);
  const lastN = transcript?.entries.length ? transcript.entries[transcript.entries.length - 1].n : -1;
  const entries = useMemo((): Row[] => [...out.map((o): Row => ({ out: o })).reverse(), ...[...(transcript?.entries ?? [])].reverse()], [transcript, out]);
  const step = agent?.status === "running" ? liveStep(transcript?.entries, false) : null;
  // S105: the project's tint, and a divider where time has passed.
  const tint = mineTint(useProjectHue(hostId, wt?.project_id));
  const times = useMemo(() => entryDividers(transcript?.entries ?? []), [transcript]);
  // Round 1: what its terminal shows while it works, so there's no need to peek.
  const live = useMemo(() => (agent?.status === "running" && screen ? readLive(screen) : null), [agent?.status, screen]);
  // Its printed line seen once per visit, however often the live line comes
  // and goes (it waits on you, works again, its transcript arrives).
  const liveSeen = useRef(false);
  const onLiveSeen = useCallback(() => {
    if (liveSeen.current) return;
    liveSeen.current = true;
    track("action", "live_line.seen", {}, hostId);
  }, [hostId]);

  if (!agent)
    return (
      <>
        <Stack.Screen options={{ title: "" }} />
        <Empty
          title={loaded ? `Not on ${host?.name ?? "this machine"}` : host ? "Loading…" : "Not paired"}
          body={loaded ? "That thread isn't there any more." : host ? `Connecting to ${host.name}.` : "That machine isn't paired with this phone any more."}
        />
      </>
    );

  // Which machine, when there's more than one to tell apart.
  const where = [project?.name, wt && !wt.is_main ? wt.branch : null, many ? host?.name : null].filter(Boolean).join(" · ");

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? 100 : 0}>
      <Stack.Screen
        options={{
          headerTitle: () => (
            <View style={styles.title} accessibilityRole="header">
              <View style={styles.titleRow}>
                <View style={styles.dotAt}>
                  {fresh ? <Ripple size={14} /> : null}
                  <StatusDot status={agent.status} size={8} />
                </View>
                <Text style={styles.name} numberOfLines={1}>
                  {agent.name}
                </Text>
              </View>
              {where ? (
                <Text style={styles.where} numberOfLines={1}>
                  {where}
                </Text>
              ) : null}
              <ContextMeter hostId={hostId} agentId={agent.id} />
            </View>
          ),
          headerRight: () => (
            <View style={styles.right}>
              <NextNeeding current={`${hostId}/${id}`} />
              <Pressable
                hitSlop={10}
                onPress={() => {
                  haptic.tap();
                  setMenu(true);
                }}
                accessibilityLabel={`${agent.name}: actions`}
                style={styles.more}
              >
                <Text style={styles.moreText}>⋯</Text>
              </Pressable>
            </View>
          ),
        }}
      />
      <OfflineBar hosts={[hostId]} />
      <Progress hostId={hostId} agent={agent} worktree={wt} entries={transcript?.entries} pr={pr} up={up} />
      {files.all.length ? (
        // S81: the files it made or showed, newest first.
        <View style={styles.strip}>
          <FileChips hostId={hostId} paths={files.all} thread={agent.id} />
        </View>
      ) : null}
      {transcript === null ? (
        <Empty
          title={agent.status === "fresh" || agent.status === "running" ? "Nothing to read yet" : "No conversation to read"}
          body={
            agent.status === "running"
              ? "Its conversation shows here once it writes some. Below is what its terminal shows now."
              : agent.status === "fresh"
                ? "Its conversation shows here once it writes some. The terminal shows it now."
                : "This thread has no log the hub can read. Its terminal has everything."
          }
          // While it works, the live line under it opens the terminal.
          action={agent.status === "running" ? undefined : "Open the terminal"}
          onAction={() => router.push(terminalHref(hostId, agent.id))}
        />
      ) : null}
      {transcript === null && agent.status === "running" ? (
        <View style={styles.liveAlone}>
          <LiveLine hostId={hostId} agentId={agent.id} step={null} live={live} onSeen={onLiveSeen} />
        </View>
      ) : null}
      {transcript === null ? null : (
        <FlatList
          inverted
          data={entries}
          keyExtractor={(e: Row) => ("out" in e ? e.out.id : String(e.n))}
          extraData={[cards, files, tint, times]}
          renderItem={({ item }) =>
            "out" in item ? (
              <OutBubble item={item.out} tint={tint} />
            ) : (
              <View style={styles.row}>
                {times.has(item.n) ? <TimeDivider label={times.get(item.n)!} /> : null}
                {
                  // S80: a reply written as a card reads as one.
                  item.kind === "claude" ? (
                    <ReplyEntry hostId={hostId} agent={agent} e={item} cards={cards} deliver={typeInto(hostId, agent)} files={files.byEntry[item.n]} bubble />
                  ) : item.kind === "summary" ? (
                    <View>
                      <IdleDivider hostId={hostId} agentId={agent.id} entry={item} />
                      <EntryView e={item} last={item.n === lastN} />
                    </View>
                  ) : (
                    <EntryView e={item} last={item.n === lastN} tint={tint} />
                  )
                }
              </View>
            )
          }
          contentContainerStyle={styles.list}
          ItemSeparatorComponent={() => <View style={{ height: 14 }} />}
          keyboardDismissMode="interactive"
          ListHeaderComponent={
            <>
              <AutoContinueCard hostId={hostId} agentId={agent.id} />
              {agent.status === "running" ? (
                <LiveLine hostId={hostId} agentId={agent.id} step={step} live={live} onSeen={onLiveSeen} />
              ) : (
                <Text style={styles.state}>{statusWord(agent.status)}</Text>
              )}
            </>
          }
          ListEmptyComponent={transcript === undefined ? <Skeleton rows={4} kind="bubbles" label="Reading" /> : <Text style={styles.state}>Nothing said yet.</Text>}
        />
      )}
      {ask ? (
        <AskPanel key={agent.id} hostId={hostId} agent={agent} ask={ask} fresh={askFresh} bottom={insets.bottom} />
      ) : cards.card && agent.status !== "running" ? (
        // S80: the latest reply asks you to decide: Send 1 A · 2 B.
        <AnswerBar hostId={hostId} agent={agent} at={{ n: cards.live, card: cards.card }} bottom={insets.bottom} deliver={typeInto(hostId, agent)} />
      ) : (
        <Composer hostId={hostId} agent={agent} bottom={insets.bottom} after={lastN} />
      )}
      <Sheet
        open={menu}
        title={agent.name}
        groups={threadActions(hostId, agent, { here: "thread", pr, machine: host?.machine ?? host?.name, onQuick: () => setTimeout(() => setQuick(true), 350) })}
        onClose={() => setMenu(false)}
      />
      <Sheet
        open={quick}
        title="Quick commands"
        groups={[quickList(hostId, agent).map((c) => ({ label: c.name, onPress: () => void runQuick(hostId, c, agent) }))]}
        onClose={() => setQuick(false)}
      >
        {quickList(hostId, agent).length === 0 ? <Text style={styles.state}>No quick commands. Add them in the Mac app's Settings.</Text> : null}
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  title: { alignItems: "center", maxWidth: 210 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 2 },
  dotAt: { alignItems: "center", justifyContent: "center" },
  name: { color: C.text, fontSize: 16, fontWeight: "600", flexShrink: 1 },
  where: { color: C.faint, fontSize: 12 },
  right: { flexDirection: "row", alignItems: "center", gap: 8 },
  more: { paddingHorizontal: 6 },
  moreText: { color: C.accent, fontSize: 24, lineHeight: 26 },
  list: { paddingHorizontal: 16, paddingVertical: 14 },
  row: { gap: 10 },
  strip: { paddingHorizontal: 12, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  liveAlone: { paddingHorizontal: 16, paddingBottom: 12 },
  state: { color: C.faint, fontSize: 13, marginTop: 12, textAlign: "center" },
});
