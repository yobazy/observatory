// The Matrix (S86): what to do next, across projects. Ideas scored by reach,
// impact, confidence and your own effort (rice.ts), shown as a value-against-
// effort chart beside a ranked Do next list; the Projects tab ranks the
// projects by their backlog's value beside what's live in each. What's
// already moving (S112, riceMotion.ts) sits above Do next as In motion, and on
// the chart as rings, so "what next" counts the work in flight.
import { useEffect, useMemo, useRef, useState } from "react";
import { isOpen, localDay, type Idea } from "../nebula/ideaList";
import { finishIdeas, setScore, useIdeas } from "../nebula/ideas";
import { colorOf, hueOf } from "../nebula/projectIcons";
import { foldMotion, motionByProject, MOTION_LABEL, wipNote, type MotionItem } from "../nebula/riceMotion";
import { motionNow } from "../nebula/riceMotionState";
import { breakdown, quadrant, rank, SCALES, split, type Field } from "../nebula/rice";
import { setState, sortedProjects, useAppState } from "../nebula/store";
import { MatrixChart, type Point } from "./MatrixChart";
import { DoNext, type Row } from "./MatrixList";
import { InMotion, LandedList, motionFieldsOf, motionWords, openThread, setMotionScore } from "./MatrixMotion";
import { MatrixProjects } from "./MatrixProjects";
import { useKept } from "./useKept";
import { useOverlayKeys } from "./Overlay";
import { RailButton } from "./RailButton";
import { Breakdown, fieldsOf } from "./RiceFields";
import { modalOpen } from "../nebula/reducedMotion";

const UNSORTED = "unsorted";
const KEYS: Record<string, Field> = { r: "reach", i: "impact", c: "confidence", e: "effort" };

/** A row the cursor can be on: in motion, or an idea to start. */
type Entry = { key: string; motion: MotionItem; row?: undefined } | { key: string; row: Row; motion?: undefined };

export function MatrixView({ onStart, onDispatch }: { onStart: (idea: Idea) => void; onDispatch: (ideas: Idea[]) => void }) {
  const state = useAppState();
  const ideas = useIdeas();
  const projectReach = state.prefs.projectReach;
  const projects = useMemo(() => sortedProjects(state), [state]);
  // Kept while the app runs: coming back finds the page as you left it.
  const [tab, setTab] = useKept<"ideas" | "projects">("matrix.tab", "ideas");
  const [focus, setFocus] = useKept<string | undefined>("matrix.focus", undefined);
  const [cursor, setCursor] = useKept<string | null>("matrix.cursor", null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [keyField, setKeyField] = useState<Field | null>(null);
  const [showAllMoving, setShowAllMoving] = useState(false);
  // Focus goes to the title, so the keys below work at once and no control wears a ring.
  const title = useRef<HTMLHeadingElement>(null);
  useOverlayKeys(title);
  const today = localDay();

  const projectOf = (repo: string | null) => {
    const p = repo === null ? undefined : projects.find((x) => x.repo_path === repo);
    if (!p) return { name: repo === null ? "Unsorted" : (repo.split("/").pop() ?? repo), hue: null };
    return { name: p.name, hue: colorOf(p, state.prefs.projectColors) ?? hueOf(p.name) };
  };
  const inFocusRepo = (repo: string | null) => focus === undefined || (focus === UNSORTED ? repo === null : repo === focus);
  const inFocus = (i: Idea) => inFocusRepo(i.project);
  const shown = ideas.filter(inFocus);
  // Worked out again only when what it reads changes, not on every render.
  const { agents, worktrees, projects: allProjects, prs, machineOf } = state;
  const { threadRice, followUps, topLead } = state.prefs;
  const motion = useMemo(
    () => motionNow({ agents, worktrees, projects: allProjects, prs, machineOf, prefs: { ideas, threadRice, projectReach, followUps, topLead } }, today),
    [agents, worktrees, allProjects, prs, machineOf, ideas, threadRice, projectReach, followUps, topLead, today],
  );
  const fold = foldMotion(motion.items.filter((m) => inFocusRepo(m.project)), 3);
  // What the list shows: rings and the cursor go over these.
  const moving = showAllMoving ? [...fold.shown, ...fold.folded] : fold.shown;
  const landed = motion.landed.filter((l) => inFocusRepo(l.idea.project));
  const movingBy = motionByProject(motion.items);
  const wipOf = (repo: string | null) => wipNote(movingBy.get(repo)?.count ?? 0, projectOf(repo).name);
  const ranked = rank(shown, projectReach, today);
  const at = split(ranked.map((r) => r.score));
  const rows: Row[] = ranked.map((r, n) => ({ idea: r.idea, score: r.score, quadrant: quadrant(r.score, at), rank: n + 1 }));
  const scoredIds = new Set(ranked.map((r) => r.idea.id));
  const unscored: Row[] = shown
    .filter((i) => isOpen(i) && !scoredIds.has(i.id))
    .map((idea) => ({ idea, score: null, quadrant: null, rank: null }));
  const order = [...rows, ...unscored];
  const quadrantOf = (m: MotionItem) => (m.score ? quadrant(m.score, at) : null);
  const rings: Point[] = moving.flatMap((m) =>
    m.score
      ? [
          {
            id: m.key,
            value: m.score.value,
            effort: m.score.effort,
            hue: projectOf(m.project).hue,
            suggested: m.score.suggested,
            rank: 0,
            ring: true,
            due: m.score.time.why,
            text: m.text,
            project: `${projectOf(m.project).name} · in motion, ${motionWords(m)}`,
            quadrant: quadrantOf(m)!,
            breakdown: breakdown(m.score),
          },
        ]
      : [],
  );
  const points: Point[] = rows.map((r) => ({
    id: r.idea.id,
    value: r.score!.value,
    effort: r.score!.effort,
    hue: projectOf(r.idea.project).hue,
    suggested: r.score!.suggested,
    rank: r.rank!,
    due: r.score!.time.why,
    text: r.idea.text,
    project: projectOf(r.idea.project).name,
    quadrant: r.quadrant!,
    breakdown: breakdown(r.score!),
  }));
  const quick = rows.filter((r) => r.quadrant === "quick").length;
  const entries: Entry[] = [...moving.map((m) => ({ key: m.key, motion: m })), ...order.map((r) => ({ key: r.idea.id, row: r }))];
  const allRanked = useMemo(() => rank(ideas, projectReach, today), [ideas, projectReach, today]);

  // The cursor stays on a row that's shown; the first one when it isn't.
  const cursorEntry = entries.find((e) => e.key === cursor) ?? null;
  const cursorRow = cursorEntry?.row ?? null;
  // Under the chart: the row with the cursor worked out, else the top one.
  const shownRow = cursorEntry?.motion ? null : (cursorRow ?? rows[0] ?? null);
  const shownMotion = cursorEntry?.motion ?? null;

  // ↑/↓ through the rows, R I C E then a digit to set a field, ↵ to start
  // an idea or open a thread in motion.
  const keys = useRef({ entries, cursorEntry, keyField, tab });
  keys.current = { entries, cursorEntry, keyField, tab };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement) return;
      if (e.metaKey || e.ctrlKey || e.altKey || modalOpen()) return;
      const k = keys.current;
      if (k.tab !== "ideas" || !k.entries.length) return;
      const idx = k.cursorEntry ? k.entries.indexOf(k.cursorEntry) : -1;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        // Off any button, so ↵ starts the row rather than pressing it, and off a dot, which isn't the one selected now.
        const at = document.activeElement;
        if (at instanceof HTMLButtonElement || at instanceof SVGElement) at.blur();
        const next = e.key === "ArrowDown" ? Math.min(k.entries.length - 1, idx + 1) : Math.max(0, idx < 0 ? 0 : idx - 1);
        setCursor(k.entries[next].key);
        setKeyField(null);
        return;
      }
      if (!k.cursorEntry) return;
      const { row, motion: m } = k.cursorEntry;
      if (e.key === "Escape" && k.keyField) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setKeyField(null);
      } else if (e.key === "Enter" && !(t instanceof HTMLButtonElement && !t.matches(".mx-row.is-cursor .mx-row-text"))) {
        // A button you've tabbed to does its own thing: another row's selects that row, it doesn't start this one.
        e.preventDefault();
        if (m) openThread(m.thread.id);
        else onStart(row.idea);
      } else if (KEYS[e.key.toLowerCase()] && !e.shiftKey) {
        e.preventDefault();
        setKeyField(KEYS[e.key.toLowerCase()]);
      } else if (k.keyField && /^[1-5]$/.test(e.key)) {
        e.preventDefault();
        const step = SCALES[k.keyField][Number(e.key) - 1];
        if (step) void (m ? setMotionScore(m, k.keyField, step.value) : setScore(row.idea.id, k.keyField, step.value));
        setKeyField(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onStart]);

  // Marked done as in Ideas; its button goes with its row, so the keys go to the title.
  const finish = (ids: string[]) =>
    void finishIdeas(ids).then((ok) => {
      if (ok) requestAnimationFrame(() => document.activeElement === document.body && title.current?.focus());
    });

  const picked = shown.filter((i) => ticked.has(i.id) && isOpen(i));
  const focusName = focus === undefined ? null : focus === UNSORTED ? "Unsorted" : projectOf(focus).name;

  return (
    <section className="usage matrix" aria-labelledby="matrix-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="matrix-title" ref={title} tabIndex={-1} title="Your open ideas by value for your time. Write them down in Ideas (⌘I), then score them here.">
            Matrix
          </h1>
          <p className="usage-sub">
            {tab === "projects"
              ? "Which project: ranked by the value of its best three ideas, beside what's live there"
              : rows.length || unscored.length || moving.length
                ? [
                    fold.shown.length + fold.folded.length && `${fold.shown.length + fold.folded.length} in motion`,
                    rows.length && `${rows.length} scored`,
                    quick && `${quick} quick win${quick === 1 ? "" : "s"}`,
                    unscored.length && `${unscored.length} unscored`,
                    focusName && `in ${focusName}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "No open ideas"}
          </p>
        </div>
        <div className="usage-controls">
          <div className="segmented segmented-sm" role="tablist" aria-label="Matrix of">
            {(["ideas", "projects"] as const).map((v) => (
              <button
                key={v}
                role="tab"
                aria-selected={tab === v}
                className={tab === v ? "is-on" : ""}
                onClick={() => setTab(v)}
                title={v === "ideas" ? "Which task: the matrix and Do next" : "Which project: ranked by backlog value"}
              >
                {v === "ideas" ? "Ideas" : "Projects"}
              </button>
            ))}
          </div>
          {tab === "ideas" && (
            <select value={focus ?? ""} onChange={(e) => setFocus(e.target.value || undefined)} aria-label="Project" title="Show one project's ideas, or every project's">
              <option value="">Every project</option>
              <option value={UNSORTED}>Unsorted</option>
              {projects.map((p) => (
                <option key={p.id} value={p.repo_path}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <button className="btn btn-sm" onClick={() => setState({ view: "sessions" })} title="Back to sessions (Esc)">
            Done
          </button>
        </div>
      </header>

      {tab === "projects" ? (
        <div className="usage-body">
          <MatrixProjects
            state={state}
            projects={projects}
            ideas={ideas}
            ranked={allRanked}
            motion={motion.items}
            today={today}
            onOpen={(key) => {
              setFocus(key);
              setTab("ideas");
            }}
          />
        </div>
      ) : (
        <div className="usage-body mx-body">
          <div className="mx-left">
            {!rows.length && unscored.length > 0 && (
              <p>Choose an unscored idea and set impact, confidence and effort to place it on the matrix.</p>
            )}
            <MatrixChart points={[...points, ...rings]} split={at} selected={cursorEntry?.key ?? null} onSelect={(id) => (setCursor(id), setKeyField(null))} />
            <p
              className="mx-legend"
              title={`${at.median ? "Split at the median of what's scored." : "Split at value 5 and an hour or two, until six are scored."} Hover a dot for its score.`}
            >
              <span className="mx-key">
                <span className="mx-swatch" aria-hidden />
                scored
              </span>
              <span className="mx-key">
                <span className="mx-swatch is-soft" aria-hidden />
                suggested, or the project&apos;s Reach
              </span>
              <span className="mx-key" title="Already moving: value for the effort you have left on it">
                <span className="mx-swatch is-ring" aria-hidden />
                in motion
              </span>
              <span className="mx-key" title="Its score is ×1.5 when due within a few days, ×2 when overdue">
                <span className="mx-swatch is-due" aria-hidden />
                due soon
                <span className="mx-swatch is-due is-overdue" aria-hidden />
                overdue
              </span>
            </p>
            {shownMotion && (
              <div className="mx-focus" aria-live="polite">
                <span className="mx-focus-head">In motion · {shownMotion.motion === "idle" ? motionWords(shownMotion) : MOTION_LABEL[shownMotion.motion]}</span>
                <span className="mx-focus-text">{shownMotion.text}</span>
                {shownMotion.score ? (
                  <Breakdown score={shownMotion.score} soft={motionFieldsOf(shownMotion, projectReach).soft} />
                ) : (
                  <span className="mx-focus-none">Not on the matrix yet: give it an impact, a confidence and the effort you have left on it.</span>
                )}
              </div>
            )}
            {shownRow && (
              <div className="mx-focus" aria-live="polite">
                <span className="mx-focus-head">{shownRow !== cursorRow ? "Up next" : shownRow.rank === null ? "Unscored" : `Number ${shownRow.rank}`}</span>
                <span className="mx-focus-text">{shownRow.idea.text}</span>
                {shownRow.score ? (
                  <Breakdown score={shownRow.score} soft={fieldsOf(shownRow.idea, projectReach).soft} />
                ) : (
                  <span className="mx-focus-none">Not on the matrix yet: give it an impact, a confidence and an effort.</span>
                )}
              </div>
            )}
          </div>
          <DoNext
            rows={rows}
            unscored={unscored}
            focus={focus}
            cursor={cursorEntry?.key ?? null}
            onCursor={(id) => {
              setCursor(id);
              setKeyField(null);
            }}
            ticked={ticked}
            onTick={(id) =>
              setTicked((s) => {
                const next = new Set(s);
                if (!next.delete(id)) next.add(id);
                return next;
              })
            }
            keyField={keyField}
            projectReach={projectReach}
            today={today}
            projectOf={projectOf}
            onStart={onStart}
            onDone={finish}
            wipOf={wipOf}
            before={
              <InMotion
                items={fold.shown}
                folded={fold.folded}
                showAll={showAllMoving}
                onShowAll={setShowAllMoving}
                focus={focus}
                suggestsBelow={unscored.length > 0}
                cursor={cursorEntry?.key ?? null}
                onCursor={(key) => {
                  setCursor(key);
                  setKeyField(null);
                }}
                keyField={keyField}
                projectReach={projectReach}
                projectOf={projectOf}
                quadrantOf={quadrantOf}
                onDone={finish}
              />
            }
            after={<LandedList landed={landed} projectOf={projectOf} onDone={finish} />}
          />
        </div>
      )}

      {tab === "ideas" && picked.length > 0 && (
        <footer className="ideas-bar" role="toolbar" aria-label="Ticked ideas">
          <span>{picked.length} ticked</span>
          <button
            className="btn btn-sm btn-primary"
            onClick={() => {
              onDispatch(picked);
              setTicked(new Set());
            }}
            title="Send them to Dispatch as a list: it suggests a project for each and starts the agents a few at a time"
          >
            Send to Dispatch
          </button>
          <button className="link-btn" onClick={() => setTicked(new Set())}>
            Clear
          </button>
        </footer>
      )}
    </section>
  );
}

/** The Matrix on the app rail, with a dot while a quick win waits. */
export function MatrixRailButton() {
  const state = useAppState();
  const on = state.view === "matrix";
  const ranked = rank(useIdeas(), state.prefs.projectReach, localDay());
  const top = ranked[0];
  return (
    <RailButton
      label="Matrix"
      keys="⇧⌘R"
      aria="Shift+Meta+R"
      detail={top ? `Do next: ${top.idea.text}` : "What to do next, across projects: your ideas scored by value for your time."}
      on={on}
      onClick={() => setState((s) => ({ view: s.view === "matrix" ? "sessions" : "matrix" }))}
    >
      <MatrixGlyph />
    </RailButton>
  );
}

/** Four quadrants and a dot in the top left: the Matrix. */
export function MatrixGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <path d="M2.5 2v11.5H14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.25 3v9M3.5 7.75h9.5" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="1.5 1.5" opacity="0.7" />
      <circle cx="5.4" cy="4.9" r="1.6" fill="currentColor" />
    </svg>
  );
}
