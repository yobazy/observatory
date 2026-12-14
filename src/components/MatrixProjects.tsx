// The Matrix's Projects tab (S86): a row per project, ranked by its backlog
// value (the sum of its three best scores), with its Reach to set, how many
// ideas it has open, and what's live there now: threads waiting on you,
// finished and unread, open pull requests, overdue ideas. The top row
// answers "which project". Clicking one shows its ideas on the matrix.
import { due, isOpen, type Idea } from "../nebula/ideaList";
import { setProjectReach } from "../nebula/ideas";
import { backlogValue, DEFAULT_REACH, round1, type Ranked } from "../nebula/rice";
import { projectAgents, projectWorktrees, type State } from "../nebula/store";
import type { Project } from "../nebula/types";
import { ProjectIcon } from "./ProjectIcon";
import { FieldChips } from "./RiceFields";

interface ProjectRow {
  key: string;
  project: Project | null;
  name: string;
  open: number;
  value: number;
  /** How many of its ideas are scored. */
  scored: number;
  waiting: number;
  unread: number;
  prs: number;
  overdue: number;
}

function rowsOf(state: State, projects: Project[], ideas: Idea[], ranked: Ranked[], today: string): ProjectRow[] {
  const of = (repo: string | null) => ({
    open: ideas.filter((i) => isOpen(i) && i.project === repo),
    scores: ranked.filter((r) => r.idea.project === repo).map((r) => r.score.score),
  });
  const rows: ProjectRow[] = projects.map((p) => {
    const { open, scores } = of(p.repo_path);
    const agents = projectAgents(state, p.id);
    return {
      key: p.repo_path,
      project: p,
      name: p.name,
      open: open.length,
      value: backlogValue(scores),
      scored: scores.length,
      waiting: agents.filter((a) => a.status === "needs_feedback").length,
      unread: agents.filter((a) => a.status === "finished" && a.unseen).length,
      prs: projectWorktrees(state, p.id).filter((w) => {
        const pr = state.prs[w.id];
        return pr?.kind === "found" && (pr.pr.state === "open" || pr.pr.state === "draft");
      }).length,
      overdue: open.filter((i) => due(i, today) === "overdue").length,
    };
  });
  const loose = of(null);
  if (loose.open.length)
    rows.push({
      key: "unsorted",
      project: null,
      name: "Unsorted",
      open: loose.open.length,
      value: backlogValue(loose.scores),
      scored: loose.scores.length,
      waiting: 0,
      unread: 0,
      prs: 0,
      overdue: loose.open.filter((i) => due(i, today) === "overdue").length,
    });
  // Best backlog first; then the one with more open; the sidebar's order after.
  return rows.map((r, n) => ({ r, n })).sort((a, b) => b.r.value - a.r.value || b.r.open - a.r.open || a.n - b.n).map(({ r }) => r);
}

export function MatrixProjects({
  state,
  projects,
  ideas,
  ranked,
  today,
  onOpen,
}: {
  state: State;
  projects: Project[];
  ideas: Idea[];
  ranked: Ranked[];
  today: string;
  /** Show one project's ideas: a repo path, or "unsorted". */
  onOpen: (key: string) => void;
}) {
  const rows = rowsOf(state, projects, ideas, ranked, today);
  const top = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="mx-projects" aria-label="Projects by backlog value">
      <div className="mx-proj-head" aria-hidden>
        <span />
        <span>Project</span>
        <span title="Who its work helps; its ideas inherit it">Reach</span>
        <span className="is-num">Open</span>
        <span>Backlog value</span>
        <span>Live now</span>
      </div>
      <ol>
        {rows.map((r, n) => {
          const reach = r.project ? state.prefs.projectReach?.[r.project.repo_path] : undefined;
          const live = [
            r.waiting && { tone: "wait", text: `${r.waiting} waiting on you` },
            r.unread && { tone: "done", text: `${r.unread} finished, unread` },
            r.prs && { tone: "pr", text: `${r.prs} open PR${r.prs === 1 ? "" : "s"}` },
            r.overdue && { tone: "late", text: `${r.overdue} overdue idea${r.overdue === 1 ? "" : "s"}` },
          ].filter(Boolean) as { tone: string; text: string }[];
          return (
            <li key={r.key} className={`mx-proj-row${n === 0 && r.value > 0 ? " is-top" : ""}`}>
              <span className="mx-rank">{n + 1}</span>
              <button className="mx-proj-name" onClick={() => onOpen(r.key)} title={`Show ${r.name}'s ideas on the matrix`}>
                {r.project ? <ProjectIcon project={r.project} size={18} /> : <span className="mx-proj-dot is-unsorted" aria-hidden />}
                <span>{r.name}</span>
              </button>
              {r.project ? (
                <FieldChips
                  field="reach"
                  value={reach ?? DEFAULT_REACH}
                  soft={reach === undefined}
                  softWhy="not set yet"
                  onPick={(v) => void setProjectReach(r.project!.repo_path, v)}
                />
              ) : (
                <span className="mx-proj-fixed" title="Unsorted ideas reach just you unless set on the idea">
                  1 · just me
                </span>
              )}
              <span className="mx-proj-open is-num">{r.open}</span>
              <span className="mx-proj-value" title={r.scored ? `The sum of its ${Math.min(3, r.scored)} best scores, of ${r.scored} scored` : "No scored ideas yet"}>
                <b>{r.scored ? round1(r.value) : "–"}</b>
                <span className="mx-bar" aria-hidden>
                  <span style={{ transform: `scaleX(${r.value / top})` }} />
                </span>
              </span>
              <span className="mx-live">
                {live.length ? (
                  live.map((l) => (
                    <span key={l.tone} className={`mx-live-chip is-${l.tone}`}>
                      {l.text}
                    </span>
                  ))
                ) : (
                  <span className="mx-live-none">quiet</span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
