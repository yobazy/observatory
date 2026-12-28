// A project as a channel (S97), as Claude Duet keeps each subject in its
// own space: from its header on Projects, with Chat · Tasks · Notes. Chat is
// its lead's chat (S77) when it has a lead, else its threads with New task.
// Tasks is the Tasks tab's list (S96) for this project only, by where each
// stands. Notes is what its project page says it holds (S95's description)
// and the notes on its branches (S94), from every machine it's on.
import { useFoldRows, useItemPrs } from "@/nebula/items";
import { useCallback, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { router, Stack, useFocusEffect, useLocalSearchParams, useIsFocused } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { groupThreads } from "@shared/nebula/projectThreads";
import { byState, type Task, type TaskState } from "@shared/nebula/taskStates";
import { projectValue } from "@shared/nebula/settingsPages";
import { noteOf } from "@shared/nebula/branchNotes";
import { useProjectGroups, useMachines } from "@/nebula/fleet";
import { refreshHost } from "@/nebula/client";
import { useApp } from "@/nebula/store";
import { leadKeys, useLeadsAcross } from "@/nebula/useLeads";
import { useTasks } from "@/nebula/useTasks";
import { useLastReply } from "@/nebula/decisions";
import { loadMachines, useMachineSettings } from "@/nebula/machineSettings";
import { channelHref, projectSettingsHref, threadHref } from "@/nebula/routes";
import { LeadChat } from "@/components/LeadChat";
import { ThreadRow } from "@/components/ThreadRow";
import { TaskRow } from "@/components/TaskRow";
import { ProjectMark } from "@/components/ProjectMark";
import { Segmented } from "@/components/Segmented";
import { HeaderTools } from "@/components/tools";
import { OfflineBar } from "@/components/OfflineBar";
import { Empty } from "@/components/Empty";
import { isOnline } from "@shared/hub/fleet";
import { SwipeRow } from "@/components/SwipeRow";
import { ThreadHold } from "@/components/ThreadHold";
import { layoutNext } from "@/lib/motion";
import { rowSwipes, type RowSwipes } from "@/nebula/rowSwipes";
import type { OfItem } from "@shared/nebula/hostItems";
import type { Agent } from "@shared/nebula/types";
import { RowCard } from "@/components/RowCard";
import { useMinute } from "@/lib/useMinute";
import { haptic } from "@/lib/haptics";
import { Button } from "@/components/Button";
import { C, LH, R, SECTION, T, TAP } from "@/theme";
import { Reaching } from "@/components/Reaching";
import { EDGE } from "@/lib/edge";

type View3 = "chat" | "tasks" | "notes";
const VIEWS: { id: View3; label: string }[] = [
  { id: "chat", label: "Chat" },
  { id: "tasks", label: "Tasks" },
  { id: "notes", label: "Notes" },
];
const TITLE: Record<Exclude<TaskState, "next">, string> = { ready: "Ready for you", working: "Working", stopped: "Stopped", resolved: "Resolved" };
const COLOR: Record<Exclude<TaskState, "next">, string> = { ready: C.waiting, working: C.running, stopped: C.amber, resolved: C.muted };
/** Resolved shows this many: Projects has them all. */
const RESOLVED_SHOWN = 10;

export default function Channel() {
  const { key, tab, lead: asked } = useLocalSearchParams<{ key: string; tab?: View3; lead?: string }>();
  const group = useProjectGroups().find((g) => g.key === key);
  const [view, setView] = useState<View3>(tab === "tasks" || tab === "notes" ? tab : "chat");
  const leads = useLeadsAcross();
  const insets = useSafeAreaInsets();
  // Its lead's chat: the one you came for, else on the first machine that has one.
  const entry = useMemo(() => {
    const all = (group?.locations ?? []).flatMap((l) => (leads[l.hostId] ?? []).filter((e) => e.projectId === l.projectId).map((lead) => ({ hostId: l.hostId, lead })));
    const came = (e: { hostId: string }) => Number(!!asked?.startsWith(`${e.hostId}/`));
    return all.sort((a, b) => came(b) - came(a));
  }, [group, leads, asked]);
  const at = useApp((s) => entry.findIndex((e) => s.live[e.hostId]?.world.agents[e.lead.agentId]));
  const agent = useApp((s) => (at < 0 ? undefined : s.live[entry[at]?.hostId]?.world.agents[entry[at]?.lead.agentId]));
  const lead = agent && entry[at] ? { ...entry[at], agent } : null;

  // Some machine still to answer may have it.
  const loaded = useApp((s) => s.hosts.every((h) => s.live[h.id]?.world.loaded));
  // Its name by the link, till a machine says more.
  const named = <Stack.Screen options={{ title: key?.split(/[/:]/).pop() || "Project" }} />;
  if (!group) return <>{named}{loaded ? <Empty title="Not found" body="That project isn't on a paired machine any more." /> : <Reaching rows={5} label="Connecting" />}</>;
  const places = group.locations.map((l) => ({ hostId: l.hostId, path: l.path }));

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          headerTitle: () => (
            <View style={styles.title} accessibilityRole="header">
              <ProjectMark name={group.name} places={places} size={24} />
              <Text style={styles.name} numberOfLines={1}>
                {group.name}
              </Text>
            </View>
          ),
        }}
      />
      <HeaderTools tools={[{ id: "settings", symbol: "gearshape", glyph: "gear", label: `${group.name}: settings`, onPress: () => router.push(projectSettingsHref(group)) }]} />
      <OfflineBar hosts={group.locations.map((l) => l.hostId)} />
      <View style={styles.seg}>
        <Segmented
          value={view}
          options={VIEWS}
          onChange={(v) => {
            setView(v);
            router.setParams(channelHref(group.key, v).params);
          }}
        />
      </View>
      {view === "chat" ? (
        lead ? (
          <LeadChat key={`${lead.hostId}/${lead.agent.id}`} hostId={lead.hostId} lead={lead.lead} agent={lead.agent} bare />
        ) : (
          <Threads locations={group.locations} />
        )
      ) : view === "tasks" ? (
        <ChannelTasks locations={group.locations} bottom={insets.bottom} />
      ) : (
        <Notes group={group} bottom={insets.bottom} />
      )}
    </View>
  );
}

type Place = { hostId: string; hostName: string; projectId: string; path: string; online: boolean };

/** Without a lead, the chat is its threads: open one, or start one. */
function Threads({ locations }: { locations: Place[] }) {
  const machines = useMachines();
  const leads = useLeadsAcross();
  const insets = useSafeAreaInsets();
  const fold = useFoldRows(machines);
  const shown = useIsFocused();
  const now = useMinute(shown);
  useItemPrs(machines, shown);
  const rows = useMemo(() => {
    const hide = leadKeys(leads);
    return fold(groupThreads(locations, machines).filter((r) => !hide.has(r.key)));
  }, [locations, machines, leads, fold]);
  const many = new Set(locations.map((l) => l.hostId)).size > 1;
  const start = () => {
    const at = locations.find((l) => machines.find((m) => m.hostId === l.hostId)?.online) ?? locations[0];
    router.push({ pathname: "/new", params: { project: at.projectId, host: at.hostId } });
  };
  return (
    <FlatList
      data={rows}
      keyExtractor={(r) => r.key}
      contentContainerStyle={{ paddingTop: 6, paddingBottom: insets.bottom + 40 }}
      renderItem={({ item, index }) => (
        <RowCard first={index === 0} last={index === rows.length - 1}>
          <Held hostId={item.hostId} of={item.item}>
            {(swipes, more) => (
              <ThreadRow
                row={item}
                now={now}
                of={item.item}
                hostId={item.hostId}
                machine={many ? item.hostName : undefined}
                onPress={() => {
                  haptic.tap();
                  router.push(threadHref(item.hostId, item.agent.id));
                }}
                onLongPress={more}
                swipes={swipes}
              />
            )}
          </Held>
        </RowCard>
      )}
      ListEmptyComponent={
        <View style={styles.calm}>
          <Text style={styles.calmTitle}>No threads yet</Text>
          <Text style={styles.calmBody}>Start one and it shows here.</Text>
        </View>
      }
      ListFooterComponent={
        <Button small kind="plain" label="New task here" onPress={start} style={styles.btn} />
      }
    />
  );
}

/** The Tasks tab's list for this project: what needs you, then what's working, stopped, and lately done. */
function ChannelTasks({ locations, bottom }: { locations: Place[]; bottom: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const tasks = useTasks(now);
  const here = useMemo(() => new Set(locations.map((l) => `${l.hostId}\n${l.projectId}`)), [locations]);
  const by = useMemo(() => byState(tasks.all.filter((t) => t.project && here.has(`${t.hostId}\n${t.project.id}`))), [tasks.all, here]);
  const many = new Set(locations.map((l) => l.hostId)).size > 1;
  const sections = (["ready", "working", "stopped", "resolved"] as const).flatMap((k) =>
    by[k].length ? [{ k, rows: k === "resolved" ? by[k].slice(0, RESOLVED_SHOWN) : by[k], count: by[k].length }] : [],
  );
  const open = useCallback((t: Task) => {
    haptic.tap();
    router.push(threadHref(t.hostId, t.agent.id));
  }, []);
  const hostIds = useMemo(() => [...new Set(locations.map((l) => l.hostId))], [locations]);
  // Nothing's known of it till one of its machines has answered.
  const known = useApp((s) => hostIds.some((id) => s.live[id]?.world.loaded));
  const [pulling, setPulling] = useState(false);
  const refresh = async () => {
    setPulling(true);
    haptic.press();
    await Promise.all(hostIds.map((id) => refreshHost(id).catch(() => {})));
    setPulling(false);
  };
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: bottom + 40 }} refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => void refresh()} tintColor={C.muted} />}>
      {sections.length ? null : known ? (
        <View style={styles.calm}>
          <Text style={styles.calmTitle}>Nothing needs you</Text>
          <Text style={styles.calmBody}>No thread here is working, waiting or done lately.</Text>
        </View>
      ) : (
        <Reaching hosts={hostIds} rows={5} label="Reading its tasks" />
      )}
      {sections.map((s) => (
        <View key={s.k}>
          <View style={styles.sectionHead}>
            <View style={[styles.headDot, { backgroundColor: COLOR[s.k] }]} />
            <Text style={styles.sectionTitle}>{TITLE[s.k]}</Text>
            <Text style={[styles.sectionTitle, styles.count]}>{s.count}</Text>
          </View>
          {s.rows.map((t, i) => (
            <RowCard key={t.key} first={i === 0} last={i === s.rows.length - 1} inset={46}>
              <ChannelTask t={t} now={now} machine={many ? t.hostName : undefined} waiting={tasks.decisions.get(t.key)?.w ?? null} onPress={() => open(t)} />
            </RowCard>
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

function ChannelTask({ t, now, machine, waiting, onPress }: { t: Task; now: number; machine?: string; waiting: ComponentProps<typeof TaskRow>["parts"]["waiting"]; onPress(): void }) {
  const reply = useLastReply(t.key);
  const of = (t as Task & { item?: OfItem }).item;
  return (
    <Held hostId={t.hostId} of={of} agent={t.agent}>
      {(swipes, more) => <TaskRow task={t} now={now} machine={machine} parts={{ live: null, waiting, reply }} onPress={onPress} onLongPress={more} swipes={swipes} />}
    </Held>
  );
}

/** A row here swipes and holds as it does on Projects and Tasks. */
function Held({ hostId, of, agent, children }: { hostId: string; of?: OfItem; agent?: Agent; children(swipes: RowSwipes, more: () => void): ReactNode }) {
  const lead = of?.lead ?? agent;
  if (!lead) return null;
  const swipes = rowSwipes(hostId, lead, of?.members, layoutNext);
  return (
    <SwipeRow swipes={swipes}>
      <ThreadHold hostId={hostId} agent={lead} whole={of?.members}>
        {(more) => children(swipes, more)}
      </ThreadHold>
    </SwipeRow>
  );
}

/** What it holds and the notes on its branches, from each machine it's on. */
function Notes({ group, bottom }: { group: { key: string; name: string; locations: Place[] }; bottom: number }) {
  const settings = useMachineSettings();
  const live = useApp((s) => s.live);
  const hostIds = useMemo(() => [...new Set(group.locations.map((l) => l.hostId))], [group.locations]);
  // The ones reached: read as each comes up.
  const up = hostIds.filter((id) => isOnline(live[id])).join(",");
  useFocusEffect(
    useCallback(() => {
      if (up) void loadMachines(up.split(","));
    }, [up]), // eslint-disable-line react-hooks/exhaustive-deps
  );
  const many = hostIds.length > 1;
  const about = group.locations.flatMap((l) => {
    const m = settings[l.hostId];
    const repo = live[l.hostId]?.world.projects[l.projectId]?.repo_path ?? l.path;
    const v = m ? projectValue("project-description", m, repo) : null;
    return v && v.from === "project" && v.value.trim() ? [{ key: `${l.hostId}/${l.projectId}`, where: l.hostName, text: v.value.trim() }] : [];
  });
  const notes = group.locations.flatMap((l) => {
    const m = settings[l.hostId];
    const w = live[l.hostId]?.world;
    if (!m || !w) return [];
    return Object.values(w.worktrees)
      .filter((t) => t.project_id === l.projectId)
      .flatMap((t) => {
        const note = noteOf(m.prefs as { worktreeNotes?: Record<string, string> }, t.path);
        return note ? [{ key: `${l.hostId}/${t.id}`, branch: t.branch, where: l.hostName, text: note }] : [];
      });
  });
  const loaded = hostIds.some((id) => settings[id]);
  const none = up ? "Reading…" : `Not reached. ${many ? "These show once a machine is" : "This shows once the machine is"}.`;
  return (
    <ScrollView contentContainerStyle={[styles.notes, { paddingBottom: bottom + 40 }]}>
      <Text style={styles.label}>What lives here</Text>
      {about.length ? (
        about.map((a) => (
          <View key={a.key} style={styles.note}>
            <Text style={styles.noteText}>{a.text}</Text>
            {many ? <Text style={styles.noteWhere}>on {a.where}</Text> : null}
          </View>
        ))
      ) : loaded ? (
        // Written on its settings page.
        <Pressable onPress={() => router.push(projectSettingsHref(group))} style={styles.write} accessibilityRole="button" accessibilityLabel="Write what lives here, on its settings page">
          <Text style={styles.btnText}>Write what lives here</Text>
        </Pressable>
      ) : (
        <View style={styles.note}>
          <Text style={styles.noteFaint}>{none}</Text>
        </View>
      )}
      <Text style={styles.label}>Branch notes</Text>
      {notes.length ? (
        notes.map((n) => (
          <View key={n.key} style={styles.note}>
            <Text style={styles.branch}>
              {n.branch}
              {many ? <Text style={styles.noteWhere}> · {n.where}</Text> : null}
            </Text>
            <Text style={styles.noteText}>{n.text}</Text>
          </View>
        ))
      ) : (
        <View style={styles.note}>
          <Text style={styles.noteFaint}>{loaded ? "No branch notes" : none}</Text>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  title: { flexDirection: "row", alignItems: "center", gap: 8, maxWidth: 240 },
  name: { color: C.text, fontSize: T.body, fontWeight: "700", flexShrink: 1 },
  settingsAt: { minHeight: TAP, justifyContent: "center" },
  settings: { color: C.accent, fontSize: T.body, paddingHorizontal: 8 },
  seg: { paddingHorizontal: 16, paddingVertical: 8 },
  write: { alignSelf: "flex-start", minHeight: TAP, justifyContent: "center", backgroundColor: C.raised, borderRadius: R.pill, paddingHorizontal: 18 },
  btn: { alignSelf: "flex-start", marginHorizontal: 16, marginTop: 14 },
  btnText: { color: C.accent, fontSize: T.body, fontWeight: "600" },
  calm: { ...EDGE, margin: 16, backgroundColor: C.panel, borderRadius: R.card, paddingHorizontal: 16, paddingVertical: 18, gap: 4, alignItems: "center" },
  calmTitle: { color: C.text, fontSize: T.heading, lineHeight: LH.heading, fontWeight: "600" },
  calmBody: { color: C.muted, fontSize: T.small, lineHeight: LH.small, textAlign: "center" },
  // As Tasks' own.
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 4, minHeight: TAP },
  headDot: { width: 7, height: 7, borderRadius: 4 },
  sectionTitle: { ...SECTION },
  count: { color: C.faint, fontVariant: ["tabular-nums"] },
  notes: { paddingHorizontal: 16, paddingTop: 4, gap: 8 },
  label: { ...SECTION, paddingHorizontal: 4, paddingTop: 12 },
  note: { ...EDGE, backgroundColor: C.panel, borderRadius: R.card, paddingHorizontal: 14, paddingVertical: 12, gap: 4 },
  noteText: { color: C.text, fontSize: T.body, lineHeight: LH.body },
  noteFaint: { color: C.faint, fontSize: T.small, lineHeight: LH.small },
  noteWhere: { color: C.faint, fontSize: T.small },
  branch: { color: C.muted, fontSize: T.small, fontWeight: "600" },
});
