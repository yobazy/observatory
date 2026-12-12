// A thread: its conversation (what you said, what it said, its tool calls
// folded), what it's doing now, its question as buttons when it waits on
// you, and a reply box. ⋯ in the top bar has its other actions.
import { useEffect, useMemo, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { doingLine, liveStep, type Entry } from "@shared/nebula/transcript";
import { useApp } from "@/nebula/store";
import { invoke, send } from "@/nebula/client";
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
// S80: replies read as cards, their decisions answered with taps.
import { ReplyEntry, typeInto } from "@/components/ReplyEntry";
import { AnswerBar } from "@/components/AnswerBar";
import { useThreadCards } from "@/nebula/useCards";
import { C, R } from "@/theme";

type Pr = { number: number; url: string };

/** A lead's thread is its project's chat (S77), as on the desktop. */
export default function ThreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const agent = useApp((s) => s.world.agents[id]);
  const lead = useLeadOf(id);
  return lead && agent ? <LeadChat key={id} lead={lead} agent={agent} /> : <Thread key={id} id={id} />;
}

function Thread({ id }: { id: string }) {
  const agent = useApp((s) => s.world.agents[id]);
  const wt = useApp((s) => (agent ? s.world.worktrees[agent.worktree_id] : undefined));
  const project = useApp((s) => (wt ? s.world.projects[wt.project_id] : undefined));
  const loaded = useApp((s) => s.world.loaded);
  const up = useApp((s) => s.socket === "up");
  const insets = useSafeAreaInsets();
  const transcript = useTranscript(agent);
  // What its terminal asks while it's on screen (S78): answered here.
  const { ask } = useTerminalAsk(agent);
  const cards = useThreadCards(id, transcript?.entries); // S80
  const [menu, setMenu] = useState(false);
  const [quick, setQuick] = useState(false);
  const [pr, setPr] = useState<Pr | null>(null);

  // Its own notifications don't show as banners while it's on screen.
  useEffect(() => {
    setShownThread(id);
    return () => setShownThread(null);
  }, [id]);

  // Opened here counts as seen, as on the desktop.
  useEffect(() => {
    if (agent?.unseen && up) void send("MarkAgentSeen", { id: agent.id }).catch(() => {});
  }, [agent?.id, agent?.unseen, up]);

  // Its pull request, for ⋯.
  useEffect(() => {
    if (!wt || wt.is_main || !up) return;
    let live = true;
    invoke<{ kind: string; pr?: { number?: number; url?: string } }>("gh_pr", { path: wt.path })
      .then((r) => live && r.kind === "found" && r.pr?.url && setPr({ number: Number(r.pr.number) || 0, url: r.pr.url }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [wt?.id, up]);

  const entries = useMemo(() => [...(transcript?.entries ?? [])].reverse(), [transcript]);
  const step = agent?.status === "running" ? liveStep(transcript?.entries, false) : null;

  if (!agent)
    return (
      <>
        <Stack.Screen options={{ title: "" }} />
        <Empty title={loaded ? "Not on this machine" : "Loading…"} body={loaded ? "That thread isn't here any more." : "Connecting to the machine."} />
      </>
    );

  const where = [project?.name, wt && !wt.is_main ? wt.branch : null].filter(Boolean).join(" · ");

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? 100 : 0}>
      <Stack.Screen
        options={{
          headerTitle: () => (
            <View style={styles.title} accessibilityRole="header">
              <View style={styles.titleRow}>
                <StatusDot status={agent.status} size={8} />
                <Text style={styles.name} numberOfLines={1}>
                  {agent.name}
                </Text>
              </View>
              {where ? (
                <Text style={styles.where} numberOfLines={1}>
                  {where}
                </Text>
              ) : null}
            </View>
          ),
          headerRight: () => (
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
          ),
        }}
      />
      <OfflineBar />
      {transcript === null ? (
        <Empty
          title={agent.status === "fresh" || agent.status === "running" ? "Nothing to read yet" : "No conversation to read"}
          body={
            agent.status === "fresh" || agent.status === "running"
              ? "Its conversation shows here once it writes some. The terminal shows it now."
              : "This thread has no log the hub can read. Its terminal has everything."
          }
          action="Open the terminal"
          onAction={() => router.push(`/terminal/${agent.id}`)}
        />
      ) : (
        <FlatList
          inverted
          data={entries}
          keyExtractor={(e: Entry) => String(e.n)}
          extraData={cards}
          renderItem={({ item, index }) =>
            // S80: a reply written as a card reads as one.
            item.kind === "claude" ? <ReplyEntry agent={agent} e={item} cards={cards} deliver={typeInto(agent)} /> : <EntryView e={item} last={index === 0} />
          }
          contentContainerStyle={styles.list}
          ItemSeparatorComponent={() => <View style={{ height: 14 }} />}
          keyboardDismissMode="interactive"
          ListHeaderComponent={
            agent.status === "running" ? (
              <View style={styles.working} accessibilityLiveRegion="polite">
                <StatusDot status="running" size={7} />
                <Text style={styles.workingText} numberOfLines={1}>
                  {step ? doingLine(step) : "Working"}
                </Text>
              </View>
            ) : (
              <Text style={styles.state}>{statusWord(agent.status)}</Text>
            )
          }
          ListEmptyComponent={<Text style={styles.state}>{transcript === undefined ? "Reading…" : "Nothing said yet."}</Text>}
        />
      )}
      {ask ? (
        <AskPanel key={agent.id} agent={agent} ask={ask} />
      ) : cards.card && agent.status !== "running" ? (
        // S80: the latest reply asks you to decide: Send 1 A · 2 B.
        <AnswerBar agent={agent} at={{ n: cards.live, card: cards.card }} bottom={insets.bottom} deliver={typeInto(agent)} />
      ) : (
        <Composer agent={agent} bottom={insets.bottom} />
      )}
      <Sheet
        open={menu}
        title={agent.name}
        groups={threadActions(agent, { here: "thread", pr, onQuick: () => setTimeout(() => setQuick(true), 350) })}
        onClose={() => setMenu(false)}
      />
      <Sheet
        open={quick}
        title="Quick commands"
        groups={[quickList(agent).map((c) => ({ label: c.name, onPress: () => void runQuick(c, agent) }))]}
        onClose={() => setQuick(false)}
      >
        {quickList(agent).length === 0 ? <Text style={styles.state}>No quick commands. Add them in the Mac app's Settings.</Text> : null}
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  title: { alignItems: "center", maxWidth: 240 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 2 },
  name: { color: C.text, fontSize: 16, fontWeight: "600", flexShrink: 1 },
  where: { color: C.faint, fontSize: 12 },
  more: { paddingHorizontal: 6 },
  moreText: { color: C.accent, fontSize: 24, lineHeight: 26 },
  list: { paddingHorizontal: 16, paddingVertical: 14 },
  working: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 14, alignSelf: "flex-start", backgroundColor: C.panel, borderRadius: R.pill, paddingRight: 12 },
  workingText: { color: C.running, fontSize: 14 },
  state: { color: C.faint, fontSize: 13, marginTop: 12, textAlign: "center" },
});
