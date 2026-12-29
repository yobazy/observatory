import { chatRows } from "../nebula/chatPlan";
import { BalancePlan } from "./BalancePlan";
import { DispatchMachine } from "./DispatchMachine";
import { PlanEdit } from "./PlanEdit";
import { DispatchSchedule } from "./DispatchSchedule";
import { treeName } from "../nebula/copies";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { byName } from "../nebula/byName";
import { runRouter } from "../nebula/client";
import { useCards } from "../nebula/cards";
import { dispatchPlan } from "../nebula/batch";
import { kickBatches } from "../nebula/batchRunner";
import { appendItems, type DispatchItem } from "../nebula/dispatch";
import {
  MODES,
  TARGETS,
  buildRouterPrompt,
  handOffPlan,
  parsePlan,
  previewReply,
  retarget,
  routerCards,
  validatePlan,
  withChat,
  withMode,
  defaultMode,
  type Mode,
  type OpenSession,
  type PlanTask,
  type RouteContext,
  type RouterWorktree,
  type Target,
} from "../nebula/router";
import { flash, getState, setState, sortedProjects, useAppState } from "../nebula/store";
import { addIdea, markStarted } from "../nebula/ideas";
import { inOwnProjects } from "../nebula/ideaDispatch";
import { listedRepo } from "../nebula/ideaProject";
import { followsUpText, pastState, pastThreadsFor, useThreadIndex } from "../nebula/threadIndex";

const TARGET_LABEL: Record<Target, string> = { project: "Project", home: "Home", you: "You" };
const MODE_LABEL: Record<Mode, string> = {
  new_worktree: "New worktree",
  existing_worktree: "Existing worktree",
  existing_chat: "Follow up in a chat",
};

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Routing = { kind: "routing" } | { kind: "error"; error: string } | { kind: "ready" };

/** A worktree the router was told of, by the name the lists have it under. */
const nameOf = (id: string, branch: string) => {
  const wt = getState().worktrees[id];
  return wt ? treeName(wt) : branch;
};

/** What the router sees of the app: worktrees, open sessions and cards,
 *  as plain data for router.ts. */
function useRouteContext(items: DispatchItem[]): RouteContext {
  const s = useAppState();
  const allCards = useCards();
  const index = useThreadIndex();
  return useMemo(() => {
    const worktrees: RouterWorktree[] = Object.values(s.worktrees).map((w) => ({
      id: w.id,
      projectId: w.project_id,
      branch: w.branch,
      isMain: w.is_main,
    }));
    const sessions: OpenSession[] = Object.values(s.agents)
      .filter((a) => !a.archived && s.worktrees[a.worktree_id])
      .sort((a, b) => b.status_changed_at - a.status_changed_at)
      .map((a) => {
        const wt = s.worktrees[a.worktree_id];
        return {
          id: a.id,
          name: a.name,
          projectId: wt.project_id,
          worktreeId: wt.id,
          branch: wt.branch,
          kind: a.custom_harness ?? a.kind,
          status: a.status,
          recentPrompts: a.recent_prompts.map((p) => p.text),
        };
      });
    const projects = Object.values(s.projects).map((p) => ({ id: p.id, name: p.name, path: p.repo_path }));
    const routerItems = items.map(({ id, text, context }) => ({ id, text, context }));
    // Past threads matching the items, beside the open sessions; only ones
    // nebula still has, in a project that's still here.
    const known = Object.fromEntries(
      Object.entries(index).filter(([id, e]) => s.agents[id] && s.projects[e.projectId]),
    );
    return {
      items: routerItems,
      cards: routerCards(allCards, projects, worktrees),
      worktrees,
      projects,
      sessions,
      pastThreads: pastThreadsFor(routerItems, known, new Set(sessions.map((x) => x.id))),
    };
  }, [s.worktrees, s.agents, s.projects, allCards, items, index]);
}

/** The router's plan for the list, every task editable, before anything
 *  runs. Dispatch turns the confirmed plan into a batch (batch.ts), which
 *  batchRunner.ts launches within the caps. */
export function RouteReview({ items, onBack, onClose, onChatDispatch, explain, instruction }: {
  items: DispatchItem[];
  onBack: () => void;
  onClose: () => void;
  /** Chat items are drafts until dispatch. Return the batch to the chat instead of leaving for the board. */
  onChatDispatch?: (batchId: string) => void;
  explain?: boolean;
  instruction?: string;
}) {
  const [words, type] = useState(instruction ?? "");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const state = useAppState();
  const allCards = useCards();
  const ctx = useRouteContext(items);
  const [routing, setRouting] = useState<Routing>({ kind: "routing" });
  const [tasks, setTasks] = useState<PlanTask[]>([]);
  // Each run's number: a reply from a run since retried is dropped.
  const run = useRef(0);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const route = useCallback(async () => {
    const n = ++run.current;
    setRouting({ kind: "routing" });
    const c = ctxRef.current;
    try {
      const prompt = buildRouterPrompt(c.items, c.cards, c.sessions, c.pastThreads, c.projects);
      const reply = await runRouter(prompt, () => previewReply(c.items, c.cards, c.sessions, c.pastThreads));
      if (n !== run.current) return;
      const parsed = parsePlan(reply, ctxRef.current);
      if (!parsed.ok) return setRouting({ kind: "error", error: parsed.error });
      const s = getState();
      const repoOf = (id: string) => listedRepo(s, s.projects[id]?.repo_path ?? null);
      // An idea is under a project already: the router doesn't move it.
      setTasks(
        inOwnProjects(
          onChatDispatch ? chatRows(itemsRef.current, parsed.plan.tasks) : parsed.plan.tasks,
          itemsRef.current,
          (repo) => sortedProjects(s).find((p) => p.repo_path === repo)?.id ?? null,
          (id, repo) => repoOf(id) === listedRepo(s, repo),
          ctxRef.current,
        ),
      );
      setRouting({ kind: "ready" });
    } catch (e) {
      if (n === run.current) setRouting({ kind: "error", error: errText(e) });
    }
  }, []);

  useEffect(() => {
    void route();
    return () => {
      // Closing mid-route drops the reply.
      run.current++;
    };
  }, [route]);

  const check = useMemo(() => validatePlan({ tasks }, ctx), [tasks, ctx]);
  const issuesFor = (id: string) => check.issues.filter((i) => i.taskIds.includes(id));
  const projects = sortedProjects(state);
  const home = ctx.cards.find((c) => c.isHome);
  const itemText = new Map(items.map((i) => [i.id, i.text]));
  const update = (id: string, change: (t: PlanTask) => PlanTask) =>
    setTasks((ts) => ts.map((t) => {
      if (t.id !== id) return t;
      const next = change(t);
      if (next.policy && (next.projectId !== t.projectId || next.target !== t.target || next.mode === "existing_chat"))
        return { ...next, policy: { ...next.policy, provider: undefined, learn: undefined } };
      return next;
    }));

  function dispatch() {
    if (words.trim() || !check.canDispatch || missing) return;
    if (onChatDispatch) {
      const used = new Set(tasks.flatMap(task => task.sourceItemIds));
      appendItems(items.filter(item => used.has(item.id)));
    }
    const batch = dispatchPlan(handOffPlan({ tasks }), items, allCards);
    // Started only now: closing this any sooner leaves the ideas as they were.
    const ideas = batch.tasks.flatMap((t) => t.ideaIds ?? []);
    if (ideas.length) void markStarted(ideas, "dispatch");
    const listed = batch.tasks.filter((t) => t.state === "listed").length;
    const n = batch.tasks.length - listed;
    if (!onChatDispatch) flash(
      `Dispatching ${n} ${n === 1 ? "task" : "tasks"}${listed ? `; ${listed} stay${listed === 1 ? "s" : ""} on your list` : ""}`,
    );
    kickBatches();
    if (onChatDispatch) onChatDispatch(batch.id);
    else setState({ view: "dispatch" });
    onClose();
  }

  const missing = tasks.some((t, i) => t.policy?.after && !tasks.slice(0, i).some(prev =>
    prev.id === t.policy?.after && (!t.policy.verified || (prev.mode === "new_worktree" && prev.projectId &&
      !state.machineOf[prev.projectId] && allCards[prev.projectId]?.policy !== "shared"))));
  const blocked = check.issues.length + Number(missing);

  return (
    <div className="dialog dispatch route-review" role="dialog" aria-modal="true" aria-labelledby="route-title">
      <h2 ref={heading} tabIndex={-1} id="route-title">Route {items.length === 1 ? "1 item" : `${items.length} items`}</h2>
      {explain && routing.kind === "ready" && (
        <p className="dialog-note">Check the destinations below. Balance suggests machines and plans. Use Schedule to change timing or reserve capacity. Dispatch adds only these items to your list.</p>
      )}
      {routing.kind === "ready" && <PlanEdit tasks={tasks} words={words} type={type} change={setTasks} />}
      {routing.kind === "ready" && <BalancePlan tasks={tasks} change={setTasks} />}

      {routing.kind === "routing" ? (
        <p className="route-status" role="status">
          <span className="orbit" aria-hidden /> Routing the list…
        </p>
      ) : routing.kind === "error" ? (
        <div className="route-status route-failed" role="alert">
          <p className="dialog-error">Couldn't route the list: {routing.error}</p>
          <p className="dialog-note">Nothing was started.</p>
        </div>
      ) : (
        <ol className="route-tasks" aria-label="Tasks">
          {tasks.map((t, index) => {
            const own = issuesFor(t.id);
            const worktrees = ctx.worktrees.filter((w) => w.projectId === t.projectId);
            const chats = ctx.sessions.filter((s) => s.projectId === t.projectId);
            const pastChats = (ctx.pastThreads ?? []).filter((p) => p.projectId === t.projectId);
            const card = ctx.cards.find((c) => c.projectId === t.projectId);
            return (
              <li key={t.id} className={`route-task${own.length ? " has-issue" : ""}`}>
                <small>Task {index + 1}</small>
                <textarea
                  className="task-box route-text"
                  rows={2}
                  value={t.text}
                  onChange={(e) => update(t.id, (x) => ({ ...x, text: e.target.value }))}
                  aria-label="Task prompt"
                />
                {t.sourceItemIds.length > 0 && (
                  <span className="route-from">
                    From {t.sourceItemIds.map((id) => `“${itemText.get(id) ?? id}”`).join(" + ")}
                  </span>
                )}

                <div className="route-row">
                  <div className="segmented segmented-sm" role="radiogroup" aria-label="Target">
                    {TARGETS.map((target) => (
                      <button
                        type="button"
                        key={target}
                        role="radio"
                        aria-checked={t.target === target}
                        className={t.target === target ? "is-on" : ""}
                        onClick={() => t.target !== target && update(t.id, (x) => retarget(x, target, undefined, ctx))}
                      >
                        {TARGET_LABEL[target]}
                      </button>
                    ))}
                  </div>

                  {t.target === "project" && (
                    <select
                      className="route-select"
                      value={t.projectId ?? ""}
                      onChange={(e) => update(t.id, (x) => retarget(x, "project", e.target.value || undefined, ctx))}
                      aria-label="Project"
                    >
                      <option value="">Pick a project…</option>
                      {t.projectId && !projects.some((p) => p.id === t.projectId) && state.projects[t.projectId] &&
                        <option value={t.projectId}>{state.projects[t.projectId].name} · {state.machineOf[t.projectId]}</option>}
                      {byName(projects).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                          {ctx.cards.some((c) => c.projectId === p.id) ? "" : " (no card)"}
                        </option>
                      ))}
                    </select>
                  )}
                  {t.target === "project" && t.projectId && (
                    <select
                      className="route-select"
                      value={t.mode ?? ""}
                      onChange={(e) => update(t.id, (x) => withMode(x, e.target.value as Mode, ctx))}
                      aria-label="How it runs"
                    >
                      {!t.mode && <option value="">How it runs…</option>}
                      {MODES.map((m) => (
                        <option key={m} value={m}>
                          {MODE_LABEL[m]}
                        </option>
                      ))}
                    </select>
                  )}
                  {t.target === "project" && t.projectId && t.mode === "existing_worktree" && (
                    <select
                      className="route-select"
                      value={t.worktreeId ?? ""}
                      onChange={(e) => update(t.id, (x) => ({ ...x, worktreeId: e.target.value || undefined }))}
                      aria-label="Worktree"
                    >
                      <option value="">Pick a worktree…</option>
                      {worktrees.map((w) => (
                        <option key={w.id} value={w.id}>
                          {nameOf(w.id, w.branch)}
                          {w.isMain ? " (main checkout)" : ""}
                        </option>
                      ))}
                    </select>
                  )}
                  {t.target === "project" && t.projectId && t.mode === "existing_chat" && (
                    <select
                      className="route-select"
                      value={t.sessionId ?? ""}
                      onChange={(e) => update(t.id, (x) => withChat(x, e.target.value || undefined, ctx))}
                      aria-label="Chat"
                    >
                      <option value="">{chats.length || pastChats.length ? "Pick a chat…" : "No open chats here"}</option>
                      {chats.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} · {nameOf(s.worktreeId, s.branch)} · {s.status}
                        </option>
                      ))}
                      {pastChats.length > 0 && (
                        <optgroup label="Past threads">
                          {pastChats.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.title} · {p.branch || "no branch"} · {pastState(p)}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  )}
                </div>

                {t.target === "project" && t.mode === "existing_chat" && t.past && t.projectId && (
                  <p className={`route-past${t.past.archived ? " is-archived" : ""}`}>
                    {followsUpText(t.past)}
                    {t.past.archived ? ". Dispatch reopens it." : "."}{" "}
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => update(t.id, (x) => (x.projectId ? withMode(x, defaultMode(x.projectId, ctx).mode!, ctx) : x))}
                      title="Start a new thread for this instead"
                    >
                      New thread instead
                    </button>
                  </p>
                )}

                {t.target === "project" && t.projectId && t.mode !== "existing_chat" &&
                  <DispatchMachine task={t} move={(id) => update(t.id, (x) => retarget(x, "project", id, ctx))} />}
                <DispatchSchedule task={t} earlier={tasks.slice(0, index)} change={(policy) => update(t.id, (x) => ({ ...x, policy }))} />
                <div className="route-row route-meta">
                  <label className="route-check">
                    <input
                      type="checkbox"
                      checked={t.planCheckpoint}
                      onChange={(e) => update(t.id, (x) => ({ ...x, planCheckpoint: e.target.checked }))}
                    />
                    Stop for my OK on its plan
                  </label>
                  <span className="route-note">
                    {t.target === "home"
                      ? home
                        ? `Runs in Home (${home.name}).`
                        : "No Home is set yet: pick one from the sidebar."
                      : t.target === "you"
                        ? home?.canSchedule
                          ? "Home books time for it."
                          : "Stays on your list."
                        : t.skill && card?.skills.includes(t.skill)
                          ? `Uses the ${t.skill} skill.`
                          : card?.policy === "shared"
                            ? `Main checkout: at most ${card.concurrency} at once.`
                            : ""}
                  </span>
                  <button
                    type="button"
                    className="link-btn route-later"
                    onClick={() => {
                      const repo = t.target === "project" && t.projectId ? (getState().projects[t.projectId]?.repo_path ?? null) : null;
                      void addIdea(t.text, repo, { kind: "dispatch" }).then((made) => {
                        if (!made) return;
                        setTasks((ts) => ts.filter((x) => x.id !== t.id));
                        flash("Saved to Ideas");
                      });
                    }}
                    title="Not now: take it off this plan and keep it in Ideas, under its project, to start later"
                  >
                    Not now
                  </button>
                  <button
                    type="button"
                    className="icon-btn route-remove"
                    onClick={() => setTasks((ts) => ts.filter((x) => x.id !== t.id))}
                    title="Remove task"
                    aria-label={`Remove task ${t.text}`}
                  >
                    ×
                  </button>
                </div>

                {t.question && <p className="route-question">Router asks: {t.question}</p>}
                {t.needsChoice && (
                  <p className="route-unsure">
                    {t.choiceNote ? `${t.choiceNote} Pick where this goes.` : "The router wasn't sure where this goes. Check the target and project."}
                  </p>
                )}
                {own.map((i) => (
                  <p key={i.message} className="dialog-error route-issue">
                    {i.message}
                  </p>
                ))}
              </li>
            );
          })}
        </ol>
      )}

      {routing.kind === "ready" && check.unrouted.length > 0 && (
        <p className="dialog-note">
          Not in any task: {check.unrouted.map((id) => `“${itemText.get(id) ?? id}”`).join(", ")}.
        </p>
      )}

      {missing && <p className="dialog-error">Choose an earlier task. Verified merges require a new local worktree in an isolated project.</p>}
      <footer className="dialog-foot">
        <span className="hint">
          {routing.kind !== "ready"
            ? ""
            : !tasks.length
              ? "No tasks left."
              : blocked
                ? `${blocked} ${blocked === 1 ? "thing" : "things"} to fix before dispatching`
                : `${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}, nothing started yet`}
        </span>
        <button type="button" className="btn" onClick={onBack}>
          Back
        </button>
        {routing.kind === "error" ? (
          <button type="button" className="btn btn-primary" onClick={() => void route()} autoFocus>
            Retry
          </button>
        ) : (
          <>
            {routing.kind === "ready" && (
              <button type="button" className="btn" onClick={() => void route()} title="Ask the router again">
                Re-route
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={routing.kind !== "ready" || !!words.trim() || !check.canDispatch || missing}
              onClick={dispatch}
            >
              Dispatch
            </button>
          </>
        )}
      </footer>
    </div>
  );
}
