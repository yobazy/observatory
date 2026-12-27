// Under Home's box (S172): the threads to answer and the ones that moved last,
// a few of each, each swiped as on Tasks. On its own: a letter typed in the
// box above draws none of it.
import { memo, useState, type ComponentProps } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import type { OfItem } from "@shared/nebula/hostItems";
import { threadsToAnswer, type Task } from "@shared/nebula/taskStates";
import { useLastReply } from "@/nebula/decisions";
import type { ProjectGroup } from "@/nebula/projectGroups";
import { threadHref } from "@/nebula/routes";
import { rowSwipes } from "@/nebula/rowSwipes";
import { useLiveLines, useTasks } from "@/nebula/useTasks";
import { useMinute } from "@/lib/useMinute";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { sameProps } from "@/lib/same";
import { C, SECTION, SLOP, T } from "@/theme";
import { Chevron } from "./icons/Chevron";
import { ProjectMark } from "./ProjectMark";
import { Reaching } from "./Reaching";
import { RowCard } from "./RowCard";
import { SwipeRow } from "./SwipeRow";
import { TaskRow } from "./TaskRow";
import { ThreadSheet } from "./ThreadSheet";

const NEEDS = 3;
const RECENT = 4;

export const marks = (g: ProjectGroup) => g.locations.map((l) => ({ hostId: l.hostId, path: l.path }));

interface HomeRowProps {
  task: Task & { item?: OfItem };
  now: number;
  /** Its project's, for the icon. */
  name?: string;
  places?: ReturnType<typeof marks>;
  machine?: string;
  waiting: ComponentProps<typeof TaskRow>["parts"]["waiting"];
  first: boolean;
  last: boolean;
  live: ComponentProps<typeof TaskRow>["parts"]["live"];
  onHold(t: Held): void;
}
type Held = Task & { item?: OfItem };

const HomeRow = memo(function HomeRow({ task, now, name, places, machine, waiting, live, onHold, first, last }: HomeRowProps) {
  const reply = useLastReply(task.key);
  const swipes = rowSwipes(task.hostId, task.item?.lead ?? task.agent, task.item?.members, layoutNext);
  return (
    <RowCard first={first} last={last} inset={46}>
      <SwipeRow swipes={swipes}>
      <TaskRow
        task={task}
        now={now}
        mark={name && places ? <ProjectMark name={name} places={places} size={22} /> : undefined}
        machine={machine}
        parts={{ live, waiting, reply }}
        onPress={() => {
          haptic.tap();
          router.push(threadHref(task.hostId, task.agent.id));
        }}
        onLongPress={() => {
          haptic.press();
          onHold(task);
        }}
        swipes={swipes}
      />
      </SwipeRow>
    </RowCard>
  );
}, sameProps);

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
  const [held, setHeld] = useState<Held | null>(null);
  const list = (title: string, rows: Task[], count?: number) =>
    rows.length ? (
      <View>
        <Pressable
          disabled={!count}
          onPress={() => (haptic.tap(), router.navigate(all))}
          hitSlop={SLOP}
          style={({ pressed }) => [styles.headRow, pressed && { opacity: 0.6 }]}
          accessibilityRole={count ? "button" : "header"}
          accessibilityLabel={count ? `${threadsToAnswer(count)}. Open ${all === "/tasks" ? "Tasks" : "Decisions"}` : title}
        >
          <Text style={styles.head}>{title}</Text>
          {count ? (
            <>
              <Text style={styles.headCount}>{count === 1 ? "1 thread" : `${count} threads`}</Text>
              <Chevron />
            </>
          ) : null}
        </Pressable>
        {rows.map((t, i) => {
          const g = groups.find((x) => x.locations.some((l) => l.hostId === t.hostId && l.projectId === t.project?.id));
          return (
            <HomeRow
              key={t.key}
              task={t}
              now={now}
              name={g?.name}
              places={g && marks(g)}
              machine={(g ? g.locations.length : hosts) > 1 ? t.hostName : undefined}
              live={live[t.key] ?? null}
              onHold={setHeld}
              waiting={tasks.decisions.get(t.key)?.w ?? null}
              first={i === 0}
              last={i === rows.length - 1}
            />
          );
        })}
      </View>
    ) : null;
  if (!tasks.loaded) return <Reaching rows={4} label="Connecting" />;
  return (
    <View style={styles.below}>
      {list("To answer", needs, asks.length)}
      {list("Recent", recent)}
      <ThreadSheet held={held} onClose={() => setHeld(null)} />
    </View>
  );
});

const styles = StyleSheet.create({
  below: { gap: 20, marginTop: 8, marginHorizontal: -16 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 20, paddingBottom: 8 },
  head: { ...SECTION, flex: 1 },
  headCount: { color: C.muted, fontSize: T.note },
});
