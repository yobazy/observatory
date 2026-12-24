// Stages (S92): every agent branch across projects, in a column for where it
// is (stages.ts): working, needs you, in review, ready, merged, quiet. A card
// per branch opens its thread; Merged cards offer the cleanup the policy in
// Settings › Old worktrees would do (cleanupPolicy.ts).
import { SharedBoard } from "./SharedBoard";
import { useTaskReports } from "../nebula/sharedTaskStore";
import { lane as taskLane } from "../nebula/sharedTasks";
import { useMemo, useRef, useState } from "react";
import { needsForce } from "../nebula/actions";
import { holdsPrWork } from "../nebula/autoclean";
import { useAutoclean } from "../nebula/autocleanNote";
import { evaluate, type Verdict } from "../nebula/cleanupPolicy";
import { gitKeeps } from "../nebula/cleanupRunner";
import { cleanUp } from "../nebula/prs";
import { columns, filterCards, prTone, prWord, STAGES, tagsOn, type Stage, type StageCard, type StagePr } from "../nebula/stages";
import { cardsOf } from "../nebula/stagesNow";
import { itemOf, stageIn } from "../nebula/itemsNow";
import { asOne } from "../nebula/workItems";
import { ItemLine, ReviewOpen } from "./StageLine";
import { flash, getState, setState, sortedProjects, useAppState, type State } from "../nebula/store";
import { relativeTime, statusLine } from "../nebula/status";
import { ConfirmDialog, type ConfirmDialogSpec } from "./Dialogs";
import { useOverlayKeys } from "./Overlay";
import { AgentIcon } from "./AgentIcon";
import { ProjectIcon } from "./ProjectIcon";
import { RailButton } from "./RailButton";
import { AgentDot } from "./StatusDot";
import "../stages.css";
import { Empty, newTask, ToneMark, type MarkKind } from "./Marks";

/** Merged branches on this machine the cleanup policy would remove now, or why each stays. */
function mergedVerdicts(s: State, now: number): Map<string, Verdict> {
  const policy = { on: true, merged: true, idleDays: null, keepWhen: s.prefs.cleanup?.keepWhen };
  const verdicts = evaluate({ ...s, pinned: s.prefs.pinnedTasks }, policy, now).filter((v) => !s.machineOf[v.worktreeId]);
  return new Map(verdicts.map((v) => [v.worktreeId, v]));
}

/** Clean up merged branches the way the policy does: git's last word, then
 *  the worktree and its branch; `force` once you've said to drop what git
 *  won't on its own (files it ignores, the app's own among them). */
async function cleanUpMerged(ids: string[], force: boolean) {
  for (const id of ids) {
    const s = getState();
    const wt = s.worktrees[id];
    const v = mergedVerdicts(s, Date.now()).get(id);
    if (!wt) continue;
    if (!v || v.keep) {
      flash(`Kept ${wt.branch}: ${v?.keep ?? "its PR no longer reads as merged here"}`);
      continue;
    }
    const keep = await gitKeeps(wt, { head: v.head, merged: true, anyLocalFiles: (s.prefs.cleanup?.keepWhen ?? "any-local-files") === "any-local-files" });
    if (keep) {
      flash(`Kept ${wt.branch}: ${keep}`);
      continue;
    }
    await cleanUp(wt, force, true, `Cleaned up ${wt.branch}: its PR merged`);
  }
}

const ALL = "";

export function StagesView() {
  const { stagePage } = useAppState();
  return stagePage === "tasks" || stagePage === "mine" ? <SharedBoard mine={stagePage === "mine"} /> : <Branches />;
}

function Branches() {
  const state = useAppState();
  const [project, setProject] = useState(ALL);
  const [lane, setLane] = useState("");
  const [tag, setTag] = useState(ALL);
  const [dialog, setDialog] = useState<ConfirmDialogSpec | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useOverlayKeys(title);
  const now = state.minute * 60_000 || Date.now();
  const all = useMemo(() => cardsOf(state, now), [state, now]);
  const verdicts = useMemo(() => mergedVerdicts(state, now), [state, now]);
  const shown = filterCards(all, { project, tag });
  const cols = columns(shown);
  const tags = tagsOn(all);
  const inCards = new Set(all.map((c) => c.project));
  const projects = sortedProjects(state).filter((p) => inCards.has(p.id));
  const canGo = cols.merged.filter((c) => verdicts.get(c.worktree)?.keep === null);

  // As the PR line's Clean up (Pr.tsx): git refusing a checkout that holds
  // files it won't drop on its own earns the offer to clean up anyway.
  const askCleanUp = (cards: StageCard[], force = false) =>
    setDialog({
      kind: "confirm",
      title: cards.length === 1 ? `Clean up ${cards[0].branch}?` : `Clean up ${cards.length} merged branches?`,
      message: force
        ? "Git won't remove the checkout on its own: it holds files git ignores or doesn't track. Nothing uncommitted or unpushed was found. Cleaning up anyway deletes them."
        : `${cards.length === 1 ? "Its pull request is merged" : `Their pull requests are merged (${cards.map((c) => c.branch).join(", ")})`}. This deletes ${cards.length === 1 ? "the worktree, its sessions and the local branch" : "each worktree, its sessions and its local branch"}; the remote is left as it is. Git is asked first, and anything uncommitted or unpushed keeps a branch.`,
      confirm: force ? "Clean up anyway" : "Clean up",
      onConfirm: async () => {
        try {
          await cleanUpMerged(cards.map((c) => c.worktree), force);
        } catch (e) {
          if (!force && needsForce(e)) {
            askCleanUp(cards, true);
            return false;
          }
          throw e;
        }
      },
    });

  const n = (k: Stage) => cols[k].length;
  const sub = shown.length
    ? [
        `${shown.length} ${shown.length === 1 ? "branch" : "branches"}`,
        n("needs") && `${n("needs")} need${n("needs") === 1 ? "s" : ""} you`,
        n("ready") && `${n("ready")} ready to merge`,
        n("quiet") && `${n("quiet")} quiet`,
      ]
        .filter(Boolean)
        .join(" · ")
    : all.length
      ? "No branches match the filter."
      : "0 branches";

  return (
    <section className="usage stages" aria-labelledby="stages-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="stages-title" ref={title} tabIndex={-1} title="Every agent branch by where it is: working, needing you, in review, ready, merged or quiet. A task started in a new worktree shows here.">
            Stages
          </h1>
          <p className="usage-sub">{sub}</p>
        </div>
        <div className="usage-controls">
          <button className="btn btn-sm" onClick={() => setState({ stagePage: "tasks" })}>Task board</button>
          <button className="btn btn-sm" onClick={() => setState({ stagePage: "mine" })}>My Tasks</button>
          <select value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project" title="Show one project's branches, or every project's">
            <option value={ALL}>Every project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {tags.length > 0 && (
            <select value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag" title="Show the branches with a thread carrying this tag">
              <option value={ALL}>Any tag</option>
              {tags.map((t) => (
                <option key={t} value={t}>
                  #{t}
                </option>
              ))}
            </select>
          )}
          <select aria-label="Focus stage" value={lane} onChange={(e) => setLane(e.target.value)}>
            <option value="">All stages</option>
            {STAGES.map((s) => <option key={s.id} value={s.id}>{s.label} ({n(s.id)})</option>)}
          </select>
          <button className="btn btn-sm" onClick={() => setState({ view: "sessions" })} title="Back to sessions (Esc)">
            Done
          </button>
        </div>
      </header>

      {all.length === 0 ? (
        <Empty
          icon="stages"
          line="No agent branches yet. A task started in its own worktree shows here, by stage."
          action={{ label: "New task", keys: "⌘N", run: newTask }}
        />
      ) : (
        <div className="st-board" style={lane ? { gridTemplateColumns: "1fr" } : undefined}>
          {STAGES.filter((s) => !lane || s.id === lane).map((s) => (
            <section key={s.id} className={`st-col is-${s.id}`} aria-label={`${s.label}, ${n(s.id)}`}>
              <h2 className="st-col-head" title={s.hint}>
                <span className="st-col-name">{s.label}</span>
                <span className="st-count">{n(s.id)}</span>
                {s.id === "merged" && canGo.length > 1 && (
                  <button className="link-btn st-col-act" onClick={() => askCleanUp(canGo)} title="Clean up every merged branch nothing would be lost from">
                    Clean up {canGo.length}
                  </button>
                )}
              </h2>
              <ul className="st-cards">
                {cols[s.id].map((c) => (
                  <Card key={c.worktree} card={c} state={state} now={now} verdict={verdicts.get(c.worktree)} onCleanUp={() => askCleanUp([c])} />
                ))}
                {n(s.id) === 0 && <Empty as="li" slot line={`${s.hint}.`} />}
              </ul>
            </section>
          ))}
        </div>
      )}
      {dialog && <ConfirmDialog d={dialog} onClose={() => setDialog(null)} />}
    </section>
  );
}

/** A PR's checks as a glyph: ✓ green, ✕ failing, • running. */
const CHECK_MARK: Record<StagePr["checks"], MarkKind | null> = { passing: "good", failing: "bad", pending: "pending", none: null };

function Card({ card, state, now, verdict, onCleanUp }: { card: StageCard; state: State; now: number; verdict: Verdict | undefined; onCleanUp: () => void }) {
  const project = state.projects[card.project];
  const thread = card.thread ? state.agents[card.thread.id] : undefined;
  const item = thread && itemOf(state, thread);
  const agent = item && asOne(item);
  const open = () => setState({ view: "sessions", selectedProject: card.project, ...(agent ? { selectedSession: { Agent: agent.id } } : {}) });
  const staged = !!item && !!stageIn(state, item);
  const age = card.since ? relativeTime(card.since, now) : "";
  const machine = state.machineOf[card.worktree];
  const git = state.git[card.worktree];
  const p = state.prs[card.worktree];
  const newer = p?.kind === "found" && p.pr.state === "merged" && !!git && !("error" in git) && !holdsPrWork(p.pr, git.head);
  // Its machine's own reason first: that's the one that goes by itself (S160).
  const stays = useAutoclean()[machine ?? ""]?.kept.find((k) => k.worktree === card.worktree)?.why ?? verdict?.keep;
  const keepText = stays ? `Stays: ${stays}` : card.pr?.state === "closed" ? "Closed without merging" : newer ? "Has commits after the merge" : null;
  return (
    <li className={`st-card has-review is-${card.stage}${card.idle ? " is-idle" : ""}`}>
      <button className="st-open" onClick={open} title={agent ? `Open ${agent.name}` : `Open ${project?.name ?? "the project"}`}>
        <span className="st-top">
          {project && <ProjectIcon project={project} size={14} />}
          <span className="st-project">{project?.name ?? "Unknown project"}</span>
          {machine && <span className="st-machine">{machine}</span>}
          <span className="st-age" title={card.since ? new Date(card.since).toLocaleString() : undefined}>
            {card.stage === "quiet" ? `${age} quiet` : age}
          </span>
        </span>
        <span className="st-branch">{card.branch}</span>
        {agent ? (
          <span className="st-thread">
            <AgentDot agent={agent} plate={<AgentIcon agent={agent} size={18} />} />
            <span className="st-thread-name">{agent.name}</span>
            {card.threads > 1 && <span className="st-more">+{card.threads - 1}</span>}
          </span>
        ) : (
          <span className="st-thread st-nothread">No open thread</span>
        )}
        {item && (
          <span className="st-line">
            <ItemLine item={item} plain={card.stage === "needs" || card.stage === "working" ? statusLine(item.speaks) : null} />
          </span>
        )}
        {card.pr && (
          <span className={`st-pr tone-${prTone(card.pr)}`} title={`${card.pr.title}: ${prWord(card.pr)}`}>
            <span className="st-pr-num">#{card.pr.number}</span>
            {CHECK_MARK[card.pr.checks] && card.pr.state !== "merged" && card.pr.state !== "closed" && (
              <span className={`st-checks is-${card.pr.checks}`} aria-hidden>
                <ToneMark tone={CHECK_MARK[card.pr.checks]} />
              </span>
            )}
            {!staged && <span>{prWord(card.pr)}</span>}
          </span>
        )}
      </button>
      {item && <ReviewOpen item={item} onOpen={(a) => setState({ view: "sessions", selectedProject: card.project, selectedSession: { Agent: a.id } })} />}
      {card.stage === "merged" && (
        <div className="st-act">
          {verdict?.keep === null ? (
            <button className="btn btn-sm" onClick={onCleanUp} title="Delete the worktree, its sessions and the local branch: its PR merged what's checked out">
              Clean up
            </button>
          ) : (
            keepText && <span className="st-keep">{keepText}</span>
          )}
        </div>
      )}
    </li>
  );
}

export function StagesRailButton() {
  const mine = useTaskReports().filter(t => taskLane(t) === "needs").length;
  const state = useAppState();
  const now = state.minute * 60_000 || Date.now();
  const cards = useMemo(() => cardsOf(state, now), [state, now]);
  const ready = cards.filter((c) => c.stage === "ready").length;
  const quiet = cards.filter((c) => c.stage === "quiet").length;
  return (
    <RailButton
      label="Stages"
      count={mine}
      keys="⇧⌘L"
      aria="Shift+Meta+L"
      detail={
        ready || quiet
          ? [ready && `${ready} ready to merge`, quiet && `${quiet} gone quiet`].filter(Boolean).join(", ") + "."
          : "Every branch by where it is: working, needs you, in review, ready, merged, quiet."
      }
      on={state.view === "stages"}
      onClick={() => setState((s) => ({ view: s.view === "stages" ? "sessions" : "stages" }))}
    >
      <StagesGlyph />
    </RailButton>
  );
}

/** Three columns of cards: the board. */
export function StagesGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <rect x="1.5" y="2.5" width="3.6" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="1.5" y="9" width="3.6" height="3.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="6.2" y="2.5" width="3.6" height="7" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="10.9" y="2.5" width="3.6" height="3.5" rx="1" fill="currentColor" opacity="0.85" />
    </svg>
  );
}
