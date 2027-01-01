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
// and the time only where time has passed. S106: a reply arrives in steps
// (ThreadChat): Seen, the pill's word, then the reply landing with a tap.
import { AgentModel, useAgentModel } from "@/components/AgentModel";
import { useTreeNames } from "@/nebula/copies";
import { notePr, useThreadWork } from "@/nebula/items";
import { Reaching } from "@/components/Reaching";
import { WorkBar } from "@/components/WorkBar";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp, useHost, useLive } from "@/nebula/store";
import { conn } from "@/nebula/client";
import { terminalHref, useHostId } from "@/nebula/routes";
import { useTranscriptRead } from "@/nebula/useTranscript";
import { useTerminalAsk } from "@/nebula/useTerminalAsk";
import { menuGone, threadActions } from "@/nebula/threadActions";
import { AskPanel } from "@/components/AskPanel";
import { useFoot } from "@/nebula/footRoom";
import { useHeaderOffset } from "@/lib/keyboard";
import { useLayoutOnChange } from "@/lib/motion";
import { useSettled } from "@/lib/settled";
import { Composer } from "@/components/Composer";
import { MarkOf } from "@/components/ThreadMark";
import { OfflineBar } from "@/components/OfflineBar";
import { Sheet, type SheetAction } from "@/components/Sheet";
import { Empty } from "@/components/Empty";
import { HeaderTools } from "@/components/tools";
import { clearShownThread, setShownThread } from "@/push/push";
import { quickList, runQuick } from "@/nebula/quick";
import { LeadChat } from "@/components/LeadChat";
import { useLeadOf } from "@/nebula/useLeads";
import { isAssistant } from "@shared/nebula/assistant";
import { assistantLead } from "@/nebula/assistant";
// S80: replies read as cards, their decisions answered with taps.
import { typeInto } from "@/components/ReplyEntry";
import { AnswerBar } from "@/components/AnswerBar";
import { useThreadCards } from "@/nebula/useCards";
import { useTaps } from "@/nebula/cardPicks";
// S81: what it made, to preview full screen.
import { useThreadFiles } from "@/nebula/useThreadFiles";
import { FileChips } from "@/components/FileChips";
import { Ripple } from "@/components/Motion";
import { isStarted, takeStarted } from "@/lib/joy";
// S84: what you send shows at once, and goes on if you leave.
import { noteTranscript, useShownOutbox } from "@/nebula/outbox";
import { LiveLine } from "@/components/LiveLine";
import { useReadIn } from "@/nebula/useTaskMemory";
import { track } from "@/metrics/track";
// S85: how full its context is, idle compactions, auto-continue.
// S96: where its work stands, folded over the conversation.
import { Progress } from "@/components/Progress";
// S107: the next thread waiting on you, from the header.
import { useNextNeeding, useHopRun } from "@/components/NextNeeding";
import { foldPr, type PullRequest } from "@shared/nebula/prFold";
import { useStanding, useThreadWord } from "@/nebula/threadState";
import { C, STANDING_COLOR, T } from "@/theme";
import { mineTint } from "@/lib/bubbles";
import { useProjectHue } from "@/nebula/useProjectHue";
import { ThreadChat } from "@/components/ThreadChat";
// Photos and videos into a reply: dropped on the thread, or picked with +.
import { DropZone } from "@/components/DropZone";
import { MediaHost, SentMedia } from "@/components/Attach";
import { OutBubble } from "@/components/Outgoing";
import { Button } from "@/components/Button";
import { ReadNotice } from "@/components/ReadNotice";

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
  const nameOf = useTreeNames();
  const project = wt ? world.projects[wt.project_id] : undefined;
  const loaded = world.loaded;
  const up = socket === "up";
  const many = useApp((s) => s.hosts.length > 1);
  const insets = useSafeAreaInsets();
  const headerOffset = useHeaderOffset();
  const model = useAgentModel(hostId, agent ?? GONE);
  // Read at once, shown once the screen has slid in (settled.ts); one read a
  // while ago slides in with it.
  const read = useTranscriptRead(hostId, agent);
  const { error: unread, again } = read;
  const transcript = useSettled(!read.transcript) ? read.transcript : undefined;
  // What its terminal asks while it's on screen (S78): answered here. Read
  // every 2 s while it works, for the live line too (round 1).
  // Not OpenCode's line: it draws the whole screen, with no last line to
  // tell. Its running time only where that's shown (nothing to read yet).
  const { ask, live, fresh: askFresh } = useTerminalAsk(hostId, agent, 2_000, agent?.status !== "running" || agent.kind === "open_code" ? "none" : transcript === null ? "timed" : "line");
  const cards = useThreadCards(hostId, id, transcript?.entries); // S80
  const files = useThreadFiles(hostId, id, transcript?.entries, wt?.path, agent?.status_changed_at); // S81
  // You're typing or dictating a follow-up: the box stays under you when it
  // stops to ask, and gives way once you're done, or tap a card's option.
  const [writing, setWriting] = useState(false);
  const [noting, setNoting] = useState(false);
  const onFoot = useFoot();
  const picking = useTaps(`${hostId}/${id}`)?.n === cards.live && !!cards.card;
  const hold = writing && !picking;
  const work = useThreadWork(hostId, world, id);
  const [quick, setQuick] = useState(false);
  const [pr, setPr] = useState<PullRequest | null>(null);
  const [fresh] = useState(() => isStarted(`${hostId}/${id}`));
  useEffect(() => void takeStarted(`${hostId}/${id}`), [hostId, id]);

  // Its own notifications don't show as banners while it's on screen.
  useFocusEffect(
    useCallback(() => {
      setShownThread(`${hostId}/${id}`);
      return () => clearShownThread(`${hostId}/${id}`);
    }, [hostId, id]),
  );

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
      .then((r) => {
        if (!live || r.kind !== "found" || !r.pr || typeof r.pr.url !== "string") return;
        const pr = foldPr(r.pr);
        setPr(pr);
        notePr(hostId, wt.id, pr);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [hostId, wt?.id, up, agent?.status_changed_at]);

  const media = useMemo(() => ({ hostId, thread: id, Media: SentMedia }), [hostId, id]);
  // S84: what you sent, from the tap until the transcript has its copy.
  const out = useShownOutbox(hostId, id);
  // Before it's drawn: the log's copy and the one on its way are never both there.
  useLayoutEffect(() => noteTranscript(hostId, id, transcript === null ? null : transcript?.entries), [hostId, id, transcript, out]);
  const lastN = transcript?.entries.length ? transcript.entries[transcript.entries.length - 1].n : -1;
  // S105: the project's tint (S106: its pill's dot too).
  const hue = useProjectHue(hostId, wt?.project_id);
  const tint = mineTint(hue);
  // Its printed line seen once per visit, however often the live line comes
  // and goes (it waits on you, works again, its transcript arrives).
  const liveSeen = useRef(false);
  const onLiveSeen = useCallback(() => {
    if (liveSeen.current) return;
    liveSeen.current = true;
    track("action", "live_line.seen", {}, hostId);
  }, [hostId]);

  const deliver = useMemo(() => (agent ? typeInto(hostId, agent) : null), [hostId, agent]);

  // What's at its foot: its question, a card's Send, or the reply box. One
  // taking another's place moves the conversation once, not in a jump.
  const answering = !!cards.card && agent?.status !== "running" && !hold;
  const foot = ask && !writing && !(noting && answering) ? "ask" : answering ? "answer" : "reply";
  useLayoutOnChange(foot, transcript !== undefined);

  // Its machine isn't reached yet: the shape of what's coming.
  if (!agent && host && !loaded)
    return (
      <View style={{ flex: 1, justifyContent: "flex-end", paddingBottom: 90 }}>
        <Stack.Screen options={{ title: host.name }} />
        <Reaching hosts={[hostId]} rows={5} kind="bubbles" label={`Connecting to ${host.name}`} />
      </View>
    );
  if (!agent || !deliver)
    return (
      <>
        <Stack.Screen options={{ title: "" }} />
        <Empty
          title={loaded ? `Not on ${host?.name ?? "this machine"}` : "Not paired"}
          body={loaded ? "That thread isn't there any more." : "That machine isn't paired with this phone any more."}
        />
      </>
    );

  // Which machine, when there's more than one to tell apart.
  const where = [project?.name, wt && !wt.is_main ? nameOf(hostId, wt) : null, many ? host?.name : null].filter(Boolean).join(" · ");

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={headerOffset}>
      <ThreadTools hostId={hostId} id={id} where={where} fresh={fresh} current={`${hostId}/${id}`} name={agent.name} actions={threadActions(hostId, agent, { here: "thread", pr, whole: work.builder?.id === id ? [work.builder, ...work.reviewers] : undefined, machine: host?.machine ?? host?.name, onQuick: () => setTimeout(() => setQuick(true), menuGone(true)) })} />
      <MediaHost.Provider value={media}>
      <DropZone hostId={hostId} agentId={agent.id} off={agent.archived}>
      <OfflineBar hosts={[hostId]} />
      <View style={{ alignItems: "center", paddingVertical: 3 }}><AgentModel words={model} /></View>
      <WorkBar hostId={hostId} work={work} agent={agent} />
      <Progress hostId={hostId} agent={agent} worktree={wt} entries={transcript?.entries} pr={pr} up={up} stage={work.stage} />
      {files.all.length ? (
        // S81: the files it made or showed, newest first.
        <View style={styles.strip}>
          <FileChips hostId={hostId} paths={files.all} thread={agent.id} />
        </View>
      ) : null}
      {transcript === null && out.length ? (
        // What it's been sent and hasn't logged: New task's words, its files still going up (S164).
        <Pressable style={[styles.fill, styles.outAlone]} onPress={Keyboard.dismiss} accessible={false}>
          {out.map((o) => (
            <OutBubble key={o.id} item={o} tint={tint} />
          ))}
        </Pressable>
      ) : transcript === null ? (
        // Nothing to scroll: a tap here puts the keyboard away.
        <Pressable style={styles.fill} onPress={Keyboard.dismiss} accessible={false}>
        <Empty
          title={agent.status === "fresh" || agent.status === "running" ? "Nothing to read yet" : "No conversation to read"}
          body={
            agent.status === "running"
              ? "Its conversation shows here once it writes some. Below is what its terminal shows now."
              : agent.status === "fresh"
                ? "Its conversation shows here once it writes some. The terminal shows it now."
                : "This agent keeps no conversation the app can read. Its terminal has everything."
          }
          // While it works, the live line under it opens the terminal.
          action={agent.status === "running" ? undefined : "Open the terminal"}
          onAction={() => router.push(terminalHref(hostId, agent.id))}
        />
        </Pressable>
      ) : null}
      {transcript === null && agent.status === "running" ? (
        <View style={styles.liveAlone}>
          <LiveLine hostId={hostId} agentId={agent.id} step={null} live={live} onSeen={onLiveSeen} />
        </View>
      ) : null}
      {transcript === undefined && unread ? (
        <View style={styles.unread}>
          <ReadNotice subject="its conversation" error={unread} hint={null} onAgain={again} />
          <Button kind="plain" label="Open the terminal" onPress={() => router.push(terminalHref(hostId, agent.id))} />
          {/* What you send meanwhile, and whether it got there. */}
          <View style={[styles.fill, styles.outAlone, { padding: 0 }]}>
            {out.map((o) => (
              <OutBubble key={o.id} item={o} tint={tint} />
            ))}
          </View>
        </View>
      ) : transcript === null ? null : (
        <ThreadChat hostId={hostId} agent={agent} transcript={transcript} out={out} cards={cards} files={files} tint={tint} hue={hue} live={live} onLiveSeen={onLiveSeen} />
      )}
      <View style={styles.foot} onLayout={onFoot}>
      {foot === "ask" && ask ? (
        <AskPanel key={agent.id} hostId={hostId} agent={agent} ask={ask} fresh={askFresh} bottom={insets.bottom} />
      ) : foot === "answer" && cards.card ? (
        // S80: the latest reply asks you to decide: Send 1 A · 2 B.
        <AnswerBar hostId={hostId} agent={agent} at={{ n: cards.live, card: cards.card }} bottom={insets.bottom} deliver={deliver} onWriting={setNoting} />
      ) : (
        <Composer
          hostId={hostId}
          agent={agent}
          bottom={insets.bottom}
          after={lastN}
          onWriting={setWriting}
          sending={out.length > 0 && out[out.length - 1].state !== "failed"}
          asking={ask ? "It's asking you something" : cards.card && agent.status !== "running" ? "It has questions for you" : null}
        />
      )}
      </View>
      </DropZone>
      </MediaHost.Provider>
      <Sheet
        open={quick}
        title="Quick commands"
        groups={!quick ? [] : [quickList(hostId, agent).map((c) => ({ label: c.name, onPress: () => void runQuick(hostId, c, agent) }))]}
        onClose={() => setQuick(false)}
      >
        {quick && quickList(hostId, agent).length === 0 ? <Text style={styles.state}>No quick commands. Add them in the Mac app's Settings.</Text> : null}
      </Sheet>
    </KeyboardAvoidingView>
  );
}

/** iOS's header keeps its height, whatever the text size: two lines fit it to here. */
const HEAD = 1.3;

/** A thread deleted while its screen is open. */
const GONE = { id: "", status: "disconnected", status_changed_at: 0, archived: false } as const;

/** Its top bar: the header is set again only when what it says changes. */
const ThreadHead = memo(function ThreadHead({ hostId, id, name, where, fresh, next }: { hostId: string; id: string; name: string; where: string; fresh: boolean; /** Next is in the bar: iOS lets a title of ours run on under it. */ next: boolean }) {
  const { width } = useWindowDimensions();
  const room = { maxWidth: width - (next ? 220 : 190) };
  const agent = useLive(hostId).world.agents[id] ?? GONE;
  const standing = useStanding(hostId, agent);
  const word = useThreadWord(hostId, agent);
  // Working has the pill at the foot to say it, with what it's doing.
  const says = word === "Working" ? null : word;
  return (
    <Stack.Screen
      options={{
        headerTitle: () => (
          <View style={[styles.title, room]} accessibilityRole="header">
            <View style={styles.titleRow}>
              <View style={styles.dotAt}>
                {fresh ? <Ripple size={14} /> : null}
                <MarkOf hostId={hostId} id={id} size={14} />
              </View>
              <Text style={styles.name} numberOfLines={1} maxFontSizeMultiplier={HEAD}>
                {name}
              </Text>
            </View>
            {says || where ? (
              <Text style={styles.where} numberOfLines={1} maxFontSizeMultiplier={HEAD}>
                {says ? <Text style={standing && { color: STANDING_COLOR[standing], fontWeight: "600" }}>{says}</Text> : null}
                {says && where ? " · " : ""}
                {where}
              </Text>
            ) : null}
          </View>
        ),
      }}
    />
  );
});

/** It, and across from it the next thread that needs you, and this one's actions. */
function ThreadTools({ current, name, actions, ...head }: { current: string; actions: SheetAction[][] } & Omit<ComponentProps<typeof ThreadHead>, "next">) {
  const next = useNextNeeding(current);
  return (
    <>
      <ThreadHead {...head} name={name} next={!!next} />
      <HeaderTools tools={[...(next ? [next] : []), { id: "more", symbol: "ellipsis", glyph: "more", label: `${name}: actions`, menu: actions }]} />
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  foot: { flexShrink: 1 },
  outAlone: { justifyContent: "flex-end", gap: 12, padding: 14 },
  title: { alignItems: "center" },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  unread: { flex: 1, padding: 16, gap: 12 },
  dotAt: { alignItems: "center", justifyContent: "center" },
  name: { color: C.text, fontSize: T.body, fontWeight: "600", flexShrink: 1 },
  where: { color: C.faint, fontSize: T.caption },
  strip: { paddingHorizontal: 12, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  liveAlone: { paddingHorizontal: 16, paddingBottom: 12 },
  state: { color: C.faint, fontSize: T.note, marginTop: 12, textAlign: "center" },
});
