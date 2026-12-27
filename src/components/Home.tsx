// Home (S172): one box to say what needs doing, whichever project it's for.
// The line under it says where the words will go before you send them, each
// part a menu to change it (homeRoute.ts guesses the project). ↵ starts it
// after a few seconds with Undo (homeOut.ts); ⌘↵ starts it now and opens it.
// It greets each launch of the app; picking a thread anywhere leaves it. Its
// switch makes the box a chat instead, in no project (HomeChat.tsx).
import { ChatTools, chatHint } from "./ChatTools";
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
import { settingsThere } from "../nebula/harnesses";
import { chatMachine, setChatting, startChat, useChatting } from "../nebula/chatsStart";
import { MOST_HELD } from "../nebula/heldAsks";
import { holdAsk, useHeldAsks } from "../nebula/heldAsksSend";
import { homeLeft, homeOut, homeProjects, setHomeDraft, undoHome, useHomeDraft, useHomeOut } from "../nebula/homeDesk";
import type { Out } from "../nebula/homeOut";
import { homeRoute, type HomePick, type HomeRoute } from "../nebula/homeRoute";
import { itemsHolding, oneEach, useItemFacts } from "../nebula/itemsNow";
import { retryHub } from "../nebula/hubs";
import { openThread } from "../nebula/miniBoardBridge";
import { assistantAgent, openAssistant, quickTargets, topLeadAgent, type QuickApp } from "../nebula/quickEntryBridge";
import { recentThreads } from "../nebula/recentThreads";
import { modalOpen } from "../nebula/reducedMotion";
import { repoKey } from "../nebula/remote";
import type { Picked } from "../nebula/startModel";
import { KIND_LABEL } from "../nebula/status";
import { useWaitingNow } from "../nebula/laterStore";
import { openSettings, setState, useAppState, waitingAgents } from "../nebula/store";
import { lastUsed, openingKind, opensFresh } from "../nebula/taskDefaults";
import { useThreadIndex } from "../nebula/threadIndex";
import type { Agent, AgentKind } from "../nebula/types";
import { ErrorAlerts } from "./ErrorAlerts";
import { AttachMenu } from "./AttachMenu";
import { useGrow } from "./launch/useGrow";
import { useTaskDrop } from "./launch/useTaskDrop";
import { Part } from "./launch/RunLine";
import type { MenuItem } from "./Menu";
import { HomeHeld } from "./PetHeld";
import { useMachineWord, useRunOn, useSettingsOn } from "./RunOnField";
import { HomeChats, HomeSwitch } from "./HomeChat";
import { HomeSky, useHour } from "./HomeSky";
import { LeadAskRow, useLeadsAsking } from "./LeadAsksRow";
import { SideThreadRow } from "./SideThreadRow";
import { StartModel } from "./StartModel";
import { WeekNote } from "./WeekView";
import "./home.css";

/** Rows under the box: what needs you, and the threads you had open last. */
const NEEDS = 5;
/** Of those, leads asking you: they come first, and leave room for threads. */
const LEADS = 2;
const RECENT = 5;

/** What's been picked by hand for the words in the box. */
interface ByHand {
  where?: HomePick;
  kind?: AgentKind;
  fresh?: boolean;
  model?: Picked & { kind: AgentKind };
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
  onMore: (text: string, repo: string) => void;
  onAddProject: () => void;
}) {
  const state = useAppState();
  const text = useHomeDraft();
  const cards = useCards();
  const index = useThreadIndex();
  const box = useRef<HTMLTextAreaElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const [byHand, setByHand] = useState<ByHand>({});
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [codex, setCodex] = useState<CodexModel[]>([]);
  /** ↵ was pressed with the project still to pick: picking one sends it. */
  const [asked, setAsked] = useState<"send" | "open" | null>(null);
  const [said, setSaid] = useState<{ note: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = useHeldAsks().length;
  const chatting = useChatting();
  const { ask } = useHour();
  useGrow(box, text);

  const targets = useMemo(() => quickTargets(), [state.agents, state.worktrees, state.projects, state.prefs, state.hubs, state.machineFilter, state.selectedProject]);
  const projects = useMemo(() => homeProjects(state, cards, index), [state.agents, state.worktrees, state.projects, state.prefs, state.machineOf, state.machineFilter, cards, index]);
  const whole = state.loaded && Object.values(state.hubs).every((h) => h.loaded);
  const route = useMemo(() => homeRoute(text, targets, projects, chatting ? { to: "chat" } : (byHand.where ?? null), codex, Date.now(), whole), [text, targets, projects, chatting, byHand.where, codex, whole]);

  // Kept, to go when the assistant's machine is back, as in the pet's box.
  const later = route.to === "away" && !!route.keep && waiting < MOST_HELD;
  const cant = cantSend(route) && !later;

  // The project it goes to, or the one picked before there are words.
  const at = route.to === "project" ? route.id : route.to === "nothing" && !chatting && byHand.where?.to === "project" ? byHand.where.id : null;
  const project = at ? state.projects[at] : undefined;
  const runOn = useRunOn(state, project, null);
  const { pick: pickMachine } = runOn;
  // A machine picked for one project says nothing about another.
  useEffect(() => pickMachine(undefined), [at]);
  const runsOn = chatting ? chatMachine(state) : runOn.machine;
  const there = useSettingsOn(runsOn);
  const runs = useMemo(() => settingsThere(settings, there), [settings, there]);
  const enabled = enabledKinds(runs);
  const last = useMemo(() => (project ? lastUsed(repoKey(project.repo_path)) : null), [project?.repo_path, text === ""]);
  const usual = openingKind(last, enabled, defaultKind(settings));
  const kind = byHand.kind && enabled.includes(byHand.kind) ? byHand.kind : usual;
  const usualFresh = opensFresh(last, settings.quick_prompt_new_worktree);
  const fresh = byHand.fresh ?? usualFresh;
  const model = byHand.model?.kind === kind ? byHand.model : undefined;

  useEffect(() => {
    const el = box.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
    let live = true;
    void readSettings().then((s) => live && setSettings(s), () => {});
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
    if (had.current && !text) setByHand({});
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
    box.current?.focus();
  };

  function start(id: string, words: string, open: boolean) {
    const name = projects.find((p) => p.id === id)?.name ?? "";
    // What was worked out above is for the project showing; another, just
    // picked from the options, starts with its own usual.
    const mine = id === at;
    homeOut.send({
      text,
      where: name,
      open,
      how: {
        projectId: id,
        text: words,
        how: mine ? { launch: { ...model, kind }, machine: runOn.machine, fresh, settings: runs } : startsOn(id),
        used: mine ? { kind: byHand.kind && kind, fresh: byHand.fresh } : {},
        defaults: { kind: defaultKind(settings), fresh: settings.quick_prompt_new_worktree === true },
      },
    });
    clear();
  }

  /** A project's usual start, as its New task opens. */
  function startsOn(id: string) {
    const p = state.projects[id];
    const used = p ? lastUsed(repoKey(p.repo_path)) : null;
    return { launch: { kind: openingKind(used, enabledKinds(settings), defaultKind(settings)) }, fresh: opensFresh(used, settings.quick_prompt_new_worktree) };
  }

  async function talk() {
    setBusy(true);
    try {
      await startChat(text, { machine: runsOn, kind, model, settings: runs });
      clear();
      setChatting(false);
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
    if (asked) return start(id, text.trim(), asked === "open");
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

  const whereItems: MenuItem[] = [
    { label: "A new chat, in no project", run: () => setChatting(true) },
    { label: "Guess from what I write", separated: true, checked: !byHand.where, run: () => setByHand((b) => ({ ...b, where: undefined })) },
    ...(targets.assistant || targets.away
      ? [{ label: "Ask the assistant", checked: byHand.where?.to === "assistant", run: () => setByHand((b) => ({ ...b, where: { to: "assistant" as const } })) }]
      : []),
    ...byName(targets.projects).map((p, i) => ({
      label: p.name,
      separated: i === 0,
      checked: byHand.where?.to === "project" && byHand.where.id === p.id,
      run: () => setByHand((b) => ({ ...b, where: { to: "project" as const, id: p.id } })),
    })),
  ];
  const agentParts = (
    <>
      {enabled.length > 1 ? (
        <Part
          name="Agent"
          words={KIND_LABEL[kind]}
          changed={!!byHand.kind}
          items={enabled.map((k) => ({ label: KIND_LABEL[k], checked: k === kind, run: () => setByHand((b) => ({ ...b, kind: k })) }))}
        />
      ) : (
        <span className="task-run-fixed">{KIND_LABEL[kind]}</span>
      )}
      <StartModel kind={kind} settings={runs} picked={model ?? {}} onPick={(p) => setByHand((b) => ({ ...b, model: { ...p, kind } }))} machine={runsOn} />
    </>
  );
  const label = chatting ? "Send" : route.to === "projectLead" && route.open ? "Open" : (SEND[route.to] ?? "Send");

  return (
    <section className="usage home" aria-labelledby="home-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="home-title" title="Say what needs doing, whichever project it's for. ⇧⌘H opens and closes it.">
            Home
          </h1>
        </div>
      </header>
      <div className="usage-body home-body">
        <HomeSky />
        <div className="home-in">
          <h2 key={chatting ? "chat" : "task"} className="home-ask" id="home-ask">
            {chatting ? "What's on your mind?" : ask}
          </h2>
          <HomeSwitch onPicked={() => box.current?.focus()} />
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
              placeholder={chatting ? chatHint("Think out loud") : "A task, a question, or a list"}
              aria-labelledby="home-ask"
              aria-describedby="home-line"
              data-drop-task
              onChange={(e) => type(e.target.value)}
              onKeyDown={onKey}
            />
            <div className="home-foot">
              <AttachMenu agent={null} />
              {chatting && <ChatTools text={text} box={box} disabled={busy} />}
              <div className="home-line" id="home-line" role="status">
                {chatting ? (
                  <span className="task-run home-run">{agentParts}</span>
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
                    <Fix route={route} />
                  </span>
                )}
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy || cant || (route.to === "project" && !!runOn.cantRun)} title="↵ sends it. ⌘↵ starts it now and opens the thread. ⇧↵ is a new line.">
                {label}
              </button>
            </div>
          </form>
          {route.to === "project" && (
            <p className={`home-note${runOn.cantRun ? " is-bad" : ""}`}>
              {runOn.cantRun ?? (route.because.length ? `Picked ${route.name} from ${route.because.map((w) => `“${w}”`).join(", ")}` : "")}
              {project && (
                <button type="button" className="link-btn" onClick={() => onMore(route.text, project.repo_path)} title="Open New task with this: its branch, care, presets and more">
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
              {asked && <span className="home-hint">Pick one to start it</span>}
            </div>
          )}
          {said && (
            <p className={`home-note${said.ok ? "" : " is-bad"}`} role="status">
              {said.note}
            </p>
          )}
          <HomeHeld onTakeBack={(words) => (type([text.trim(), words].filter(Boolean).join("\n")), box.current?.focus())} />
          <Sent onUndo={(id) => (undoHome(id), box.current?.focus())} />
          {chatting ? (
            <HomeChats />
          ) : (
            <>
              <ErrorAlerts onFix={onMore} />
              <WeekNote />
              <Continuity />
              <Below />
            </>
          )}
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
function Fix({ route }: { route: HomeRoute }) {
  if (route.to === "away")
    return (
      <button type="button" className="link-btn" onClick={() => retryHub(route.machine)}>
        Check again
      </button>
    );
  if (route.to === "nobody" && !route.quiet)
    return (
      <button type="button" className="link-btn" onClick={() => openSettings({ tab: "Assistant", row: "assistant-home" })}>
        Its settings
      </button>
    );
  return null;
}

/** The machine, when there's more than one to run on, and the checkout. */
function RunOnParts({ runOn, fresh, freshPicked, onFresh }: { runOn: ReturnType<typeof useRunOn>; fresh: boolean; freshPicked: boolean; onFresh: (fresh: boolean) => void }) {
  const word = useMachineWord();
  const ready = runOn.choices.filter((c) => c.ready || c.machine === runOn.machine);
  return (
    <>
      {runOn.choices.length > 1 && (
        <Part
          name="Machine"
          words={runOn.chosen?.label ?? "This Mac"}
          changed={!!runOn.cantRun}
          items={ready.map((c) => ({ label: c.label, hint: word(c) ?? undefined, checked: c.machine === runOn.machine, run: () => runOn.pick(c.machine) }))}
        />
      )}
      <Part
        name="Checkout"
        words={fresh ? "new worktree" : "main checkout"}
        changed={freshPicked}
        items={[
          { label: "Main checkout", hint: "Your own copy of the project, as it is now", checked: !fresh, run: () => onFresh(false) },
          { label: "New worktree", hint: "A copy on a branch of its own, so it can't trip over other work", checked: fresh, run: () => onFresh(true) },
        ]}
      />
    </>
  );
}

/** What's been sent from here, newest first, until you put it away. */
function Sent({ onUndo }: { onUndo: (id: string) => void }) {
  const out = useHomeOut();
  if (!out.length) return null;
  return (
    <ul className="home-sent" aria-label="Sent from here" aria-live="polite">
      {out.map((o) => (
        <SentRow key={o.id} o={o} onUndo={() => onUndo(o.id)} />
      ))}
    </ul>
  );
}

const FIRST_LINE = /^.*$/m;

function SentRow({ o, onUndo }: { o: Out<unknown>; onUndo: () => void }) {
  const words = {
    held: `Starting in ${o.where}…`,
    starting: `Starting in ${o.where}…`,
    started: o.thread ? `Started in ${o.where}` : (o.note ?? ""),
    failed: `Couldn't start it in ${o.where}: ${o.note}`,
  }[o.state];
  return (
    <li className={`home-out is-${o.state}`}>
      <span className="home-out-text">
        <span>{FIRST_LINE.exec(o.text.trim())?.[0]}</span>
        <small>{words}</small>
      </span>
      {o.state === "held" && (
        <>
          <button type="button" className="btn btn-sm" onClick={onUndo}>
            Undo
          </button>
          <button type="button" className="link-btn" onClick={() => void homeOut.go(o.id)}>
            Start now
          </button>
        </>
      )}
      {o.state === "failed" && (
        <button type="button" className="btn btn-sm" onClick={onUndo}>
          Edit
        </button>
      )}
      {o.state === "started" && o.thread && (
        <button type="button" className="btn btn-sm" onClick={() => openThread(o.thread!)}>
          Open
        </button>
      )}
      {o.state === "started" && (
        <button type="button" className="icon-btn" onClick={() => homeOut.dismiss(o.id)} aria-label="Put away" title="Put away">
          ×
        </button>
      )}
    </li>
  );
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
    </div>
  );
}
