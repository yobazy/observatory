// Home (S172, S205), the first tab: one box for everything. What you say is
// matched with each project's name and threads (homeGuess.ts), and the line
// over the box says where it goes before you send it: a task to its project,
// a question or a list to the assistant, thinking out loud to a chat of its
// own. A model or an effort in the words is what it starts on (saidStart.ts),
// and the pill says so. A tap on either changes it. When it isn't clear you
// pick from the likeliest few. Send holds a task a few seconds for Undo, then
// starts it (homeDesk.ts). The box sits at the foot, under your thumb; above
// it, the assistant, what needs you, and what moved last.
import { type ComponentRef, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KIND_LABEL } from "@shared/nebula/harnesses";
import { petLine } from "@shared/nebula/cornerPet";
import { askedAbout, homeRoute, type HomePick } from "@shared/nebula/homeRoute";
import { saidStart } from "@shared/nebula/saidStart";
import type { AgentKind } from "@shared/nebula/types";
import { useAssistant } from "@/nebula/assistant";
import { defaultHost, useMachines, useProjectGroups } from "@/nebula/fleet";
import { chatHost } from "@/nebula/chatPlace";
import { homeLeads, homeProjects, homeTargets, listAsk } from "@/nebula/homeGuess";
import { homeOut, homeShowing, setChatting, setHomeDraft, useChatting, useHomeDraft } from "@/nebula/homeDesk";
import { leadDeliver } from "@/nebula/leadOutbox";
import { useAgents } from "@/nebula/models";
import type { Location, ProjectGroup } from "@/nebula/projectGroups";
import { leadChatHref } from "@/nebula/routes";
import { asksFor, onWords, startOn, type Hand } from "@shared/nebula/startOn";
import { getApp, useApp, useSockets } from "@/nebula/store";
import { habitOf, placeFor } from "@/nebula/taskMemory";
import { useTaskMemory } from "@/nebula/useTaskMemory";
import { useLeadsAcross } from "@/nebula/useLeads";
import { track } from "@/metrics/track";
import { Empty, Unpaired } from "@/components/Empty";
import { Chevron } from "@/components/icons/Chevron";
import { Glyph } from "@/components/icons";
import { useGoTo } from "@/components/GoTo";
import { HomeBelow } from "@/components/HomeBelow";
import { HomeNotes } from "@/components/HomeTop";
import { HomeSent } from "@/components/HomeSent";
import { HomeWhere, marks } from "@/components/HomeWhere";
import { Mic, useDictation } from "@/components/Mic";
import { Press } from "@/components/Motion";
import { OfflineBar } from "@/components/OfflineBar";
import { ProjectMark } from "@/components/ProjectMark";
import { RoundButton } from "@/components/ReplyField";
import { StartOnPill, StartOnSheet } from "@/components/StartOnSheet";
import { TabPage, UNDER_BAR } from "@/components/TabPage";
import { WeekLine } from "@/components/WeekLine";
import { Glass } from "@/components/Glass";
import { useFoot } from "@/nebula/footRoom";
import { alpha } from "@/lib/colors";
import { withHeard } from "@/lib/dictation";
import { useKeyboardUp } from "@/lib/keyboard";
import { asTab } from "@/lib/tabs";
import { ToTop } from "@/lib/toTop";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { C, LH, R, T, TAP } from "@/theme";

const NONE = [] as const;

/** What's been picked by hand for the words in the box. */
interface ByHand {
  where?: HomePick;
  /** The machine, for the project it was picked for. */
  host?: { id: string; project: string };
  fresh?: boolean;
  /** The agent, model and effort. */
  on?: Hand;
}

export default asTab("index", Home);

function Home() {
  const hosts = useApp((s) => s.hosts);
  const sockets = useSockets();
  const booted = useApp((s) => s.booted);
  const anyLoaded = useApp((a) => a.hosts.some((h) => a.live[h.id]?.world.loaded));
  const insets = useSafeAreaInsets();
  // iOS's tab bar is part of it; ours, on the web, sits under the page. The keyboard covers both.
  const foot = useKeyboardUp(true) || Platform.OS !== "ios" ? 0 : insets.bottom;
  /** How tall the box and what's round it are. */
  const [dock, setDock] = useState(180);
  const onFoot = useFoot();
  /** The mic is on, or its words are on their way. */
  const [hearing, setHearing] = useState(false);
  const [writing, setWriting] = useState(false);
  const focused = useIsFocused();
  useEffect(() => {
    homeShowing(focused);
    return () => homeShowing(false);
  }, [focused]);

  const text = useHomeDraft();
  const chatting = useChatting();
  const [byHand, setByHand] = useState<ByHand>({});
  const [sheet, setSheet] = useState<"where" | "on" | null>(null);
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
  const chatOn = chatHost(machines, answersOn, defaultHost(getApp()));

  const key = route.to === "project" ? route.id : route.to === "nothing" && !chatting && byHand.where?.to === "project" ? byHand.where.id : null;
  const group = groups.find((g) => g.key === key);
  const habit = group && habitOf(memory, group);
  const place = group && (group.locations.find((l) => byHand.host?.project === group.key && l.hostId === byHand.host.id) ?? usualPlace(group));
  const chat = chatting || route.to === "chat";
  // With nowhere to go yet, the machine it would most likely be on says what there is.
  const onHost = chat ? chatOn?.hostId : (place?.hostId ?? defaultHost(getApp()) ?? undefined);
  const agents = useAgents(onHost, focused && machines.some((m) => m.hostId === onHost && m.online));
  const hand = byHand.on ?? {};
  const said = useMemo(() => saidStart(text, agents.codex, agents.models("claude")), [text, agents]);
  const on = useMemo(() => startOn({ hand, said, kinds: agents.kinds, usual: chat ? undefined : habit?.run, settings: agents.settings, models: agents.models }), [byHand.on, said, agents, chat, habit?.run]);
  const words = onWords(on, on.kind ? agents.models(on.kind) : []);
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
      setChatting(false);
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
    setChatting(false);
  };

  function start(g: ProjectGroup, task: string) {
    const mine = g.key === group?.key && place;
    const h = habitOf(memory, g);
    const at = mine || usualPlace(g);
    haptic.press();
    layoutNext();
    // Another project than was shown: its own agent and place, unless you
    // asked for one. Then it's all that was shown, whatever its Settings say.
    const asked = asksFor(hand, said);
    const usual = h?.run && h.run !== "terminal" ? (h.run as AgentKind) : null;
    const start = mine
      ? { fresh, kind: on.kind, picked: on.picked, on: on.kind ? words : undefined }
      : { fresh: h?.where !== "main", ...(!asked ? { kind: usual } : on.missing ? { kind: on.missing, picked: { model: said?.model, effort: said?.effort } } : { kind: on.kind, picked: on.launch, on: on.kind ? words : undefined }) };
    homeOut.send({ text, where: g.name, how: { at, text: task, ...start } });
    track("action", "home.send", { kind: "task" }, at.hostId);
    Keyboard.dismiss();
    clear();
  }

  const asks = route.to === "assistant" || (route.to === "list" && !!assistant && !targets.away);
  const goes = asks || (route.to === "chat" && !!chatOn) || route.to === "pick" || route.to === "open" || route.to === "projectLead" || (route.to === "project" && !!place);
  function startChat() {
    if (!chatOn) return;
    haptic.press();
    layoutNext();
    homeOut.send({ text, where: "Chats", how: { chat: true, at: { hostId: chatOn.hostId, hostName: chatOn.name }, text: text.trim(), kind: on.kind, picked: on.picked, on: on.kind ? words : undefined }, open: true });
    track("action", "home.send", { kind: "chat" }, chatOn.hostId);
    Keyboard.dismiss();
    clear();
  }
  function send() {
    if (!goes) return;
    if (route.to === "project" && group) return start(group, route.text);
    if (route.to === "chat") return startChat();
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
    layoutNext();
    setByHand((b) => ({ ...b, where: { to: "project", id: g.key } }));
  };
  const chooseChat = () => {
    if (asked) return startChat();
    haptic.tap();
    layoutNext();
    setChatting(true);
  };
  const dictateOn = place?.online ? place.hostId : machines.find((m) => m.online)?.hostId;
  const dictation = useDictation(dictateOn);

  const go = useGoTo("home");

  if (booted && !hosts.length)
    return (
      <TabPage title="Home" tools={NONE}>
        <Empty glyph="machine" title="Pair a machine" body="Run `observatory pair` where your agents run." action="Pair" onAction={() => router.push("/pair")} />
      </TabPage>
    );
  if (hosts.length && hosts.every((h) => sockets[h.id] === "revoked"))
    return (
      <TabPage title="Home" tools={NONE}>
        <Unpaired />
      </TabPage>
    );

  const line = (() => {
    if (chat) return chatOn ? `A chat, in no project${hosts.length > 1 ? ` · ${chatOn.name}` : ""}` : "A chat can start once a machine is reached";
    if (group && place) {
      if (!place.online) return `${place.hostName} is away: it starts once it's back`;
      return [hosts.length > 1 ? place.hostName : null, fresh ? "new worktree" : "main checkout"].filter(Boolean).join(" · ");
    }
    switch (route.to) {
      case "nothing":
        return "Goes where your words say";
      case "pick":
        return asked ? "Pick one to start it" : "Not sure which project this is for";
      case "list":
        return asks ? `${route.count} things: asks the assistant to start each` : "A list needs the assistant. Pick a project to start it as one task";
      case "empty":
        // None known yet is not none.
        if (!machines.every((m) => m.world.loaded)) return machines.some((m) => m.online) ? "Finding your projects…" : "Your projects show once a machine answers";
        return "Add a project to start tasks in";
      case "assistant":
        return "Asks the assistant";
      case "projectLead":
        return route.open ? petLine(route, targets) : `Asks ${route.name}'s lead, in its chat`;
      case "nobody":
        if (route.quiet) return route.line;
        return Object.values(statuses).some(Boolean) ? "The assistant is off. Turn it on above, or start a chat" : "There's no assistant to ask. Start a chat, or pick a project";
      default:
        return route.to === "project" ? "" : petLine(route, targets);
    }
  })();
  const label = chat ? "Start the chat" : asks || (route.to === "projectLead" && !route.open) ? "Ask" : route.to === "open" || route.to === "projectLead" ? "Open" : "Start";
  // Those that go to a thread there already is start on nothing.
  const starts = !asks && route.to !== "open" && route.to !== "projectLead" && route.to !== "nobody";
  const note = starts && on.missing ? `${KIND_LABEL[on.missing]} isn't on there, so it starts on ${words}` : null;
  const because = route.to === "project" && route.because.length ? `From ${route.because.map((w) => `“${w}”`).join(", ")}` : null;
  const chips = (route.to === "pick" ? route.options : askedAbout(text, route, projects, byHand.where)).flatMap((o) => groups.find((g) => g.key === o.id) ?? []);
  const more = () => {
    haptic.tap();
    const params = { ...(place ? { project: place.projectId, host: place.hostId } : {}), ...(text.trim() ? { task: route.to === "project" ? route.text : text, home: "1" } : {}), ...(hand.kind || hand.model ? { kind: hand.kind ?? hand.model!.kind } : {}), ...(hand.model?.model ? { model: hand.model.model } : {}), ...(hand.model?.effort ? { effort: hand.model.effort } : {}) };
    router.push({ pathname: "/new", params });
  };

  // Nothing in it and the keyboard down, it's one line, and the list has the room.
  // The mic stays where it is while it's on: moved, it would stop.
  const calm = useRef(true);
  if (!hearing) calm.current = !text && !writing && !note && !chatting && !byHand.where && !byHand.on;
  const rest = calm.current;
  const plus = (
    <Press onPress={more} hitSlop={4} accessibilityRole="button" accessibilityLabel="More options: photos, branch, terminal" style={styles.plus}>
      <Glyph id="plus" color={C.text} size={16} />
    </Press>
  );
  const mic = dictation && dictateOn ? <Mic hostId={dictateOn} size={40} onBusy={setHearing} onText={(heard) => type(withHeard(text, heard))} /> : null;

  return (
    <TabPage title="Home" tools={[go.tool]}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      {/* The list goes on under the box and the tab bar, and ends over them. */}
      <View style={{ flex: 1 }}>
      <ScrollView ref={page} style={{ flex: 1 }} contentContainerStyle={[styles.wrap, { paddingBottom: dock + DIM }]} scrollIndicatorInsets={{ bottom: dock }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" {...UNDER_BAR}>
        <OfflineBar card said={!anyLoaded} />
        <HomeNotes />
        <WeekLine on={focused} />
        <HomeBelow hosts={hosts.length} groups={groups} />
      </ScrollView>

      <ToTop list={page} />
      <View style={[styles.dock, { paddingBottom: 8 + foot }]} pointerEvents="box-none" onLayout={(e) => (setDock(Math.round(e.nativeEvent.layout.height)), onFoot(e))}>
        <View style={styles.fade} pointerEvents="none" />
        <View style={styles.dim} pointerEvents="none" />
        <HomeSent />
        {chips.length || (route.to === "nobody" && !route.quiet) ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.chipsOut} contentContainerStyle={styles.chips} accessibilityLabel="Which project is it for?">
            {chips.map((g) => (
              <Chip key={g.key} label={g.name} a11y={asked ? `Start in ${g.name}` : route.to === "pick" ? g.name : `Ask in ${g.name}`} asked={asked} onPress={() => choose(g)}>
                <ProjectMark name={g.name} places={marks(g)} size={18} />
              </Chip>
            ))}
            {chatOn ? (
              <Chip label="Just chat" a11y="Just chat, in no project" asked={asked} onPress={chooseChat}>
                <Glyph id="bubble" color={C.muted} size={16} />
              </Chip>
            ) : null}
          </ScrollView>
        ) : null}
        <Glass style={styles.box}>
          {rest ? null : <Pressable
            onPress={() => (haptic.tap(), Keyboard.dismiss(), setSheet("where"))}
            hitSlop={{ top: 6, bottom: 4 }}
            style={({ pressed }) => [styles.dest, pressed && { opacity: 0.6 }]}
            accessibilityRole="button"
            accessibilityLabel={`${group ? `${group.name}, ` : ""}${line}. Change where it goes`}
          >
            {group && !chat ? <ProjectMark name={group.name} places={marks(group)} size={18} /> : null}
            <Text style={styles.line} numberOfLines={2} accessibilityLiveRegion="polite">
              {group && !chat && place?.online ? <Text style={styles.destName}>{group.name}</Text> : null}
              {group && !chat && place?.online ? `  ${line}` : line}
            </Text>
            <Chevron color={C.muted} />
          </Pressable>}
          <View style={rest && styles.resting}>
          {rest ? plus : null}
          <TextInput
            selectionColor={C.accent}
            value={text}
            onChangeText={type}
            placeholder="A task, a question, a thought…"
            placeholderTextColor={C.faint}
            multiline
            onFocus={() => (layoutNext(), setWriting(true))}
            onBlur={() => (layoutNext(), setWriting(false))}
            style={[styles.input, rest && styles.atRest]}
            accessibilityLabel="A task, a question, a thought"
            // A keyboard on the web preview or an iPad: ↵ sends, ⇧↵ is a new line.
            onKeyPress={(e) => {
              const k = e.nativeEvent as { key: string; shiftKey?: boolean };
              if (Platform.OS !== "web" || k.key !== "Enter" || k.shiftKey) return;
              e.preventDefault();
              send();
            }}
          />
          {rest ? mic : null}
          </View>
          {note || because ? <Text style={[styles.because, note && { color: C.amber }]}>{note ?? because}</Text> : null}
          {rest ? null : <View style={styles.foot}>
            {plus}
            <View style={styles.pillAt}>{starts ? <StartOnPill on={on} models={on.kind ? agents.models(on.kind) : []} onPress={() => (Keyboard.dismiss(), setSheet("on"))} /> : null}</View>
            {mic}
            <RoundButton label={label} onPress={send} disabled={!goes || hearing} />
          </View>}
        </Glass>
      </View>
      </View>

      <HomeWhere
        open={sheet === "where"}
        onClose={() => setSheet(null)}
        projects={groups.filter((g) => projects.some((p) => p.id === g.key))}
        group={chat ? undefined : group}
        place={place}
        fresh={fresh}
        picked={chatting ? "chat" : byHand.where?.to === "assistant" ? "assistant" : byHand.where ? "project" : null}
        assistant={!!assistant}
        chat={!!chatOn}
        onPick={(to) => {
          setAsked(false);
          setChatting(to === "chat");
          const where: HomePick | undefined = to === "assistant" ? { to: "assistant" } : to && to !== "chat" ? { to: "project", id: to.project } : undefined;
          setByHand((b) => ({ on: b.on, where }));
        }}
        onMachine={(id) => group && setByHand((b) => ({ ...b, host: { id, project: group.key } }))}
        onFresh={(f) => setByHand((b) => ({ ...b, fresh: f }))}
      />
      <StartOnSheet open={sheet === "on"} onClose={() => setSheet(null)} on={on} models={agents.models} kinds={agents.kinds} hand={hand} onHand={(h) => setByHand((b) => ({ ...b, on: h }))} />
    </KeyboardAvoidingView>
    {go.sheet}
    </TabPage>
  );
}

function Chip({ label, a11y, asked, onPress, children }: { label: string; a11y: string; asked: boolean; onPress(): void; children: ReactNode }) {
  return (
    <Press onPress={onPress} accessibilityRole="button" accessibilityLabel={a11y} style={[styles.chip, asked && { borderColor: C.accent }]}>
      {children}
      <Text style={styles.chipText} numberOfLines={1}>
        {label}
      </Text>
    </Press>
  );
}

/** Over the box, the list fades out this far. */
const DIM = 36;

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 16, gap: 14 },
  dock: { paddingHorizontal: 12, paddingTop: 8, gap: 8, position: "absolute", left: 0, right: 0, bottom: 0 },
  // The list is gone by the time it's under them: no words show between them.
  dim: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: alpha(C.night, 0.95) },
  fade: { position: "absolute", top: -DIM, left: 0, right: 0, height: DIM, experimental_backgroundImage: `linear-gradient(to bottom, ${alpha(C.night, 0)}, ${alpha(C.night, 0.95)})` },
  box: { borderRadius: 22, overflow: "hidden" },
  dest: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36, paddingHorizontal: 14, paddingTop: 8 },
  destName: { color: C.text, fontWeight: "700" },
  line: { flex: 1, color: C.muted, fontSize: T.small, lineHeight: LH.small },
  input: { color: C.text, fontSize: T.title, lineHeight: 24, paddingHorizontal: 14, paddingTop: 6, paddingBottom: 6, minHeight: TAP, maxHeight: 168, textAlignVertical: "top" },
  resting: { flexDirection: "row", alignItems: "center", paddingLeft: 8, paddingRight: 8, paddingVertical: 6 },
  atRest: { flex: 1, paddingHorizontal: 10, paddingTop: 10, paddingBottom: 10 },
  because: { color: C.faint, fontSize: T.note, lineHeight: LH.note, paddingHorizontal: 14 },
  foot: { flexDirection: "row", alignItems: "center", gap: 8, padding: 8 },
  plus: { width: 40, height: 40, borderRadius: R.pill, backgroundColor: C.raised, alignItems: "center", justifyContent: "center" },
  pillAt: { flex: 1, flexDirection: "row" },
  chipsOut: { marginHorizontal: -12, flexGrow: 0 },
  chips: { gap: 8, paddingHorizontal: 12 },
  chip: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: TAP, maxWidth: 240, paddingHorizontal: 14, borderRadius: R.pill, borderWidth: 1, borderColor: C.line, backgroundColor: C.raised },
  chipText: { color: C.text, fontSize: T.label, fontWeight: "600", flexShrink: 1 },
});
