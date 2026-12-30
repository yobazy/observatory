import { treeName } from "../nebula/copies";
import { isAssistant } from "../nebula/assistant";
import { assistantNow, assistantWhere } from "../nebula/assistantHere";
import { openLeadChat } from "../nebula/leadCalls";
import { topLeadAgent } from "../nebula/quickEntryBridge";
import { archiveItem } from "../nebula/itemActions";
import { itemsHolding, itemsIn, oneEach } from "../nebula/itemsNow";
import { asOne } from "../nebula/workItems";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  flash,
  getState,
  openSettings,
  setState,
  sortedProjects,
  threadAgents,
  urgency,
  waitingAgents,
  type State,
} from "../nebula/store";
import { request } from "../nebula/client";
import { rowMatch } from "../nebula/fuzzy";
import { hitSegments } from "../nebula/fileText";
import { StatusDot } from "./StatusDot";
import { Marked } from "./QuickOpen";
import { shipKind } from "../nebula/git";
import { runOnWorktree, SHIP_LABEL, shipPrompt, shipWhat } from "../nebula/actions";
import { openReview } from "../nebula/diff";
import { projectOf, workspacesIn } from "../nebula/workspaces";
import { askWorkspace, resumeWorkspace } from "../nebula/workspaceStore";
import { runTerminal, startRun, stopRun } from "../nebula/runs";
import { enqueue, isIdle } from "../nebula/queue";
import { openCompare } from "../nebula/fanout";
import { currentEditor, openInEditor } from "./Editor";
import { selectAgent } from "./Sidebar";
import { openInList, turnList } from "./showInList";
import type { TextDialogSpec } from "./Dialogs";
import { homeCard } from "../nebula/cards";
import { recentThreads } from "../nebula/recentThreads";
import { cleanTag } from "../nebula/folders";
import { openMiniBoard } from "../nebula/miniBoardBridge";
import { toggleInspector } from "../nebula/inspectorStore";
import { isActive, toggleActive } from "../nebula/organize";
import { carriedTags, threadAnswersTag, threadTagsOf } from "../nebula/threadtags";
import { madeItems, taskItem, type Item } from "./paletteRows";
import { Scrim } from "./Scrim";
import { settingPlace, settingsEntries } from "../nebula/settingsIndex";
import { scoreSetting } from "../nebula/settingsSearch";
import type { SettingEntry } from "../nebula/settingsRows";
import { quickDetail, quickCommands, quickFor } from "../nebula/quickCommands";
import { quickTarget, runQuick } from "../nebula/quickRun";
import { convoQuery } from "../nebula/convoSearch";
import { ConvoSearch } from "./ConvoSearch";
import { sidebarList } from "../nebula/hiddenProjects";
import { newChat } from "../nebula/chatsStart";
import { foldAllProjects, getSidebarPrefs, showOnPick, setSidebarPrefs } from "../nebula/sidebarLayout";
import { openThreads } from "../nebula/threadsNav";
import { useDoRows } from "./PaletteDo";
import { getN8n } from "../nebula/n8nLoad";

export interface PaletteContext {
  newTask: () => void;
  dispatch: () => void;
  newIdea: () => void;
  /** Pick a folder to be Home, where errands and scheduling run. */
  pickHome: () => void;
  editHome: () => void;
  addProject: () => void;
  toggleProjects: () => void;
  /** Show the projects sidebar, where a tag looked for across projects shows. */
  showProjects: () => void;
  toggleTasks: () => void;
  toggleGrid: () => void;
  toggleMap: () => void;
  toggleMore: () => void;
  /** Open the map, whatever is showing (a "Do:" row's "open the map"). */
  showMap: () => void;
  prompt: (d: TextDialogSpec) => void;
}

/** A listed item, and where the typed query matched its label and detail. */
type Shown = { item: Item; label?: number[]; detail?: number[] };

/** How many recent threads head the palette before you type. */
const RECENT_SHOWN = 5;
/** Most rows a list shows: the best matches, or the first threads. */
const SHOWN_MAX = 50;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The worktree the palette's branch actions act on: the open session's,
 *  else the selected project's main checkout. */
function currentWorktree(s: State): string | null {
  const sel = s.selectedSession;
  const fromSession = sel && ("Agent" in sel ? s.agents[sel.Agent]?.worktree_id : s.terminals[sel.Terminal]?.worktree_id);
  if (fromSession) return fromSession;
  return Object.values(s.worktrees).find((w) => w.project_id === s.selectedProject && w.is_main)?.id ?? null;
}

function build(s: State, ctx: PaletteContext): Item[] {
  const items: Item[] = [];
  const act = (id: string, label: string, run: () => void, keys?: string, detail?: string) =>
    items.push({ id: `act:${id}`, group: "Actions", label, run, keys, detail, meta: "Command" });

  // The threads you had open before this one come first, so ⌘K ↩ goes back.
  const back = recentThreads(s);
  itemsHolding(s, back)
    .slice(0, RECENT_SHOWN)
    .forEach(({ item, found }, i) => items.push({ ...taskItem(s, asOne(item)), id: `recent:${item.key}`, group: "Recent", keys: i === 0 ? "⌘[" : undefined, run: () => openInList(found[0]) }));
  // Then the threads waiting on you.
  const waiting = oneEach(s, waitingAgents(s));
  for (const a of waiting) items.push({ ...taskItem(s, a), id: `needs:${a.id}`, group: "Needs you" });

  if (s.selectedProject) act("new", "New task", ctx.newTask, "⌘N");
  act("dispatch", "Dispatch: paste a to-do list", ctx.dispatch, "⇧⌘N");
  act("dispatch-board", "Dispatch board", () => setState({ view: "dispatch" }));
  if (homeCard()) act("home-edit", "Home settings", ctx.editHome);
  act("home-pick", homeCard() ? "Move Home to another folder…" : "Set Home folder…", ctx.pickHome);
  const top = topLeadAgent();
  const helper = assistantNow(s);
  if (assistantWhere(s).state === "off") act("assistant-on", "Turn on the assistant", () => openSettings({ tab: "Assistant", row: "assistant-home" }));
  if (helper) act("assistant", "Assistant: open its chat", () => openLeadChat(helper.agent.id));
  if (top) act("top-lead", "All projects: open the top lead's chat", () => openLeadChat(top.id));
  if (waiting.length) act("waiting", "Next task waiting on you", () => selectAgent(waiting[0]), "⌘J", `${waiting.length} waiting`);

  const sel = s.selectedSession;
  const agent = sel && "Agent" in sel ? s.agents[sel.Agent] : undefined;
  if (agent && !agent.archived) {
    const idle = isIdle(agent);
    act(
      "followup",
      idle ? `Follow up with ${agent.name}` : `Queue a prompt for ${agent.name}`,
      () =>
        ctx.prompt({
          kind: "text",
          title: idle ? `Follow up with ${agent.name}` : `Queue a prompt for ${agent.name}`,
          label: "Prompt",
          initial: "",
          multiline: true,
          submit: idle ? "Send" : "Queue",
          note: idle ? undefined : "Sent as soon as the current turn ends.",
          onSubmit: async (text) => {
            if ((await enqueue(agent, text)) === "queued") flash(`Queued for ${agent.name}`);
          },
        }),
    );
    act("active", isActive(s, agent) ? `Clear the active mark on ${agent.name}` : `Mark ${agent.name} active`, () => void toggleActive(agent), "⇧⌘A");
    act("restart", `Restart ${agent.name}`, () => void request("RestartAgent", { id: agent.id }).catch((e) => flash(errText(e))));
    act("archive", `Archive ${agent.name}`, () => void archiveItem(agent));
  }

  const wtId = currentWorktree(s);
  const wt = wtId ? s.worktrees[wtId] : undefined;
  if (wt) {
    const git = s.git[wt.id];
    act("review", `Review changes on ${treeName(wt)}`, () => openReview(wt.id));
    const kind = git && !("error" in git) ? shipKind(git, wt) : null;
    if (git && !("error" in git) && kind)
      act("ship", `${SHIP_LABEL[kind]} ${treeName(wt)}`, () =>
        void runOnWorktree(wt.id, shipPrompt(kind, git), shipWhat(kind, git.branch ?? treeName(wt))).catch((e) => flash(errText(e))),
      );
    const editor = currentEditor();
    if (editor && !s.machineOf[wt.id]) act("editor", `Open ${treeName(wt)} in ${editor}`, () => void openInEditor(wt, editor));
    const running = runTerminal(s, wt.id)?.alive;
    act(
      "run",
      running ? `Stop the run on ${treeName(wt)}` : `Start ${treeName(wt)}`,
      () => void (running ? stopRun(wt.id) : startRun(wt.id)).catch((e) => flash(errText(e))),
    );
  }

  for (const f of Object.values(s.fanouts)) {
    const left = f.worktrees.filter((id) => s.worktrees[id]);
    if (left.length >= 2) act(`compare:${f.id}`, `Compare ${left.length} attempts`, () => openCompare(f.id), undefined, f.prompt);
  }
  act("grid", "Watch tasks in a grid", ctx.toggleGrid, "⌘G");
  act("mini-board", "Mini board: a small window on top with what needs you, what's working and what's done", () => void openMiniBoard());
  act("more-active", "More in this project: threads you haven't marked active", ctx.toggleMore, "⌥⌘A");
  act("map", "Map: every agent, who started whom, and who's talking", ctx.toggleMap, "⇧⌘G");
  act("home", "Home: say what needs doing, and it finds the project", () => setState({ view: "home" }), "⇧⌘H");
  if (sortedProjects(s).length) act("new-workspace", "New workspace: a project's threads that go together, with a plan", () => askWorkspace({ kind: "new" }));
  act("new-chat", "New chat: think out loud, in no project", newChat);
  act("chats", "Chats: every chat that belongs to no project", () => (setSidebarPrefs({ page: "chats" }), setState({ view: "sessions" })));
  act("usage", "Agent usage", () => setState({ view: "usage" }), "⌘U");
  act("activity", "Activity: what's running in your projects", () => setState({ view: "activity" }), "⌥⌘U");
  act("metrics", "Metrics: how you use Observatory, desktop and phone", () => setState({ view: "metrics" }));
  act("automations", "Automations: your background jobs and their health", () => setState({ view: "automations" }));
  if (getN8n().available) act("pipelines", "Pipelines: your n8n workflows and their latest runs", () => setState({ view: "pipelines" }));
  act("new-idea", "New idea: write one down for later", ctx.newIdea, "⌘I");
  act("ideas", "Ideas: what you've written down to start later", () => setState({ view: "ideas" }), "⇧⌘I");
  act("stages", "Stages: every branch by where it is, across projects", () => setState({ view: "stages", stagePage: "branches" }), "⇧⌘L");
  act("shared-tasks", "Task board: tasks as steps, an agent's or yours", () => setState({ view: "stages", stagePage: "tasks" }));
  act("my-tasks", "My Tasks: the steps waiting on you", () => setState({ view: "stages", stagePage: "mine" }));
  act("matrix", "Matrix: what to do next, across projects, by value for your time", () => setState({ view: "matrix" }), "⇧⌘R");
  act("inbox", "Decisions: every thread waiting on you to decide something", () => setState({ view: "inbox" }), "⌥⌘J");
  act("threads", "Threads: every thread across projects and machines", () => openThreads());
  act("threads-working", "Threads: Working", () => openThreads({ tab: "working" }));
  act("threads-done", "Threads: Done", () => openThreads({ tab: "done" }));
  act("settings", "Settings", () => openSettings(), "⌘,");
  act("add", "Add a project", ctx.addProject, "⌘O");
  act("projects", "Hide or show projects", ctx.toggleProjects, "⌘B");
  if (getSidebarPrefs().layout === "river") {
    act("collapse-all", "Collapse all projects", () => foldAllProjects(Object.keys(getState().projects), false));
    act("expand-all", "Expand all projects", () => foldAllProjects(Object.keys(getState().projects), true));
  }
  act("tasks", "Hide or show tasks", ctx.toggleTasks, "⌥⌘B");
  act("inspector", "Hide or show the inspector: changes, files, PR and servers", toggleInspector, "⌥⌘I");

  // The open thread's quick commands, its project's first: "Quick: Run the tests".
  const quick = quickTarget(s, sel);
  if (quick) {
    const { project, every } = quickFor(quickCommands(s.prefs), quick.repo, quick.session);
    for (const c of [...project, ...every])
      items.push({
        id: `quick:${c.id}`,
        group: "Quick commands",
        label: `Quick: ${c.name}`,
        detail: quickDetail(c),
        meta: "Quick command",
        run: () => void runQuick(c, quick.ref),
      });
  }

  const agents = threadAgents(s)
    .filter((a) => !a.archived)
    .sort((a, b) => urgency(a) - urgency(b) || b.status_changed_at - a.status_changed_at);
  // Each tag threads carry, in every project: picking one filters the
  // sidebar to "#tag", and the projects open with its chip on.
  const tagged = carriedTags(s.prefs, agents.map((a) => a.id));
  for (const t of tagged.sort()) {
    const carrying = agents.filter((a) => threadTagsOf(s.prefs, a.id).includes(t));
    const where = new Set(carrying.map((a) => s.worktrees[a.worktree_id]?.project_id));
    // Stay in the open project when it has some; else open the first that does.
    const first = sortedProjects(s).find((p) => where.has(p.id));
    items.push({
      id: `tag:${t}`,
      group: "Tags",
      label: `Threads tagged #${t}, in every project`,
      detail: `${carrying.length} ${carrying.length === 1 ? "thread" : "threads"} in ${where.size} ${where.size === 1 ? "project" : "projects"}`,
      meta: "Tag",
      tag: t,
      run: () => {
        ctx.showProjects();
        setState((now) => ({
          tagFilter: t,
          view: "sessions",
          selectedProject: now.selectedProject && where.has(now.selectedProject) ? now.selectedProject : (first?.id ?? now.selectedProject),
        }));
      },
    });
  }
  // The assistant's folder holds its chat, or one left from when it was on; never tasks.
  const tasks = agents.filter((a) => !isAssistant(s.projects[s.worktrees[a.worktree_id]?.project_id ?? ""]));
  for (const item of itemsIn(s, tasks)) items.push(taskItem(s, asOne(item), item.reviewers.filter((r) => r !== item.lead).map((r) => r.name)));
  // What the threads made: found once you type.
  items.push(...madeItems(s));

  for (const w of workspacesIn(s.prefs)) {
    const project = projectOf(s, w);
    items.push({
      id: `workspace:${w.id}`,
      group: "Workspaces",
      label: w.name,
      detail: [project?.name ?? w.repo, w.machine, `${w.threads.length} ${w.threads.length === 1 ? "thread" : "threads"}`].filter(Boolean).join(" · "),
      meta: "Workspace",
      run: () => resumeWorkspace(w.id),
    });
  }

  // ⌘1–9 as the sidebar counts them: no hidden project, nor one in a folded folder.
  const keyed = sidebarList(sortedProjects(s), s.prefs).keyed;
  sortedProjects(s).forEach((p) => {
    const i = keyed.indexOf(p);
    items.push({
      id: `project:${p.id}`,
      group: "Projects",
      label: p.name,
      detail: p.repo_path.replace(/^\/Users\/[^/]+/, "~"),
      meta: "Project",
      keys: i >= 0 && i < 9 ? `⌘${i + 1}` : undefined,
      run: () => {
        setSidebarPrefs((sp) => showOnPick(sp, p.id));
        setState({ selectedProject: p.id, view: "sessions" });
        turnList(p.id);
      },
    });
  });

  // Every setting, found once you type: the same entries Settings' own search ranks.
  for (const e of settingsEntries()) {
    if (e.shortcut) continue;
    items.push({
      id: `setting:${e.id}`,
      group: "Settings",
      label: e.label,
      detail: settingPlace(e).replace(" › ", " · "),
      setting: e,
      meta: "Setting",
      run: () => openSettings({ tab: e.tab, row: e.id }),
    });
  }
  return items;
}

/** A setting is found the way Settings' search finds it, by words that start
 *  words (not scattered letters, or every short query would list dozens);
 *  then placed among the rest by how its label and place match, and below
 *  them when only its hint or other words did. */
function settingMatch(q: string, e: SettingEntry): ReturnType<typeof rowMatch> {
  if (!scoreSetting(q, e)) return null;
  return rowMatch(q, e.label, settingPlace(e).replace(" › ", " · ")) ?? { score: 1, label: [], detail: [] };
}

/** How `item` matches `q`: its label and detail, and the words it's found
 *  by but doesn't show (`find`), whose hits aren't marked. */
function itemMatch(q: string, item: Item): ReturnType<typeof rowMatch> {
  if (item.setting) return settingMatch(q, item.setting);
  if (!item.find) return rowMatch(q, item.label, item.detail);
  const detail = item.detail ?? "";
  const m = rowMatch(q, item.label, detail ? `${detail} · ${item.find}` : item.find);
  const shown = [...detail].length;
  return m && { ...m, detail: m.detail.filter((i) => i < shown) };
}

/** The first `max` of `rows`, and whether some were left out. */
const firstOf = <T,>(rows: T[], max = SHOWN_MAX) => ({ rows: rows.slice(0, max), cut: rows.length > max });

/** ⌘K: every task, project and action in one list you can type to filter;
 *  `initial` is text it opens with (Quick entry's, S144). */
export function Palette({ ctx, onClose, initial = "" }: { ctx: PaletteContext; onClose: () => void; initial?: string }) {
  const [query, setQuery] = useState(initial);
  const [hover, setHover] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  // Built once per opening: the palette is a snapshot, not a live view.
  const all = useMemo(() => build(getState(), ctx), [ctx]);
  // "?words" (or Tab) searches what conversations said; its keys go there.
  const convo = convoQuery(query);
  const convoKeys = useRef<((e: React.KeyboardEvent<HTMLInputElement>) => boolean) | null>(null);

  // What's listed, each with the characters its match landed on, and
  // whether a list was cut short.
  const { rows: found, cut } = useMemo((): { rows: Shown[]; cut: boolean } => {
    const q = query.trim();
    if (convoQuery(q) !== null) return { rows: [], cut: false };
    // Before you type: Recent, then what needs you, then the rest; the
    // threads waiting on you aren't listed twice.
    if (!q) {
      const needs = new Set(all.filter((i) => i.group === "Needs you").map((i) => i.agentId));
      const tasks = firstOf(all.filter((i) => i.group === "Tasks" && !needs.has(i.agentId)));
      const listed = new Set(tasks.rows);
      return {
        rows: all.filter((i) => !["Tags", "Settings", "Made", "Tasks"].includes(i.group) || listed.has(i)).map((item) => ({ item })),
        cut: tasks.cut,
      };
    }
    // "#tag": the tags that start so, then every project's threads carrying one.
    if (q.startsWith("#")) {
      const want = cleanTag(q);
      const prefs = getState().prefs;
      const { rows, cut } = firstOf(
        all.filter((i) => (i.tag ? !want || i.tag.startsWith(want) : i.group === "Tasks" && i.agentId && (!want || threadAnswersTag(prefs, i.agentId, want)))),
      );
      return { rows: rows.map((item) => ({ item })), cut };
    }
    // Typing searches every task once; the recent ones are among them.
    const { rows, cut } = firstOf(
      all
        .filter((i) => i.group !== "Recent" && i.group !== "Needs you")
        .map((item) => ({ item, m: itemMatch(q, item) }))
        .filter((r) => r.m)
        .sort((a, b) => b.m!.score - a.m!.score),
    );
    return { rows: rows.map(({ item, m }) => ({ item, label: m!.label, detail: m!.detail })), cut };
  }, [all, query]);
  // A "Do:" row (S142) heads the list when what's typed reads as a command.
  const doRows = useDoRows(convo === null ? query : "", ctx);
  const shown = useMemo((): Shown[] => [...doRows.items.map((item) => ({ item })), ...found], [doRows.items, found]);

  // Focus comes back to where it was (the terminal, usually) on close.
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => {
      if (was?.isConnected && document.activeElement === document.body) was.focus();
    };
  }, []);
  useEffect(() => setHover(0), [query]);
  useEffect(() => {
    list.current?.querySelector(".is-hover")?.scrollIntoView({ block: "nearest" });
  }, [hover]);

  // ⌘↩ (or ⌘-click): a thread in its own window, a file in its own app.
  // ⌥↩ (or ⌥-click): a thread in a tab of its own.
  const pick = (item: Item | undefined, e: { metaKey: boolean; ctrlKey: boolean; altKey: boolean }) => {
    if (!item || item.hold?.()) return;
    onClose();
    ((e.metaKey || e.ctrlKey ? item.openNew : e.altKey ? item.openTab : undefined) ?? item.run)();
  };

  let lastGroup = "";
  return (
    <Scrim className="scrim-palette" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <input
          ref={input}
          className="palette-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Jump to a task or project, run an action, # for a tag, or ? to search conversations…"
          aria-label="Search"
          aria-controls={convo === null ? "palette-list" : "convo-list"}
          aria-activedescendant={convo === null && shown[hover] ? `pal-${shown[hover].item.id}` : undefined}
          role="combobox"
          aria-expanded="true"
          spellCheck={false}
          onKeyDown={(e) => {
            if (convo !== null && convoKeys.current?.(e)) {
              e.preventDefault();
              e.stopPropagation();
              return;
            }
            // Tab goes into conversations with what's typed; deleting the "?" comes back.
            if (e.key === "Tab" && convo === null) setQuery(`?${query}`);
            else if (e.key === "ArrowDown") setHover((h) => Math.max(0, Math.min(h + 1, shown.length - 1)));
            else if (e.key === "ArrowUp") setHover((h) => Math.max(h - 1, 0));
            else if (e.key === "Enter") pick(shown[hover]?.item, e);
            else if (e.key === "Escape") void (doRows.escape() || onClose());
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        />
        {convo !== null && <ConvoSearch query={convo} keys={convoKeys} refocus={() => input.current?.focus()} onClose={onClose} />}
        <ul className="palette-list" id="palette-list" role="listbox" ref={list} hidden={convo !== null}>
          {shown.map(({ item, label, detail }, i) => {
            const head = !query.trim() && item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <li key={item.id} role="presentation">
                {head && <div className="palette-group">{head}</div>}
                <div
                  id={`pal-${item.id}`}
                  role="option"
                  aria-selected={i === hover}
                  className={`palette-item${i === hover ? " is-hover" : ""}${item.group === "Do" ? " is-do" : ""}${item.muted ? " is-muted" : ""}`}
                  onMouseMove={() => setHover(i)}
                  onClick={(e) => pick(item, e)}
                >
                  {item.look ? <StatusDot look={item.look} /> : <span className="palette-dot" aria-hidden />}
                  <span className="palette-label">
                    <Marked parts={hitSegments(item.label, label ?? [])} />
                  </span>
                  {item.detail && (
                    <span className="palette-detail">
                      <Marked parts={hitSegments(item.detail, detail ?? [])} />
                    </span>
                  )}
                  <span className="palette-meta">{item.meta}</span>
                  {item.keys && <kbd>{item.keys}</kbd>}
                </div>
              </li>
            );
          })}
          {shown.length === 0 && <li className="palette-empty">Nothing matches “{query}”.</li>}
        </ul>
        <footer className="palette-foot" aria-hidden>
          <span>
            <kbd>↵</kbd> Open
          </span>
          {convo === null && (
            <span>
              <kbd>⌘↵</kbd> New window
            </span>
          )}
          {convo === null && (
            <span>
              <kbd>⌥↵</kbd> New tab
            </span>
          )}
          <span>
            <kbd>Esc</kbd>
            {convo !== null && " Close"}
          </span>
          <span>
            <kbd>Tab</kbd> {convo === null ? "Search conversations" : "Scope"}
          </span>
          {convo === null && cut && <span className="palette-cut">Showing the best {SHOWN_MAX}.</span>}
        </footer>
      </div>
    </Scrim>
  );
}
