import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { byName } from "../nebula/byName";
import { due, filterIdeas, groupIdeas, isOpen, localDay, sortIdeas, type Idea, type SortBy } from "../nebula/ideaList";
import { deleteIdeas, finishIdeas, openIdeas, setDone, setIdeasFocus, useIdeas, useIdeasFocus } from "../nebula/ideas";
import { byScore, scoreOf } from "../nebula/rice";
import { colorOf, hueOf } from "../nebula/projectIcons";
import { flash, setState, sortedProjects, useAppState } from "../nebula/store";
import { freshStart } from "../nebula/park";
import { ConfirmDialog, type ConfirmDialogSpec } from "./Dialogs";
import { useOverlayKeys } from "./Overlay";
import { RailButton } from "./RailButton";
import { Empty } from "./Marks";
import { IdeaCard } from "./IdeaCard";
import { IdeaComposer } from "./IdeaComposer";
import { reducedMotion } from "../nebula/reducedMotion";
import "./ideas.css";

const UNSORTED = "unsorted";

const goes = (i: Idea) => `“${i.text.length > 120 ? `${i.text.slice(0, 120)}…` : i.text}” goes for good.`;

/** Where an idea came from, said in a few words. */
function sourceLabel(i: Idea, agentName: (id: string) => string | undefined): string | null {
  if (!i.source) return null;
  if (i.source.kind === "thread") {
    const name = i.source.agent ? agentName(i.source.agent) : undefined;
    return name ? `from ${name}` : "from a thread";
  }
  if (i.source.kind === "parked") return "parked after sitting idle";
  return { capture: "from quick capture", dispatch: "from Dispatch", ideas: null }[i.source.kind] ?? null;
}

/** Things to do that you don't want to start yet, by project, with a
 *  priority and a deadline: write them down, sort them, start one as a task
 *  or send several to Dispatch. */
export function IdeasView({ onStart, onDispatch }: { onStart: (idea: Idea) => void; onDispatch: (ideas: Idea[]) => void }) {
  const state = useAppState();
  const ideas = useIdeas();
  const projects = useMemo(() => sortedProjects(state), [state]);
  const byRepo = useMemo(() => new Map(projects.map((p) => [p.repo_path, p])), [projects]);
  const focus = useIdeasFocus();
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<"open" | "done">("open");
  const [sort, setSort] = useState<SortBy | "score">("priority");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<ConfirmDialogSpec | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useOverlayKeys(title);
  const today = localDay();

  const open = ideas.filter(isOpen);
  const late = open.filter((i) => due(i, today) === "overdue").length;
  const soon = open.filter((i) => due(i, today) === "soon").length;
  // Off again once there are none left of them, or a project is picked: its
  // ideas are all shown.
  const [dueNow, setDueNow] = useState<"overdue" | "soon" | null>(null);
  const none = !!dueNow && !(dueNow === "overdue" ? late : soon);
  useLayoutEffect(() => {
    if (none || focus !== undefined) setDueNow(null);
  }, [none, focus]);
  const only = show === "open" && !none ? dueNow : null;
  /** Every open idea there is, or every one `which` counts. */
  const showAll = (which: "overdue" | "soon" | null) => {
    setQuery("");
    setIdeasFocus(undefined);
    setShow("open");
    setDueNow(which);
  };
  const filtered = filterIdeas(ideas, { query, project: focus, show, due: only }, today);
  const shown = sort === "score" ? byScore(filtered, state.prefs.projectReach, today) : sortIdeas(filtered, sort, today);
  const groups = groupIdeas(shown, projects.map((p) => p.repo_path));
  // Only what's on the page: the bar never acts on one filtered out of sight.
  const picked = shown.filter((i) => selected.has(i.id));
  const pickedIds = picked.map((i) => i.id);
  const nameOf = (repo: string | null) => (repo === null ? "Unsorted" : (byRepo.get(repo)?.name ?? repo.split("/").pop() ?? repo));
  // Every project gets a hue on the wall: its picked color, else a steady
  // one from its name. Unsorted stays grey.
  const hueFor = (repo: string | null) => {
    if (repo === null) return null;
    const p = byRepo.get(repo);
    return (p ? colorOf(p, state.prefs.projectColors) : null) ?? hueOf(p?.name ?? repo);
  };
  const wall = useRef<HTMLDivElement>(null);
  const finish = (ids: string[]) => {
    // The keys go on from there: to the next card's words, else the page's title.
    const all = [...(wall.current?.querySelectorAll<HTMLElement>(".idea-card") ?? [])];
    const from = ids.length === 1 ? all.indexOf(document.activeElement?.closest<HTMLElement>(".idea-card") as HTMLElement) : -1;
    const next = from < 0 ? null : (all[from + 1] ?? all[from - 1]);
    void finishIdeas(ids).then((ok) => {
      if (ok && from >= 0) requestAnimationFrame(() => (next?.querySelector<HTMLElement>(".idea-text, textarea") ?? title.current)?.focus());
    });
  };
  const cardOf = (id: string) => document.querySelector<HTMLElement>(`.ideas [data-idea="${CSS.escape(id)}"]`);
  const added = (i: Idea) => {
    // It shows, whatever the page was narrowed to.
    setQuery("");
    setDueNow(null);
    if (focus !== undefined && focus !== (i.project ?? UNSORTED)) setIdeasFocus(undefined);
    requestAnimationFrame(() => {
      const card = cardOf(i.id)?.getBoundingClientRect();
      const page = wall.current?.getBoundingClientRect();
      if (card && page && card.top >= page.top && card.bottom <= page.bottom) return;
      flash(`Added to ${nameOf(i.project)}`, 5000, {
        label: "Show",
        run: () => {
          showAll(null);
          setState({ view: "ideas" });
          requestAnimationFrame(() => {
            const el = cardOf(i.id);
            el?.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
            el?.querySelector<HTMLElement>(".idea-text")?.focus({ preventScroll: true });
          });
        },
      });
    });
  };
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <section className="usage ideas" aria-labelledby="ideas-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="ideas-title" ref={title} tabIndex={-1} title="Write ideas here, or save them from quick capture or a thread.">
            Ideas
          </h1>
          <p className="usage-sub">
            {open.length ? (
              <>
                {open.length} to start
                {([["overdue", late, "overdue"], ["soon", soon, "due soon"]] as const).map(
                  ([which, n, words]) =>
                    n > 0 && (
                      <span key={which}>
                        {" · "}
                        <button
                          className={`ideas-only is-${which}${only === which ? " is-on" : ""}`}
                          aria-pressed={only === which}
                          onClick={() => showAll(only === which ? null : which)}
                          title={only === which ? "Show every idea to start" : `Show only ${n === 1 ? "the one" : `the ${n}`} ${words}`}
                        >
                          {n} {words}
                        </button>
                      </span>
                    ),
                )}
              </>
            ) : ideas.length ? "Nothing waiting to start" : "Write your first idea below"}
          </p>
        </div>
        <div className="usage-controls">
          {(ideas.length > 0 || show === "done" || query || focus) && <>
            <input
              className="ideas-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search ideas, or #tag"
              aria-label="Search ideas"
              title="Find ideas by their words, or #tag for a tag"
              spellCheck={false}
            />
            <select
              value={focus ?? ""}
              onChange={(e) => setIdeasFocus(e.target.value || undefined)}
              aria-label="Project"
              title="Show the ideas of one project, or Unsorted"
            >
              <option value="">Every project</option>
              <option value={UNSORTED}>Unsorted</option>
              {byName(projects).map((p) => (
                <option key={p.id} value={p.repo_path}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortBy | "score")}
              aria-label="Sort by"
              title="Priority: overdue first, then High to none. Deadline: the nearest first. Newest: the newest first. Score: by RICE score, as the Matrix ranks them (⇧⌘R)"
            >
              <option value="priority">By priority</option>
              <option value="deadline">By deadline</option>
              <option value="newest">Newest first</option>
              <option value="score">By score</option>
            </select>
            <div className="segmented segmented-sm" role="radiogroup" aria-label="Show">
              {(["open", "done"] as const).map((s) => (
                <button
                  key={s}
                  role="radio"
                  aria-checked={show === s}
                  className={show === s ? "is-on" : ""}
                  onClick={() => setShow(s)}
                  title={s === "open" ? "Ideas still to start" : "Ideas you've marked done or started as tasks"}
                >
                  {s === "open" ? "To start" : "Finished"}
                </button>
              ))}
            </div>
          </>}
          <button className="btn btn-sm" onClick={() => setState({ view: "sessions" })} title="Back to sessions (Esc)">
            Done
          </button>
        </div>
      </header>

      <div className="usage-body ideas-body" ref={wall}>
        {show === "open" && (
          <IdeaComposer ideas={ideas} projects={projects} focus={focus === undefined ? undefined : focus === UNSORTED ? null : focus} hueFor={hueFor} onAdded={added} />
        )}

        <div className="ideas-groups">
        {groups.map((g) => {
          const hue = hueFor(g.project);
          return (
            <section
              key={g.project ?? UNSORTED}
              className={`ideas-group${hue === null ? "" : " has-color"}${g.ideas.length < 3 ? ` is-${g.ideas.length === 1 ? "one" : "two"}` : ""}`}
              style={hue === null ? undefined : ({ "--pc": hue } as React.CSSProperties)}
              aria-label={nameOf(g.project)}
            >
              <h2>
                <span className="ideas-dot" aria-hidden />
                {nameOf(g.project)} <span className="ideas-count">{g.ideas.length}</span>
              </h2>
              <ul className={`ideas-wall${selected.size ? " is-picking" : ""}`}>
                {g.ideas.map((i) => (
                  <IdeaCard
                    key={i.id}
                    idea={i}
                    today={today}
                    projects={projects}
                    hue={hue}
                    score={scoreOf(i, state.prefs.projectReach, today)}
                    selected={selected.has(i.id)}
                    onSelect={() => toggle(i.id)}
                    onStart={onStart}
                    onDone={() => finish([i.id])}
                    onFresh={() => onStart({ ...i, text: freshStart(i).task })}
                    source={sourceLabel(i, (id) => state.agents[id]?.name)}
                    startedName={i.startedAs && i.startedAs !== "dispatch" ? state.agents[i.startedAs]?.name : undefined}
                    onDelete={() =>
                      setDialog({
                        kind: "confirm",
                        title: "Delete this idea?",
                        message: goes(i),
                        confirm: "Delete",
                        onConfirm: async () => void (await deleteIdeas([i.id])),
                      })
                    }
                  />
                ))}
              </ul>
            </section>
          );
        })}
        </div>
        {!shown.length && (ideas.length > 0 || show === "done") && (
          <Empty
            icon="bulb"
            line={
              query
                ? "No idea matches. Try other words, or another project."
                : show === "done"
                  ? "Nothing finished yet. Ideas you start or mark done move here."
                  : focus
                    ? `No ideas to start in ${nameOf(focus === UNSORTED ? null : focus)}. Write one above and it shows here.`
                    : "Every idea is done. Write a new one above and it shows here."
            }
            action={query ? { label: "Clear search", run: () => setQuery("") } : show === "done" ? { label: "Show ideas to start", run: () => setShow("open") } : focus ? { label: "Every project", run: () => setIdeasFocus(undefined) } : undefined}
          />
        )}
      </div>

      {picked.length > 0 && (
        <footer className="ideas-bar" role="toolbar" aria-label="Selected ideas">
          <span>{picked.length} selected</span>
          <button
            className="btn btn-sm btn-primary"
            onClick={() => onDispatch(picked)}
            title="Send them to Dispatch as a list: it suggests a project for each and starts the agents a few at a time"
          >
            Dispatch them
          </button>
          <button
            className="btn btn-sm"
            onClick={() => {
              if (show === "open") finish(pickedIds);
              else void setDone(pickedIds, false);
              setSelected(new Set());
            }}
            title={show === "open" ? "Mark them done without starting them" : "Back to the ideas to start"}
          >
            {show === "open" ? "Mark done" : "Reopen"}
          </button>
          <button
            className="btn btn-sm"
            onClick={() =>
              setDialog({
                kind: "confirm",
                title: `Delete ${picked.length} ${picked.length === 1 ? "idea" : "ideas"}?`,
                message: picked.length === 1 ? goes(picked[0]) : "You can't get them back after.",
                confirm: "Delete",
                onConfirm: async () => {
                  await deleteIdeas(pickedIds);
                  setSelected(new Set());
                },
              })
            }
          >
            Delete
          </button>
          <button className="link-btn" onClick={() => setSelected(new Set())}>
            Clear
          </button>
        </footer>
      )}
      {dialog && <ConfirmDialog d={dialog} onClose={() => setDialog(null)} />}
    </section>
  );
}

/** The sidebar's way in, beside Uncommitted: how many ideas wait, and how
 *  many are late. Always there, so there's somewhere to write the first one. */
export function IdeasEntry() {
  const state = useAppState();
  const open = (state.prefs.ideas ?? []).filter(isOpen);
  const today = localDay();
  const late = open.filter((i) => due(i, today) === "overdue").length;
  const on = state.view === "ideas";
  return (
    <button
      className={`side-stat${on ? " is-on" : ""}${open.length ? "" : " is-zero"}`}
      onClick={() => (on ? setState({ view: "sessions" }) : openIdeas())}
      title={`Ideas: ${open.length ? `${open.length} to start` : "none yet"}${late ? `, ${late} overdue` : ""}. Things written down to start later, by project, with a priority and a deadline (⇧⌘I)`}
    >
      <span className="side-stat-top">
        <BulbGlyph />
        {late > 0 && <span className="side-stat-badge" aria-label={`${late} overdue`} />}
      </span>
      <span className="side-stat-value">{open.length}</span>
      <span className="side-stat-label">Ideas</span>
    </button>
  );
}

/** Ideas on the app rail, with a dot while one is overdue. */
export function IdeasRailButton() {
  const state = useAppState();
  const open = (state.prefs.ideas ?? []).filter(isOpen);
  const late = open.filter((i) => due(i, localDay()) === "overdue").length;
  const on = state.view === "ideas";
  return (
    <RailButton
      label="Ideas"
      keys="⇧⌘I"
      aria="Shift+Meta+I"
      detail={`${open.length ? `${open.length} to start` : "None yet"}${late ? `, ${late} overdue` : ""}. ⌘I writes one down.`}
      on={on}
      onClick={() => (on ? setState({ view: "sessions" }) : openIdeas())}
      dot={late ? "warn" : null}
    >
      <BulbGlyph />
    </RailButton>
  );
}

/** A light bulb, in outline: Ideas. */
function BulbGlyph() {
  return (
    <svg className="bulb-glyph" width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      <path
        d="M6 12.25h4M6.5 14.5h3M6 10.5c0-1.2-.6-1.9-1.3-2.7A4.25 4.25 0 1 1 11.3 7.8c-.7.8-1.3 1.5-1.3 2.7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A project's "Ideas (N)" in its task list, when it has any. */
export function ProjectIdeas({ repo }: { repo: string }) {
  const n = useIdeas().filter((i) => isOpen(i) && i.project === repo).length;
  if (!n) return null;
  return (
    <button className="link-btn sessions-ideas" onClick={() => openIdeas(repo)} title="This project's ideas, written down to start later">
      Ideas ({n})
    </button>
  );
}
