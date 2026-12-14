// The Matrix's Projects tab (S86): a row per project, ranked by its backlog
// value (the sum of its three best scores), with its Reach to set, how many
// ideas it has open, and what's live there now. The top row answers "which
// project". Clicking one shows its ideas on the matrix. Live now is its
// work in motion (S112, riceMotion.ts): how many, then waiting on you,
// finished unread, a PR to review, to follow up, working, and overdue ideas,
// so the count and its parts come from one list. The rank stays the
// backlog's: it answers where to start something, and work in motion isn't
// a reason to start more there; the count beside it tempers that.
import { due, isOpen, type Idea } from "../nebula/ideaList";
import { setProjectReach } from "../nebula/ideas";
import { motionByProject, WIP_LIMIT, type Motion, type MotionItem } from "../nebula/riceMotion";
import { backlogValue, DEFAULT_REACH, round1, type Ranked } from "../nebula/rice";
import type { State } from "../nebula/store";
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
  overdue: number;
  /** In motion there (S112), and their scores summed. */
  moving: number;
  /** Its best in-motion score, for the hover. */
  best: number | null;
  by: Partial<Record<Motion, number>>;
}

function rowsOf(projects: Project[], ideas: Idea[], ranked: Ranked[], motion: MotionItem[], today: string): ProjectRow[] {
  const by = motionByProject(motion);
  const moving = (repo: string | null) => {
    const m = by.get(repo);
    return { moving: m?.count ?? 0, best: m?.best ?? null, by: m?.by ?? {} };
  };
  const of = (repo: string | null) => ({
    open: ideas.filter((i) => isOpen(i) && i.project === repo),
    scores: ranked.filter((r) => r.idea.project === repo).map((r) => r.score.score),
  });
  const rows: ProjectRow[] = projects.map((p) => {
    const { open, scores } = of(p.repo_path);
    return {
      key: p.repo_path,
      project: p,
      name: p.name,
      open: open.length,
      value: backlogValue(scores),
      scored: scores.length,
      overdue: open.filter((i) => due(i, today) === "overdue").length,
      ...moving(p.repo_path),
    };
  });
  const loose = of(null);
  if (loose.open.length || by.has(null))
    rows.push({
      key: "unsorted",
      project: null,
      name: "Unsorted",
      open: loose.open.length,
      value: backlogValue(loose.scores),
      scored: loose.scores.length,
      overdue: loose.open.filter((i) => due(i, today) === "overdue").length,
      ...moving(null),
    });
  // Best backlog first; then the one with more open; the sidebar's order after.
  return rows.map((r, n) => ({ r, n })).sort((a, b) => b.r.value - a.r.value || b.r.open - a.r.open || a.n - b.n).map(({ r }) => r);
}

export function MatrixProjects({
  state,
  projects,
  ideas,
  ranked,
  motion,
  today,
  onOpen,
}: {
  state: State;
  projects: Project[];
  ideas: Idea[];
  ranked: Ranked[];
  /** Everything in motion (riceMotion.ts), every project's. */
  motion: MotionItem[];
  today: string;
  /** Show one project's ideas: a repo path, or "unsorted". */
  onOpen: (key: string) => void;
}) {
  const rows = rowsOf(projects, ideas, ranked, motion, today);
  const top = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="mx-projects" aria-label="Projects by backlog value">
      <div className="mx-proj-head" aria-hidden>
        <span />
        <span>Project</span>
        <span title="Who its work helps; its ideas inherit it">Reach</span>
        <span className="is-num">Open</span>
        <span title="The sum of its three best open ideas' scores: what's worth starting there">Backlog value</span>
        <span title="Its work in motion (threads, started ideas among them) and what each wants, and overdue ideas">Live now</span>
      </div>
      <ol>
        {rows.map((r, n) => {
          const reach = r.project ? state.prefs.projectReach?.[r.project.repo_path] : undefined;
          const count = (m: Motion) => r.by[m] ?? 0;
          const live = [
            count("waiting") && { tone: "wait", text: `${count("waiting")} waiting on you` },
            count("unread") && { tone: "done", text: `${count("unread")} finished, unread` },
            count("review") && { tone: "pr", text: `${count("review")} PR${count("review") === 1 ? "" : "s"} to review` },
            count("followup") && { tone: "wait", text: `${count("followup")} to follow up` },
            count("working") && { tone: "work", text: `${count("working")} working` },
            count("idle") && { tone: "idle", text: `${count("idle")} quiet` },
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
                {r.moving > 0 && (
                  <span
                    className={`mx-proj-moving${r.moving >= WIP_LIMIT ? " is-busy" : ""}`}
                    title={`${r.moving} in motion${r.best !== null ? `; the best scores ${round1(r.best)} for the effort left` : ", none scored yet"}${r.moving >= WIP_LIMIT ? ". Finishing one may be worth more than starting another" : ""}`}
                  >
                    {r.moving} in motion
                  </span>
                )}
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
