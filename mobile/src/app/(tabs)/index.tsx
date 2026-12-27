// Home (S172), the first tab: one box to say what needs doing, whichever
// project it's for. What you type is matched with each project's name and
// threads (homeGuess.ts), and the line under the box says where it will go
// before you send it; a tap on it changes the project, machine, checkout or
// agent. When it isn't clear you pick from the likeliest few. Send holds it
// a few seconds for Undo, then starts it (homeDesk.ts). A question, or a
// list, goes to the assistant and opens Chat. Under it, what needs you and
// the threads that moved last, a few of each. Its other half is Chat: words
// for no project, started at once and opened, with your chats under the box.
import { memo, type ComponentProps, type ComponentRef, useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { byName } from "@shared/nebula/byName";
import { KIND_LABEL } from "@shared/nebula/harnesses";
import { petLine } from "@shared/nebula/cornerPet";
import { homeRoute, type HomePick } from "@shared/nebula/homeRoute";
import type { Out } from "@shared/nebula/homeOut";
import type { AgentKind } from "@shared/nebula/types";
import { threadsToAnswer, type Task } from "@shared/nebula/taskStates";
import { useAssistant } from "@/nebula/assistant";
import { conn } from "@/nebula/client";
import { useLastReply } from "@/nebula/decisions";
import { defaultHost, useMachines, useProjectGroups } from "@/nebula/fleet";
import { chatHost } from "@/nebula/chatPlace";
import { homeLeads, homeProjects, homeTargets, listAsk } from "@/nebula/homeGuess";
import { homeOut, homeShowing, setChatting, setHomeDraft, undoHome, useChatting, useHomeDraft, useHomeOut, type HomeHow } from "@/nebula/homeDesk";
import { leadDeliver } from "@/nebula/leadOutbox";
import { kindsOffered } from "@/nebula/newTask";
import type { Location, ProjectGroup } from "@/nebula/projectGroups";
import { leadChatHref, threadHref } from "@/nebula/routes";
import { getApp, useApp, useSockets } from "@/nebula/store";
import { habitOf, placeFor } from "@/nebula/taskMemory";
import { useTaskMemory } from "@/nebula/useTaskMemory";
import { useLeadsAcross } from "@/nebula/useLeads";
import { useTasks } from "@/nebula/useTasks";
import { track } from "@/metrics/track";
import { Button } from "@/components/Button";
import { Empty, Unpaired } from "@/components/Empty";
import { Chats } from "@/components/Chats";
import { Chevron } from "@/components/icons/Chevron";
import { GoToButton } from "@/components/GoTo";
import { Mic, useDictation } from "@/components/Mic";
import { Press } from "@/components/Motion";
import { OfflineBar } from "@/components/OfflineBar";
import { Option, PickGroup, PickRow } from "@/components/PickRow";
import { Reaching } from "@/components/Reaching";
import { RowCard } from "@/components/RowCard";
import { Segmented } from "@/components/Segmented";
import { ProjectMark } from "@/components/ProjectMark";
import { TAB_BAR_HEIGHT } from "@/components/TabBar";
import { TabHeader } from "@/components/TabHeader";
import { TaskRow } from "@/components/TaskRow";
import { WeekLine } from "@/components/WeekLine";
import { withHeard } from "@/lib/dictation";
import { useMinute } from "@/lib/useMinute";
import { ToTop } from "@/lib/toTop";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { sameProps } from "@/lib/same";
import { C, LH, R, SECTION, SLOP, T, TAP } from "@/theme";

const NEEDS = 3;
const RECENT = 4;
type Row = "project" | "machine" | "where" | "agent";

/** What's been picked by hand for the words in the box. */
interface ByHand {
  where?: HomePick;
  /** The machine, for the project it was picked for. */
  host?: { id: string; project: string };
  fresh?: boolean;
  kind?: AgentKind;
}

const marks = (g: ProjectGroup) => g.locations.map((l) => ({ hostId: l.hostId, path: l.path }));

export default function Home() {
  const hosts = useApp((s) => s.hosts);
  const sockets = useSockets();
  const booted = useApp((s) => s.booted);
  const anyLoaded = useApp((a) => a.hosts.some((h) => a.live[h.id]?.world.loaded));
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  useEffect(() => {
    homeShowing(focused);
    return () => homeShowing(false);
  }, [focused]);

  const text = useHomeDraft();
  const chatting = useChatting();
  const [byHand, setByHand] = useState<ByHand>({});
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState<Row | null>(null);
  /** Send was tapped with the project still to pick: picking one sends it. */
  const [asked, setAsked] = useState(false);

  const machines = useMachines();
  const groups = useProjectGroups();
  const { memory } = useTaskMemory();
  const { at: assistant, home, statuses } = useAssistant();
  const projects = useMemo(() => homeProjects(groups, machines), [groups, machines]);
  const across = useLeadsAcross();
  const leads = useMemo(() => homeLeads(groups, across), [groups, across]);
  const answersOn = assistant?.hostId ?? home?.hostId;
  const reached = machines.find((m) => m.hostId === answersOn);
  const targets = useMemo(
    () => homeTargets(projects, { leads, assistant: !!assistant, away: reached && !reached.online ? reached.name : null, connecting: sockets[answersOn ?? ""] === "connecting" }),
    [projects, leads, assistant, reached?.online, reached?.name, answersOn, sockets],
  );
  const whole = machines.every((m) => m.world.loaded);
  const route = useMemo(() => homeRoute(text, targets, projects, chatting ? { to: "chat" } : (byHand.where ?? null), [], Date.now(), whole), [text, targets, projects, chatting, byHand.where, whole]);

  const key = route.to === "project" ? route.id : route.to === "nothing" && !chatting && byHand.where?.to === "project" ? byHand.where.id : null;
  const group = groups.find((g) => g.key === key);
  const habit = group && habitOf(memory, group);
  const place = group && (group.locations.find((l) => byHand.host?.project === group.key && l.hostId === byHand.host.id) ?? usualPlace(group));
  const kinds = useKinds(place);
  // Its machine's default until that's read, so never said as a guess.
  const kind = byHand.kind ?? kinds?.find((k) => k === habit?.run) ?? kinds?.[0] ?? null;
  const fresh = byHand.fresh ?? habit?.where !== "main";

  function usualPlace(g: ProjectGroup): Location {
    return placeFor(g, habitOf(memory, g), defaultHost(getApp()));
  }

  // Emptied, here or by New task starting it: the next words are guessed afresh.
  const had = useRef(false);
  const page = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    if (had.current && !text) {
      setByHand({});
      setEditing(false);
      setOpen(null);
    }
    had.current = !!text;
  }, [!text]);

  const type = (t: string) => {
    setHomeDraft(t);
    setAsked(false);
  };
  const clear = () => {
    type("");
    setByHand({});
    setEditing(false);
    setOpen(null);
  };

  function start(g: ProjectGroup, words: string) {
    const mine = g.key === group?.key && place;
    const h = habitOf(memory, g);
    const at = mine || usualPlace(g);
    haptic.press();
    layoutNext();
    homeOut.send({ text, where: g.name, how: { at, text: words, fresh: mine ? fresh : h?.where !== "main", kind: mine ? kind : null } });
    track("action", "home.send", { kind: "task" }, at.hostId);
    Keyboard.dismiss();
    clear();
  }

  const asks = route.to === "assistant" || (route.to === "list" && !!assistant && !targets.away);
  const chatOn = chatHost(machines, answersOn, defaultHost(getApp()));
  const goes = asks || (route.to === "chat" && !!chatOn) || route.to === "pick" || route.to === "open" || route.to === "projectLead" || (route.to === "project" && !!place?.online);
  function send() {
    if (!goes) return;
    if (route.to === "project" && group) return start(group, route.text);
    if (route.to === "chat" && chatOn) {
      haptic.press();
      layoutNext();
      homeOut.send({ text, where: "Chats", how: { chat: true, at: { hostId: chatOn.hostId, hostName: chatOn.name }, text: text.trim() }, open: true });
      track("action", "home.send", { kind: "chat" }, chatOn.hostId);
      Keyboard.dismiss();
      clear();
      return setChatting(false);
    }
    if (route.to === "pick") {
      haptic.tap();
      Keyboard.dismiss();
      return setAsked(true);
    }
    if (route.to === "projectLead") {
      const [hostId, id] = route.agentId.split("/");
      const agent = machines.find((m) => m.hostId === hostId)?.world.agents[id];
      if (!agent) return;
      haptic.press();
      if (!route.open) {
        leadDeliver(hostId, agent)(route.text);
        track("action", "home.send", { kind: "question" }, hostId);
      }
      Keyboard.dismiss();
      clear();
      return router.push(leadChatHref(leads.find((l) => l.agentId === route.agentId)!.id, route.agentId));
    }
    if (asks && assistant) {
      haptic.press();
      leadDeliver(assistant.hostId, assistant.agent)(route.to === "list" ? listAsk(text) : text.trim());
      track("action", "home.send", { kind: route.to === "list" ? "list" : "question" }, assistant.hostId);
      Keyboard.dismiss();
      clear();
    }
    router.navigate("/chat");
  }

  const choose = (g: ProjectGroup) => {
    if (asked) return start(g, text.trim());
    haptic.tap();
    setByHand((b) => ({ ...b, where: { to: "project", id: g.key } }));
  };
  const dictateOn = place?.online ? place.hostId : machines.find((m) => m.online)?.hostId;
  const dictation = useDictation(dictateOn);

  if (booted && !hosts.length)
    return (
      <View style={{ flex: 1, paddingTop: insets.top }}>
        <Empty glyph="machine" title="Pair a machine" body="Run `observatory pair` where your agents run." action="Pair" onAction={() => router.push("/pair")} />
      </View>
    );
  if (hosts.length && hosts.every((h) => sockets[h.id] === "revoked"))
    return (
      <View style={{ flex: 1, paddingTop: insets.top }}>
        <Unpaired />
      </View>
    );

  const goesTo = !chatting && group && place?.online ? group.name : null;
  const line = (() => {
    if (chatting) return chatOn ? `In no project${hosts.length > 1 ? ` · ${chatOn.name}` : ""}` : "A chat can start once a machine is reached";
    if (group && place) {
      if (!place.online) return `${place.hostName} can't be reached, so nothing can start in ${group.name} there now`;
      return [group.name, hosts.length > 1 ? place.hostName : null, fresh ? "new worktree" : "main checkout", kind ? KIND_LABEL[kind] : "your default agent"].filter(Boolean).join(" · ");
    }
    switch (route.to) {
      case "nothing":
        return "Say it, and it finds the project";
      case "pick":
        return asked ? "Pick one to start it" : "Not sure which project this is for";
      case "list":
        return asks ? `${route.count} things: asks the assistant to start each` : "A list needs the assistant. Pick a project to start it as one task";
      case "empty":
        // None known yet is not none.
        if (!machines.every((m) => m.world.loaded)) return machines.some((m) => m.online) ? "Finding your projects…" : "Your projects show once a machine answers";
        return "Add a project to start tasks in";
      case "assistant":
        return "Asks the assistant, in Chat";
      case "projectLead":
        return route.open ? petLine(route, targets) : `Asks ${route.name}'s lead, in its chat`;
      case "nobody":
        if (route.quiet) return route.line;
        return Object.values(statuses).some(Boolean) ? "The assistant is off. Chat turns it on, or pick a project" : "There's no assistant to ask. Pick a project to start it as a task";
      default:
        return route.to === "project" || route.to === "chat" ? "" : petLine(route, targets);
    }
  })();
  const toggle = (r: Row) => setOpen((o) => (o === r ? null : r));
  const label = chatting ? "Send" : asks || (route.to === "projectLead" && !route.open) ? "Ask" : route.to === "open" || route.to === "projectLead" ? "Open" : "Start";

  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <OfflineBar said={!anyLoaded} />
      <ToTop list={page} />
      <ScrollView ref={page} contentContainerStyle={[styles.wrap, { paddingBottom: TAB_BAR_HEIGHT + insets.bottom + 24 }]} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <TabHeader title="Home" right={<GoToButton from="home" />} />
        <Segmented
          value={chatting ? "chat" : "task"}
          options={[
            { id: "task", label: "Task" },
            { id: "chat", label: "Chat" },
          ]}
          onChange={(v) => {
            layoutNext();
            setChatting(v === "chat");
            setAsked(false);
            setEditing(false);
            setOpen(null);
          }}
        />
        <View style={styles.box}>
          <TextInput
            value={text}
            onChangeText={type}
            placeholder={chatting ? "What's on your mind?" : "What needs doing?"}
            placeholderTextColor={C.faint}
            multiline
            style={styles.input}
            accessibilityLabel={chatting ? "What's on your mind?" : "What needs doing?"}
            // A keyboard on the web preview or an iPad: ↵ sends, ⇧↵ is a new line.
            onKeyPress={(e) => {
              const k = e.nativeEvent as { key: string; shiftKey?: boolean };
              if (Platform.OS !== "web" || k.key !== "Enter" || k.shiftKey) return;
              e.preventDefault();
              send();
            }}
          />
          <View style={styles.foot}>
            {dictation && dictateOn ? <Mic hostId={dictateOn} size={36} onText={(heard) => type(withHeard(text, heard))} /> : null}
            <View style={{ flex: 1 }} />
            <Button small label={label} onPress={send} disabled={!goes} />
          </View>
        </View>

        <Pressable
          disabled={chatting}
          onPress={() => {
            haptic.tap();
            layoutNext();
            setEditing((e) => !e);
            setOpen(editing ? null : "project");
          }}
          hitSlop={SLOP}
          style={({ pressed }) => [styles.line, chatting ? null : styles.dest, pressed && { opacity: 0.6 }]}
          accessibilityRole={chatting ? "text" : "button"}
          accessibilityState={chatting ? undefined : { expanded: editing }}
          accessibilityLabel={chatting ? line : `${line}. Change where it goes`}
        >
          {group ? <ProjectMark name={group.name} places={marks(group)} size={goesTo ? 26 : 18} /> : null}
          <View style={{ flex: 1 }} accessibilityLiveRegion="polite">
            {goesTo ? (
              <Text style={styles.destName} numberOfLines={2}>
                {goesTo}
              </Text>
            ) : null}
            <Text style={styles.lineText}>{goesTo ? line.slice(goesTo.length + 3) : line}</Text>
          </View>
          {chatting ? null : (
            <>
              <Text style={styles.change}>{editing ? "Done" : goesTo ? "Change" : "Choose"}</Text>
              <Chevron open={editing} color={C.accent} />
            </>
          )}
        </Pressable>
        {route.to === "project" && route.because.length ? <Text style={styles.because}>Picked from {route.because.map((w) => `“${w}”`).join(", ")}</Text> : null}

        {route.to === "pick" && !editing ? (
          <View style={styles.chips} accessibilityLabel="Which project is it for?">
            {route.options.map((o) => {
              const g = groups.find((x) => x.key === o.id);
              return g ? (
                <Press key={o.id} onPress={() => choose(g)} accessibilityRole="button" accessibilityLabel={asked ? `Start in ${o.name}` : o.name} style={[styles.chip, asked && { borderColor: C.accent }]}>
                  <ProjectMark name={g.name} places={marks(g)} size={18} />
                  <Text style={styles.chipText} numberOfLines={1}>
                    {o.name}
                  </Text>
                </Press>
              ) : null;
            })}
          </View>
        ) : null}

        {editing ? (
          <PickGroup>
            <PickRow first label="Goes to" value={byHand.where?.to === "assistant" ? "The assistant" : (group?.name ?? "Any project")} open={open === "project"} onPress={() => toggle("project")}>
              <Option label="Guess from what I write" on={!byHand.where} onPress={() => (setByHand({}), setOpen(null))} />
              {assistant ? <Option label="Ask the assistant" on={byHand.where?.to === "assistant"} onPress={() => (setByHand({ where: { to: "assistant" } }), setOpen(null))} /> : null}
              {byName(groups.filter((g) => projects.some((p) => p.id === g.key))).map((g) => (
                <Option
                  key={g.key}
                  label={g.name}
                  icon={<ProjectMark name={g.name} places={marks(g)} size={24} />}
                  detail={g.locations.map((l) => l.hostName).join(" · ")}
                  on={g.key === group?.key}
                  onPress={() => (setByHand({ where: { to: "project", id: g.key } }), setOpen(null))}
                />
              ))}
            </PickRow>
            {group && place ? (
              <>
                {group.locations.length > 1 ? (
                  <PickRow label="Run on" value={place.hostName} open={open === "machine"} onPress={() => toggle("machine")}>
                    {group.locations.map((l) => (
                      <Option key={l.hostId} label={l.hostName} detail={l.online ? l.path : "Not reached now"} disabled={!l.online} on={l.hostId === place.hostId} onPress={() => (setByHand((b) => ({ ...b, host: { id: l.hostId, project: group.key }, kind: undefined })), setOpen(null))} />
                    ))}
                  </PickRow>
                ) : null}
                <PickRow label="Where" value={fresh ? "New worktree" : "Main checkout"} open={open === "where"} onPress={() => toggle("where")}>
                  <Option label="New worktree" detail="A copy on a branch of its own" on={fresh} onPress={() => (setByHand((b) => ({ ...b, fresh: true })), setOpen(null))} />
                  <Option label="Main checkout" detail="The project as it is there now" on={!fresh} onPress={() => (setByHand((b) => ({ ...b, fresh: false })), setOpen(null))} />
                </PickRow>
                <PickRow label="Agent" value={kind ? KIND_LABEL[kind] : "Your default agent"} open={open === "agent"} onPress={kinds ? () => toggle("agent") : undefined}>
                  {(kinds ?? []).map((k) => (
                    <Option key={k} label={KIND_LABEL[k]} on={k === kind} onPress={() => (setByHand((b) => ({ ...b, kind: k })), setOpen(null))} />
                  ))}
                </PickRow>
              </>
            ) : null}
          </PickGroup>
        ) : null}
        {editing && group && place && text.trim() ? (
          <Pressable
            onPress={() => router.push({ pathname: "/new", params: { project: place.projectId, host: place.hostId, task: route.to === "project" ? route.text : text, home: "1" } })}
            hitSlop={SLOP}
            style={({ pressed }) => pressed && { opacity: 0.5 }}
            accessibilityRole="button"
          >
            <Text style={styles.link}>More options: photos, branch, terminal</Text>
          </Pressable>
        ) : null}

        <Sent />
        {chatting ? (
          <Chats machines={machines} />
        ) : (
          <>
            <WeekLine on={focused} />
            <Below hosts={hosts.length} groups={groups} />
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** The agents Settings › Agents has on at `at`, its default first; null until read. */
function useKinds(at: Location | undefined): AgentKind[] | null {
  const [by, setBy] = useState<Record<string, AgentKind[]>>({});
  const id = at?.hostId;
  const online = !!at?.online;
  useEffect(() => {
    if (!id || !online || by[id]) return;
    void conn(id)
      .invoke<Record<string, unknown>>("read_settings")
      .then(
        (s) => setBy((m) => ({ ...m, [id]: kindsOffered(s ?? {}) })),
        () => {},
      );
  }, [id, online, by]);
  return (id && by[id]) || null;
}

/** What's been sent from here, newest first, until you put it away. */
function Sent() {
  const out = useHomeOut();
  if (!out.length) return null;
  return (
    <View style={{ gap: 8 }}>
      {out.map((o) => (
        <SentRow key={o.id} o={o} />
      ))}
    </View>
  );
}

function SentRow({ o }: { o: Out<HomeHow> }) {
  const words = o.how.chat && o.state === "starting" ? "Starting the chat…" : {
    held: `Starting in ${o.where}…`,
    starting: `Starting in ${o.where}…`,
    started: `Started in ${o.where}`,
    failed: o.maybe ? `May have started in ${o.where}. ${o.note}` : `Didn't start in ${o.where}: ${o.note}`,
  }[o.state];
  const act = (label: string, run: () => void) => (
    <Pressable
      onPress={() => {
        haptic.tap();
        layoutNext();
        run();
      }}
      style={({ pressed }) => [styles.act, pressed && { opacity: 0.6 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text style={styles.actText}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={styles.out}>
      <View style={{ flex: 1 }} accessibilityLiveRegion="polite">
        <Text style={styles.outText} numberOfLines={1}>
          {o.text.trim()}
        </Text>
        <Text style={[styles.outNote, o.state === "failed" && { color: C.error }]}>{words}</Text>
      </View>
      {o.state === "held" ? act("Undo", () => undoHome(o.id)) : null}
      {o.state === "failed" ? act("Edit", () => undoHome(o.id)) : null}
      {o.state === "started" && o.thread
        ? act("Open", () => {
            homeOut.dismiss(o.id);
            router.push(threadHref(o.how.at.hostId, o.thread!));
          })
        : null}
      {o.state === "started" || o.maybe ? act("Hide", () => homeOut.dismiss(o.id)) : null}
    </View>
  );
}

interface HomeRowProps {
  task: Task;
  now: number;
  /** Its project's, for the icon. */
  name?: string;
  places?: ReturnType<typeof marks>;
  machine?: string;
  waiting: ComponentProps<typeof TaskRow>["parts"]["waiting"];
  first: boolean;
  last: boolean;
}

const HomeRow = memo(function HomeRow({ task, now, name, places, machine, waiting, first, last }: HomeRowProps) {
  const reply = useLastReply(task.key);
  return (
    <RowCard first={first} last={last} inset={46}>
      <TaskRow
        task={task}
        now={now}
        mark={name && places ? <ProjectMark name={name} places={places} size={22} /> : undefined}
        machine={machine}
        parts={{ live: null, waiting, reply }}
        onPress={() => {
          haptic.tap();
          router.push(threadHref(task.hostId, task.agent.id));
        }}
      />
    </RowCard>
  );
}, sameProps);

/** What needs you, and the threads that moved last. On its own: a letter
 *  typed in the box above draws none of it. */
const Below = memo(function Below({ hosts, groups }: { hosts: number; groups: ProjectGroup[] }) {
  const focused = useIsFocused();
  const now = useMinute(focused);
  const tasks = useTasks(now);
  const asks = tasks.by.ready.filter((t) => t.why !== "unread");
  const needs = asks.slice(0, NEEDS);
  const recent = [...tasks.all]
    .filter((t) => !needs.includes(t))
    .sort((a, b) => b.since - a.since)
    .slice(0, RECENT);
  const list = (title: string, rows: Task[], count?: number) =>
    rows.length ? (
      <View>
        <Pressable
          disabled={!count}
          onPress={() => (haptic.tap(), router.navigate("/decisions"))}
          hitSlop={SLOP}
          style={({ pressed }) => [styles.headRow, pressed && { opacity: 0.6 }]}
          accessibilityRole={count ? "button" : "header"}
          accessibilityLabel={count ? `${threadsToAnswer(count)}. Open Decisions` : title}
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
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 16, gap: 12 },
  box: { backgroundColor: C.panel, borderRadius: R.card, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  input: { color: C.text, fontSize: T.title, lineHeight: 24, padding: 14, paddingBottom: 6, minHeight: 104, maxHeight: 260, textAlignVertical: "top" },
  foot: { flexDirection: "row", alignItems: "center", padding: 8 },
  line: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4, minHeight: TAP },
  dest: { gap: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: C.panel, borderRadius: R.card, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  destName: { color: C.text, fontSize: T.label, fontWeight: "700" },
  change: { color: C.accent, fontSize: T.label, fontWeight: "600" },
  lineText: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  because: { color: C.faint, fontSize: T.note, paddingHorizontal: 4, marginTop: -8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: TAP, maxWidth: "100%", paddingHorizontal: 14, borderRadius: R.pill, borderWidth: 1, borderColor: C.line, backgroundColor: C.raised },
  chipText: { color: C.text, fontSize: T.label, fontWeight: "600", flexShrink: 1 },
  link: { color: C.accent, fontSize: T.small, paddingHorizontal: 4 },
  out: { flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 14, paddingRight: 6, paddingVertical: 8, borderRadius: R.card, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  outText: { color: C.text, fontSize: T.label },
  outNote: { color: C.muted, fontSize: T.note, lineHeight: LH.note },
  act: { minHeight: TAP, justifyContent: "center", paddingHorizontal: 10 },
  actText: { color: C.accent, fontSize: T.label, fontWeight: "600" },
  below: { gap: 20, marginTop: 8, marginHorizontal: -16 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 20, paddingBottom: 8 },
  head: { ...SECTION, flex: 1 },
  headCount: { color: C.muted, fontSize: T.note },
});
