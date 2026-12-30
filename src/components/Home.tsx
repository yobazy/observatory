// Home (S172): one box to say what needs doing, whichever project it's for.
// The line under it says where the words will go before you send them, each
// part a menu to change it (homeRoute.ts guesses the project). ↵ starts it
// after a few seconds with Undo (homeOut.ts); ⌘↵ starts it now and opens it.
// It greets each launch of the app; picking a thread anywhere leaves it.
// Words to think out loud with start a chat, in no project; a model or an
// effort in the words is what it starts on (startOn.ts).
import { Continuity } from "./Continuity";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { byName } from "../nebula/byName";
import type { Waiting } from "../nebula/decisions";
import type { Item } from "../nebula/itemsNow";
import { useAskedLine } from "./askedLine";
import { defaultKind, enabledKinds } from "../nebula/actions";
import { useCards } from "../nebula/cards";
import { readSettings } from "../nebula/client";
import { petLine, type CodexModel } from "../nebula/cornerPet";
import { codexModels, petSend } from "../nebula/cornerPetSend";
import { pasteList } from "../nebula/dispatch";
import { homeAgent, type GeminiStart } from "../nebula/gemini";
import { settingsThere } from "../nebula/harnesses";
import { setChatting, startChat, useChatting } from "../nebula/chatsStart";
import { MOST_HELD } from "../nebula/heldAsks";
import { holdAsk, useHeldAsks } from "../nebula/heldAsksSend";
import { homeLeft, homeOut, homeProjects, setHomeDraft, undoHome, useHomeDraft } from "../nebula/homeDesk";
import { askedAbout, homeRoute, type HomePick, type HomeRoute } from "../nebula/homeRoute";
import { itemsHolding, oneEach, useItemFacts } from "../nebula/itemsNow";
import { retryHub } from "../nebula/hubs";
import { openThread } from "../nebula/miniBoardBridge";
import { assistantAgent, openAssistant, quickTargets, topLeadAgent, type QuickApp } from "../nebula/quickEntryBridge";
import { recentThreads } from "../nebula/recentThreads";
import { modalOpen } from "../nebula/reducedMotion";
import { repoKey } from "../nebula/remote";
import { modelsNow, useModels } from "../nebula/models";
import { saidStart } from "../nebula/saidStart";
import { isPicked } from "../nebula/startModel";
import { asksFor, startOn, type Hand } from "../nebula/startOn";
import { KIND_LABEL } from "../nebula/status";
import { useWaitingNow } from "../nebula/laterStore";
import { openSettings, setState, useAppState, waitingAgents } from "../nebula/store";
import { lastUsed, openingKind, opensFresh } from "../nebula/taskDefaults";
import { useThreadIndex } from "../nebula/threadIndex";
import type { Agent } from "../nebula/types";
import { ErrorAlerts } from "./ErrorAlerts";
import { AgentMissing } from "./AgentMissing";
import { AttachMenu } from "./AttachMenu";
import { useGrow } from "./launch/useGrow";
import { useTaskDrop } from "./launch/useTaskDrop";
import { GeminiModel, Part } from "./launch/RunLine";
import type { MenuItem } from "./Menu";
import { HomeHeld } from "./PetHeld";
import { useRunOn, useSettingsOn } from "./RunOnField";
import { HomeSent } from "./HomeSent";
import { LayoutSwitch, useFluid } from "./FluidLayout";
import { DesignButton, Trial } from "./FluidTrial";
import { FluidHome } from "./FluidHome";
import { HomeSky, useHour } from "./HomeSky";
import { LeadAskRow, useLeadsAsking } from "./LeadAsksRow";
import { SideThreadRow } from "./SideThreadRow";
import { StartModel } from "./StartModel";
import { WeekNote } from "./WeekView";
import { HomeProjects, RecentWorkspaces } from "./HomeWorkspaces";
import { ChatNote, ChatOnPart, RunOnParts, useChatOn } from "./HomeRunOn";
import "./home.css";

/** Rows under the box: what needs you, and the threads you had open last. */
const NEEDS = 5;
/** Of those, leads asking you: they come first, and leave room for threads. */
const LEADS = 2;
const RECENT = 5;

/** What's been picked by hand for the words in the box. */
interface ByHand extends Hand {
  where?: HomePick;
  fresh?: boolean;
  /** The machine for a chat; null is this Mac. */
  chatOn?: string | null;
}

export function Home<C>({
  app,
  onDispatch,
  onMore,
  onAddProject,
}: {
  app: QuickApp<C>;
  onDispatch: () => void;
  /** New task, with these words, in this project's repo. */
  onMore: (text: string, repo: string, gemini?: GeminiStart) => void;
  onAddProject: () => void;
}) {
  const state = useAppState();
  const fluid = useFluid();
  const text = useHomeDraft();
  const cards = useCards();
  const index = useThreadIndex();
  const box = useRef<HTMLTextAreaElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const [byHand, setByHand] = useState<ByHand>({});
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [loaded, setLoaded] = useState(false);
  const [codex, setCodex] = useState<CodexModel[]>([]);
  /** ↵ was pressed with the project still to pick: picking one sends it. */
  const [asked, setAsked] = useState<"send" | "open" | null>(null);
  const [said, setSaid] = useState<{ note: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  /** Just chat was pressed with words in the box: it starts as soon as the box is a chat's. */
  const [chatNow, setChatNow] = useState(false);
  const waiting = useHeldAsks().length;
  const chatting = useChatting();
  const { ask } = useHour();
  useGrow(box, text);

  const targets = useMemo(() => quickTargets(), [state.agents, state.worktrees, state.projects, state.prefs, state.hubs, state.machineFilter, state.selectedProject]);
  const projects = useMemo(() => homeProjects(state, cards, index), [state.agents, state.worktrees, state.projects, state.prefs, state.machineOf, state.machineFilter, cards, index]);
  const whole = state.loaded && Object.values(state.hubs).every((h) => h.loaded);
  const route = useMemo(() => homeRoute(text, targets, projects, chatting ? { to: "chat" } : (byHand.where ?? null), codex, Date.now(), whole), [text, targets, projects, chatting, byHand.where, codex, whole]);

  const about = useMemo(() => askedAbout(text, route, projects, byHand.where), [text, route, projects, byHand.where]);

  // Kept, to go when the assistant's machine is back, as in the pet's box.
  const later = route.to === "away" && !!route.keep && waiting < MOST_HELD;
  const cant = cantSend(route) && !later;

  const chat = route.to === "chat" || (chatting && route.to === "nothing");
  // The project it goes to, or the one picked before there are words.
  const at = route.to === "project" ? route.id : route.to === "nothing" && !chatting && byHand.where?.to === "project" ? byHand.where.id : null;
  const project = at ? state.projects[at] : undefined;
  const runOn = useRunOn(state, project, null);
  const { pick: pickMachine } = runOn;
  // A machine picked for one project says nothing about another.
  useEffect(() => pickMachine(undefined), [at]);
  const chatOn = useChatOn(state, byHand.chatOn);
  const runsOn = chat ? chatOn.machine : runOn.machine;
  const there = useSettingsOn(runsOn);
  const runs = useMemo(() => settingsThere(settings, there), [settings, there]);
  const enabled = enabledKinds(runs);
  const last = useMemo(() => (project ? lastUsed(repoKey(project.repo_path)) : null), [project?.repo_path, text === ""]);
  const usual = openingKind(last, enabled, defaultKind(settings));
  const usualFresh = opensFresh(last, settings.quick_prompt_new_worktree);
  const fresh = byHand.fresh ?? usualFresh;
  const claude = useModels("claude", runsOn, true);
  const asks = useMemo(() => saidStart(text, codex, claude), [text, codex, claude]);
  const on = startOn({ hand: byHand, said: asks, kinds: enabled, usual, settings: runs, models: (k) => modelsNow(k, runsOn) });
  const { kind, model, kinds, task, preset, blocked } = homeAgent(
    runsOn ? there : settings, enabled, { kind: on.kind ?? usual, picked: on.picked }, byHand.kind, byHand.model?.kind === "custom" ? byHand.model.model : null,
  );

  useEffect(() => {
    const el = box.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
    let live = true;
    void readSettings().then((s) => live && (setSettings(s), setLoaded(true)), () => {});
    void codexModels().then((m) => live && setCodex(m));
    return () => {
      live = false;
      homeLeft();
    };
  }, []);
  // Not with New task open over it: they're for that.
  useTaskDrop((next) => !modalOpen(".scrim") && box.current && setHomeDraft(next(box.current.value)));

  // Emptied, here or by New task starting it: the next words are guessed afresh.
  const had = useRef(false);
  useEffect(() => {
    if (had.current && !text) {
      setByHand({});
      setChatting(false);
    }
    had.current = !!text;
  }, [!text]);

  const type = (next: string) => {
    setHomeDraft(next);
    setAsked(null);
    setSaid(null);
  };
  /** Sent: the box is clear for the next one, which is guessed afresh. */
  const clear = () => {
    type("");
    setByHand({});
    setChatting(false);
    box.current?.focus();
  };

  function start(id: string, words: string, open: boolean) {
    const name = projects.find((p) => p.id === id)?.name ?? "";
    // What was worked out above is for the project showing; another, just
    // picked from the options, starts with its own usual.
    const mine = id === at;
    if (blocked) return;
    homeOut.send({
      text,
      where: name,
      open,
      how: {
        projectId: id,
        text: words,
        how: mine ? { preset, launch: { ...model, kind }, machine: runOn.machine, fresh, settings: runs } : startsOn(id),
        used: mine ? { kind: preset ? undefined : byHand.kind && kind, fresh: byHand.fresh } : {},
        defaults: { kind: defaultKind(settings), fresh: settings.quick_prompt_new_worktree === true },
      },
    });
    clear();
  }

  /** A project's usual start, as its New task opens. */
  function startsOn(id: string) {
    const p = state.projects[id];
    const used = p ? lastUsed(repoKey(p.repo_path)) : null;
    const has = enabledKinds(settings);
    // What was asked for goes along, as it was shown, on an agent that's on.
    const asked = asksFor(byHand, asks) && has.includes(kind);
    return { launch: asked ? { ...on.launch, kind } : { kind: openingKind(used, has, defaultKind(settings)) }, fresh: opensFresh(used, settings.quick_prompt_new_worktree) };
  }

  async function talk() {
    if (chatOn.cant || blocked) return;
    setSaid(null);
    setBusy(true);
    try {
      await startChat(text, { machine: runsOn, kind, preset, model, settings: runs });
      clear();
    } catch (e) {
      setSaid({ note: `Couldn't start the chat: ${e instanceof Error ? e.message : String(e)}`, ok: false });
    }
    setBusy(false);
  }

  async function send(open: boolean) {
    if (busy || cant) return;
    if (route.to === "chat") return talk();
    if (later) return void (holdAsk(text.trim()) && clear());
    if (route.to === "project") {
      if (!runOn.cantRun) start(route.id, route.text, open);
      return;
    }
    if (route.to === "pick") {
      setAsked(open ? "open" : "send");
      options.current?.querySelector("button")?.focus();
      return;
    }
    if (route.to === "list") {
      pasteList(text);
      clear();
      return onDispatch();
    }
    if (route.to === "empty") return onAddProject();
    setBusy(true);
    const r = await petSend(route, text.trim(), undefined, app);
    setBusy(false);
    if (r.ok) clear();
    if (r.note) setSaid({ note: r.note, ok: r.ok });
    // A question is a conversation: go on with it in its chat.
    const chat = !r.ok ? null : route.to === "assistant" ? assistantAgent()?.agent : route.to === "lead" ? topLeadAgent() : null;
    if (chat) openAssistant(chat.id);
    else if (r.ok && route.to === "projectLead") openAssistant(route.agentId);
  }

  function choose(id: string) {
    if (asked && byHand.kind !== "custom") return start(id, text.trim(), asked === "open");
    setAsked(null);
    setByHand((b) => ({ ...b, where: { to: "project", id } }));
    box.current?.focus();
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      // With words in it, out of the box first; Esc again leaves the page.
      e.preventDefault();
      e.stopPropagation();
      if (text.trim()) box.current?.blur();
      else setState({ view: "sessions" });
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      // Held down, it's still one press.
      if (!e.repeat) void send(e.metaKey || e.ctrlKey);
    }
  };
  useEffect(() => {
    const onPageKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || modalOpen()) return;
      // Typing with nothing focused (a dialog just closed) lands in the box.
      if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey && document.activeElement === document.body) return box.current?.focus();
      if (e.key !== "Escape") return;
      if (options.current?.contains(document.activeElement)) (setAsked(null), box.current?.focus());
      else setState({ view: "sessions" });
    };
    window.addEventListener("keydown", onPageKey);
    return () => window.removeEventListener("keydown", onPageKey);
  }, []);

  const goTo = (to: HomePick | "chat" | undefined) => {
    setChatting(to === "chat");
    setByHand((b) => ({ ...b, where: to === "chat" ? undefined : to }));
  };
  const justChat = () => {
    goTo("chat");
    setAsked(null);
    if (text.trim()) setChatNow(true);
    else box.current?.focus();
  };
  // A render on, so it starts on the machine and agent a chat's box shows.
  useEffect(() => {
    if (!chatNow) return;
    setChatNow(false);
    if (route.to === "chat" && !busy) void talk();
  }, [chatNow]);
  const whereItems: MenuItem[] = [
    { label: "Go by what I write", checked: !byHand.where && !chatting, run: () => goTo(undefined) },
    { label: "A chat, in no project", checked: chatting, run: () => goTo("chat") },
    ...(targets.assistant || targets.away
      ? [{ label: "Ask the assistant", checked: byHand.where?.to === "assistant", run: () => goTo({ to: "assistant" }) }]
      : []),
    ...byName(targets.projects).map((p, i) => ({
      label: p.name,
      separated: i === 0,
      checked: byHand.where?.to === "project" && byHand.where.id === p.id,
      run: () => goTo({ to: "project", id: p.id }),
    })),
  ];
  const agentParts = (
    <>
      {kinds.length > 1 || blocked ? (
        <Part
          name="Agent"
          words={kind === "custom" ? "Gemini" : KIND_LABEL[kind]}
          changed={!!byHand.kind || asks?.kind === kind}
          items={kinds.map((k) => ({ label: k === "custom" ? "Gemini" : KIND_LABEL[k], checked: k === kind, run: () => setByHand((b) => ({ ...b, kind: k })) }))}
        />
      ) : (
        <span className="task-run-fixed">{KIND_LABEL[kind]}</span>
      )}
      {preset ? (
        <GeminiModel task={task} picked={model.model} disabled={busy} onPick={(model) => setByHand((b) => ({ ...b, model: { kind, model } }))} />
      ) : !blocked && (
        <StartModel kind={kind} settings={runs} picked={model ?? {}} onPick={(p) => setByHand((b) => ({ ...b, model: { ...p, kind, own: !isPicked(p) } }))} machine={runsOn} />
      )}
    </>
  );
  const label = chat ? (busy ? "Starting…" : said && !said.ok ? "Try again" : "Start chat") : route.to === "projectLead" && route.open ? "Open" : (SEND[route.to] ?? "Send");

  return (
    <section className={fluid ? "usage home is-fluid" : "usage home"} aria-labelledby="home-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="home-title" title="Say what needs doing, whichever project it's for. ⇧⌘H opens and closes it.">
            Home
          </h1>
        </div>
        {fluid && <DesignButton />}
        <LayoutSwitch />
      </header>
      <div className="usage-body home-body">
        {fluid && <Trial />}
        {fluid ? <FluidHome add={onAddProject} task={(id) => { goTo({ to: "project", id }); box.current?.focus(); }} /> : <HomeSky />}
        <div className="home-in">
          <h2 key={chatting ? "chat" : "task"} className="home-ask" id="home-ask">
            {chatting ? "What's on your mind?" : ask}
          </h2>
          <form
            className="home-form"
            onSubmit={(e) => {
              e.preventDefault();
              void send(false);
            }}
          >
            <textarea
              ref={box}
              className="home-box"
              rows={3}
              value={text}
              readOnly={busy}
              placeholder={chatting ? "Think out loud" : "A task, a question, a list, or a thought"}
              aria-labelledby="home-ask"
              aria-describedby="home-line"
              data-drop-task
              onChange={(e) => type(e.target.value)}
              onKeyDown={onKey}
            />
            <div className="home-foot">
              <AttachMenu agent={null} />
              <div className="home-line" id="home-line" role="status">
                {chat ? (
                  <span className="task-run home-run">
                    <Part name="Where it goes" words="A chat, in no project" items={whereItems} changed={chatting} />
                    <ChatOnPart on={chatOn} busy={busy} onPick={(m) => setByHand((b) => ({ ...b, chatOn: m }))} />
                    {agentParts}
                  </span>
                ) : project ? (
                  <span className="task-run home-run">
                    <Part
                      name="Project"
                      words={project.name}
                      items={whereItems}
                      changed={!!byHand.where}
                      note={route.to === "project" && route.because.length ? `Guessed from ${route.because.map((w) => `“${w}”`).join(", ")}` : undefined}
                    />
                    <RunOnParts runOn={runOn} fresh={fresh} freshPicked={byHand.fresh !== undefined} onFresh={(v) => setByHand((b) => ({ ...b, fresh: v }))} />
                    {agentParts}
                  </span>
                ) : (
                  <span className="home-says">
                    {route.to !== "empty" && <Part name="Where it goes" words={byHand.where?.to === "assistant" ? "The assistant" : "Any project"} items={whereItems} changed={!!byHand.where} />}
                    <span>{route.to === "away" && route.keep && !later ? `${MOST_HELD} already wait for ${route.machine}` : lineOf(route, targets)}</span>
                    <Fix route={route} onChat={justChat} />
                    {about.length > 0 && (
                      <span className="home-about" role="group" aria-label="Ask in a project instead">
                        Or ask in
                        {about.map((o) => (
                          <button key={o.id} type="button" className="btn btn-sm" onClick={() => choose(o.id)} title={`Ask a new thread in ${o.name}, which can read its code`}>
                            {o.name}
                          </button>
                        ))}
                      </span>
                    )}
                  </span>
                )}
              </div>
              {!chat && route.to !== "pick" && (route.to !== "nobody" || route.quiet) && (
                <button type="button" className="link-btn home-just-chat" onClick={justChat} disabled={busy} title={text.trim() ? `Starts it now as a chat, on ${chatOn.label}, in no project` : "Talk to an agent without choosing a project"}>
                  Just chat
                </button>
              )}
              <button type="submit" className="btn btn-primary" disabled={busy || cant || (blocked && (chat || !!project)) || (chat && !!chatOn.cant) || (route.to === "project" && !!runOn.cantRun)} title="↵ sends it. ⌘↵ starts it now and opens the thread. ⇧↵ is a new line.">
                {label}
              </button>
            </div>
          </form>
          {blocked && (project || chat) && <p className="home-note is-bad" role="status">Gemini is unavailable here. Choose another machine or agent.</p>}
          {loaded && !runsOn && kind !== "custom" && <AgentMissing kind={kind} onUse={(k, s) => (setSettings(s), setByHand((b) => ({ ...b, kind: k })))} />}
          {chat && <ChatNote on={chatOn} />}
          {route.to === "project" && (
            <p className={`home-note${runOn.cantRun ? " is-bad" : ""}`}>
              {runOn.cantRun ?? (route.because.length ? `Picked ${route.name} from ${route.because.map((w) => `“${w}”`).join(", ")}` : "")}
              {project && (
                <button type="button" className="link-btn" disabled={blocked} onClick={() => onMore(route.text, project.repo_path, preset ? { machine: runsOn, model: model.model } : undefined)} title="Open New task with this: its branch, care, presets and more">
                  More options
                </button>
              )}
            </p>
          )}
          {route.to === "pick" && (
            <div className="home-pick" ref={options} role="group" aria-label="Which project is it for?">
              <span>Which project?</span>
              {route.options.map((o) => (
                <button key={o.id} type="button" className="btn btn-sm" onClick={() => choose(o.id)}>
                  {o.name}
                </button>
              ))}
              <button type="button" className="btn btn-sm" onClick={justChat} title="Think it through, in no project">
                Just chat
              </button>
              {asked && <span className="home-hint">Pick one to start it</span>}
            </div>
          )}
          {on.missing && (project || chat) && (
            <p className="home-note is-bad" role="status">
              {KIND_LABEL[on.missing]} isn't on there, so it starts on {KIND_LABEL[kind]}.
            </p>
          )}
          {said && (
            <p className={`home-note${said.ok ? "" : " is-bad"}`} role="status">
              {said.note}
            </p>
          )}
          <HomeHeld onTakeBack={(words) => (type([text.trim(), words].filter(Boolean).join("\n")), box.current?.focus())} />
          <HomeSent onUndo={(id) => (undoHome(id), box.current?.focus())} />
          <ErrorAlerts onFix={onMore} />
          <WeekNote />
          <Continuity />
          <Below />
        </div>
      </div>
    </section>
  );
}

const SEND: Partial<Record<HomeRoute["to"], string>> = { project: "Start", pick: "Start", nothing: "Start", list: "Open in Dispatch", assistant: "Ask", away: "Ask", nobody: "Ask", lead: "Ask", projectLead: "Ask", empty: "Add a project" };

const cantSend = (r: HomeRoute) => r.to === "nothing" || r.to === "away" || r.to === "nobody";

/** Where it goes, when that isn't a project with its own parts. */
function lineOf(r: HomeRoute, targets: ReturnType<typeof quickTargets>): string {
  switch (r.to) {
    case "nothing":
      return "Say it, and it finds the project";
    case "list":
      return `${r.count} things: Dispatch finds a project for each`;
    case "pick":
      return "Not sure which project this is for";
    case "empty":
      return "Add a project to start tasks in";
    case "assistant":
    case "projectLead":
      return "open" in r && r.open ? petLine(r, targets) : `${petLine(r, targets)}, and opens its chat`;
    default:
      return r.to === "project" || r.to === "chat" ? "" : petLine(r, targets, true);
  }
}

/** What puts right a question nobody can take. */
function Fix({ route, onChat }: { route: HomeRoute; onChat: () => void }) {
  if (route.to === "away")
    return (
      <button type="button" className="link-btn" onClick={() => retryHub(route.machine)}>
        Check again
      </button>
    );
  if (route.to === "nobody" && !route.quiet)
    return (
      <>
        <button type="button" className="link-btn" onClick={onChat}>
          Just chat
        </button>
        <button type="button" className="link-btn" onClick={() => openSettings({ tab: "Assistant", row: "assistant-home" })}>
          Its settings
        </button>
      </>
    );
  return null;
}

/** A thread with a question open, with what it asks as Decisions has it. */
function AskRow({ waiting, item }: { waiting: Waiting; item: Item }) {
  return <SideThreadRow agent={waiting.agent} item={item} asks={useAskedLine(waiting)} onOpen={() => openThread(waiting.agent.id)} />;
}

/** What needs you, and the threads you had open last, a few of each. */
function Below() {
  const state = useAppState();
  useItemFacts();
  const { now: waiting, off } = useWaitingNow();
  const putOff = new Set(off.filter((w) => w.lead).map((w) => w.agent.id));
  const asking = useLeadsAsking().filter((l) => !putOff.has(l.lead.agentId));
  // A prompt before Decisions has been read; then all it lists: prompts, and
  // the questions replies ask.
  // The leads among them come first, as rows of their own.
  const threads = waiting?.filter((w) => !w.lead);
  const asks = new Map((threads ?? []).map((w) => [w.agent.id, w]));
  const needs = oneEach(state, threads?.map((w) => w.agent) ?? waitingAgents(state));
  const [allLeads, setAllLeads] = useState(false);
  const needsList = useRef<HTMLElement>(null);
  // The button goes, so the keyboard carries on at the first lead it showed.
  const showLeads = () => {
    flushSync(() => setAllLeads(true));
    needsList.current?.querySelectorAll<HTMLElement>(".side-row")[LEADS]?.focus();
  };
  const leads = allLeads ? asking : asking.slice(0, LEADS);
  const more = asking.length - leads.length;
  const room = NEEDS - Math.min(asking.length, LEADS);
  const sel = state.selectedSession;
  const open = sel && "Agent" in sel ? state.agents[sel.Agent] : undefined;
  const shown = new Set(needs.slice(0, room).map((a) => a.id));
  const recent = itemsHolding(state, [...(open && !open.archived ? [open] : []), ...recentThreads(state)])
    .filter(({ item }) => !item.threads.some((t) => shown.has(t.id)))
    .slice(0, RECENT);
  const row = (agent: Agent, item: (typeof recent)[number]["item"], to = agent) => <SideThreadRow key={item.key} agent={agent} item={item} onOpen={() => openThread(to.id)} />;
  return (
    <div className="home-below">
      <RecentWorkspaces />
      {needs.length + leads.length > 0 && (
        <section aria-labelledby="home-needs" ref={needsList}>
          <h3 id="home-needs">
            Needs you
            {(waiting?.length ?? needs.length) > Math.min(room, needs.length) + leads.filter((l) => l.listed).length && (
              <button type="button" className="link-btn" onClick={() => setState({ view: "inbox" })}>
                All {waiting?.length ?? needs.length}
              </button>
            )}
          </h3>
          {leads.map((l) => (
            <LeadAskRow key={l.lead.agentId} row={l} />
          ))}
          {more > 0 && (
            <button type="button" className="link-btn home-more" onClick={showLeads}>
              {more} more {more === 1 ? "lead asks" : "leads ask"} you
            </button>
          )}
          {itemsHolding(state, needs.slice(0, room)).map(({ item, found }) => {
            const w = asks.get(found[0].id);
            return w ? <AskRow key={item.key} waiting={w} item={item} /> : <SideThreadRow key={item.key} agent={found[0]} item={item} asks="" onOpen={() => openThread(found[0].id)} />;
          })}
        </section>
      )}
      {recent.length > 0 && (
        <section aria-labelledby="home-recent">
          <h3 id="home-recent">Last open</h3>
          {recent.map(({ item, found }) => row(item.lead, item, found[0]))}
        </section>
      )}
      <HomeProjects />
    </div>
  );
}
