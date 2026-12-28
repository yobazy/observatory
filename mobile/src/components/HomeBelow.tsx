// Home's list (S172): the assistant with the last thing it said, what needs
// you with what each asks, then the tasks and chats that moved last, in one
// list, each swiped as on Tasks. On its own: a letter typed in the box draws none of it.
import { memo, type ComponentProps, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { isChats } from "@shared/nebula/chats";
import type { OfItem } from "@shared/nebula/hostItems";
import { firstLine, threadsToAnswer, type Task } from "@shared/nebula/taskStates";
import type { Brief } from "@/nebula/briefView";
import type { Agent } from "@shared/nebula/types";
import { assistantLead, useAssistant } from "@/nebula/assistant";
import { useBrief } from "@/nebula/brief";
import { useLastReply } from "@/nebula/decisions";
import type { ProjectGroup } from "@/nebula/projectGroups";
import { threadHref } from "@/nebula/routes";
import { rowSwipes } from "@/nebula/rowSwipes";
import { useLiveLines, useTasks } from "@/nebula/useTasks";
import { useTranscript } from "@/nebula/useTranscript";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { sameProps } from "@/lib/same";
import { useMinute } from "@/lib/useMinute";
import { C, LH, SECTION, SLOP, T, TAP } from "@/theme";
import { marks } from "./HomeWhere";
import { Glyph } from "./icons";
import { Chevron } from "./icons/Chevron";
import { LeadFace } from "./LeadFace";
import { ProjectMark } from "./ProjectMark";
import { Reaching } from "./Reaching";
import { RowCard } from "./RowCard";
import { SwipeRow } from "./SwipeRow";
import { TaskRow } from "./TaskRow";
import { ThreadHold } from "./ThreadHold";

const NEEDS = 3;
const RECENT = 6;

interface HomeRowProps {
  task: Task & { item?: OfItem };
  now: number;
  /** Its project's, for the icon. */
  name?: string;
  places?: ReturnType<typeof marks>;
  chat: boolean;
  machine?: string;
  waiting: ComponentProps<typeof TaskRow>["parts"]["waiting"];
  live: ComponentProps<typeof TaskRow>["parts"]["live"];
  first: boolean;
  last: boolean;
}

const HomeRow = memo(function HomeRow({ task, now, name, places, chat, machine, waiting, live, first, last }: HomeRowProps) {
  const reply = useLastReply(task.key);
  const swipes = rowSwipes(task.hostId, task.item?.lead ?? task.agent, task.item?.members, layoutNext);
  const mark = chat ? (
    <View style={styles.chat}>
      <Glyph id="bubble" color={C.muted} size={18} />
    </View>
  ) : name && places ? (
    <ProjectMark name={name} places={places} size={22} />
  ) : undefined;
  return (
    <RowCard first={first} last={last} inset={46}>
      <SwipeRow swipes={swipes}>
      <ThreadHold hostId={task.hostId} agent={task.item?.lead ?? task.agent} whole={task.item?.members}>
      {(more) => (
      <TaskRow
        task={task}
        now={now}
        mark={mark}
        machine={machine}
        parts={{ live, waiting, reply }}
        onPress={() => {
          haptic.tap();
          router.push(threadHref(task.hostId, task.agent.id));
        }}
        onLongPress={more}
        swipes={swipes}
      />
      )}
      </ThreadHold>
      </SwipeRow>
    </RowCard>
  );
}, sameProps);

/** The day whose brief you've gone to: it's said once, then the last reply is. */
let briefSeen = "";

/** The assistant, and what it last said: opens its chat. */
function AssistantRow() {
  const focused = useIsFocused();
  const { at, home, statuses } = useAssistant();
  const { brief } = useBrief(at ? (home?.hostId ?? at.hostId) : null, focused);
  if (at) return <AssistantAt key={`${at.hostId}/${at.agent.id}`} hostId={at.hostId} agent={at.agent} brief={brief} />;
  // Off, or still starting: its screen says which, and turns it on.
  if (!Object.values(statuses).some(Boolean)) return null;
  return <AssistantLine line={home ? "Starting…" : "Off. Turn it on to have one place to ask"} />;
}

function AssistantAt({ hostId, agent, brief }: { hostId: string; agent: Agent; brief: Brief | null }) {
  const entries = useTranscript(hostId, agent)?.entries;
  const last = entries?.findLast((e) => e.kind === "claude");
  const said = last?.text;
  const morning = !!brief && brief.day !== briefSeen && (last?.at ?? 0) * 1000 < brief.at;
  const working = agent.status === "running";
  const line = agent.status === "needs_feedback" ? "Waiting on you" : working ? "Working on it…" : morning ? "Your morning brief is ready" : ((said && firstLine(said)) ?? "Ask what's going on, or hand it something to do");
  return <AssistantLine agent={agent} line={line} fresh={(agent.unseen || morning) && !working} working={working} onOpen={() => void (briefSeen = brief?.day ?? briefSeen)} />;
}

function AssistantLine({ agent, line, fresh, working, onOpen }: { agent?: Agent; line: string; fresh?: boolean; working?: boolean; onOpen?(): void }) {
  return (
    <RowCard first last inset={0}>
      <Pressable
        onPress={() => (haptic.tap(), onOpen?.(), router.navigate("/chat"))}
        accessibilityRole="button"
        accessibilityLabel={`The assistant${fresh ? ", something new" : ""}: ${line}`}
        style={({ pressed }) => [styles.assistant, pressed && { backgroundColor: C.press }]}
      >
        {agent ? <LeadFace pet={assistantLead(agent).pet} size={36} status={fresh ? "calling" : working ? "working" : "idle"} /> : <Glyph id="bubble" color={C.muted} size={22} />}
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>Assistant</Text>
          <Text style={[styles.said, fresh && { color: C.text }]} numberOfLines={1}>
            {line}
          </Text>
        </View>
        <Chevron />
      </Pressable>
    </RowCard>
  );
}

function Head({ title, right, onPress, a11y }: { title: string; right?: string; onPress?(): void; a11y?: string }): ReactNode {
  return (
    <Pressable
      disabled={!onPress}
      onPress={() => (haptic.tap(), onPress?.())}
      hitSlop={SLOP}
      style={({ pressed }) => [styles.headRow, pressed && { opacity: 0.6 }]}
      accessibilityRole={onPress ? "button" : "header"}
      accessibilityLabel={a11y ?? title}
    >
      <Text style={styles.head}>{title}</Text>
      {right ? <Text style={styles.headCount}>{right}</Text> : null}
      {onPress ? <Chevron /> : null}
    </Pressable>
  );
}

export const HomeBelow = memo(function HomeBelow({ hosts, groups }: { hosts: number; groups: ProjectGroup[] }) {
  const focused = useIsFocused();
  const now = useMinute(focused);
  const tasks = useTasks(now);
  const asks = tasks.by.ready.filter((t) => t.why !== "unread");
  // Decisions doesn't list the ones put away there, nor a prompt it can't answer: Tasks has them all.
  const all = asks.every((t) => t.why === "decide") ? "/decisions" : "/tasks";
  const needs = asks.slice(0, NEEDS);
  const recent = [...tasks.all]
    .filter((t) => !needs.includes(t) && !t.agent.archived)
    .sort((a, b) => b.since - a.since)
    .slice(0, RECENT);
  const live = useLiveLines(recent.filter((t) => t.why === "working"), focused);
  if (!tasks.loaded) return <Reaching rows={4} label="Connecting" />;
  const chats = tasks.all.some((t) => isChats(t.project));
  const rows = (list: Task[]) =>
    list.map((t, i) => {
      const g = groups.find((x) => x.locations.some((l) => l.hostId === t.hostId && l.projectId === t.project?.id));
      return (
        <HomeRow
          key={t.key}
          task={t}
          now={now}
          name={g?.name}
          places={g && marks(g)}
          chat={isChats(t.project)}
          machine={(g ? g.locations.length : hosts) > 1 ? t.hostName : undefined}
          waiting={tasks.decisions.get(t.key)?.w ?? null}
          live={live[t.key] ?? null}
          first={i === 0}
          last={i === list.length - 1}
        />
      );
    });
  return (
    <View style={styles.below}>
      <AssistantRow />
      {needs.length ? (
        <View>
          <Head title="Needs you" right={asks.length === 1 ? "1 thread" : `${asks.length} threads`} onPress={() => router.navigate(all)} a11y={`${threadsToAnswer(asks.length)}. Open ${all === "/tasks" ? "Tasks" : "Decisions"}`} />
          {rows(needs)}
        </View>
      ) : null}
      {recent.length ? (
        <View>
          <Head title="Recent" right={chats ? "All chats" : undefined} onPress={chats ? () => router.push("/chats") : undefined} a11y={chats ? "Recent. Open every chat" : undefined} />
          {rows(recent)}
        </View>
      ) : null}
      {!needs.length && !recent.length ? <Text style={styles.none}>Nothing under way. Say what needs doing, ask a question, or think out loud: it goes to the right place.</Text> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  below: { gap: 20, marginHorizontal: -16 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 20, paddingBottom: 8 },
  head: { ...SECTION, flex: 1 },
  headCount: { color: C.muted, fontSize: T.note },
  chat: { width: 22, height: 22, alignItems: "center", justifyContent: "center" },
  assistant: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: TAP + 16, paddingHorizontal: 14, paddingVertical: 10 },
  name: { color: C.text, fontSize: T.body, lineHeight: LH.body, fontWeight: "600" },
  said: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  none: { color: C.muted, fontSize: T.label, lineHeight: LH.label, paddingHorizontal: 20 },
});
