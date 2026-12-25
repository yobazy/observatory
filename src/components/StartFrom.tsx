// Where new work starts (S89, startFrom.ts): New task's From picker beside
// the branch name, and the "Start new work from" row on a project's page.
// Origin's branches and open pull requests are read through
// start_points.rs, kept a little while per repo so reopening New task
// doesn't ask gh again.
import { isDetached } from "../nebula/branches";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../nebula/client";
import { fromOptions, prBranch, startPlan, workBase, type AgentBranch, type FromOption, type OpenPr, type StartPlan, type WorkBase } from "../nebula/startFrom";
import type { ProjectCard } from "../nebula/cards";
import { useAppState } from "../nebula/store";
import type { Project, Worktree } from "../nebula/types";
import { Setting } from "./SettingsKit";

interface Points {
  originDefault: string | null;
  branches: string[];
  /** Local branches origin lacks: read for a project's base, not New task. */
  local: string[];
  prs: OpenPr[];
}
const NONE: Points = { originDefault: null, branches: [], local: [], prs: [] };
const KEEP_MS = 30_000;
const read = new Map<string, { at: number; points: Promise<Points> }>();

function startPoints(repo: string, prs: boolean): Promise<Points> {
  const key = `${prs ? "prs" : "branches"}:${repo}`;
  const hit = read.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.points;
  const points = Promise.all([
    invoke<{ default: string | null; branches: string[] }>("origin_branches", { repo }).catch(() => ({ default: null, branches: [] as string[] })),
    prs ? invoke<OpenPr[]>("gh_open_prs", { path: repo }).catch((): OpenPr[] => []) : Promise.resolve<OpenPr[]>([]),
    prs ? Promise.resolve<string[]>([]) : invoke<string[]>("local_branches", { repo }).catch((): string[] => []),
  ]).then(([o, p, l]) => ({ originDefault: o.default, branches: o.branches, local: l.filter((b) => !o.branches.includes(b)), prs: p }));
  read.set(key, { at: Date.now(), points });
  return points;
}

function usePoints(repo: string | null, prs: boolean): { points: Points; loading: boolean } {
  const [got, setGot] = useState<{ repo: string; points: Points } | null>(null);
  useEffect(() => {
    if (!repo || isPreview()) return;
    let stale = false;
    void startPoints(repo, prs).then((points) => !stale && setGot({ repo, points }));
    return () => {
      stale = true;
    };
  }, [repo, prs]);
  const ready = got?.repo === repo;
  return { points: ready ? got.points : NONE, loading: !!repo && !ready && !isPreview() };
}

const HEADING: Record<FromOption["kind"], string> = {
  base: "Base",
  branch: "Branches on origin",
  agent: "Agent branches: stack on one",
  pr: "Pull requests: work on its own branch",
};

export interface From {
  picked: FromOption;
  /** The branch a picked pull request's thread runs on. */
  prHead: string | null;
  /** The project's base is picked: Dispatch's queue can take the task. */
  isDefault: boolean;
  plan: (branch: string) => StartPlan;
  field: { all: FromOption[]; pick: (key: string) => void; loading: boolean; query: string; setQuery: (q: string) => void; shown: FromOption[] };
}

/** New task's From: the project's base (picked until another is), origin's
 *  branches, the agent branches among `worktrees` and, unless fanning out,
 *  open pull requests. A pull request linked in the task box is picked. */
export function useFrom(opts: {
  project: Project | undefined;
  card: ProjectCard | null;
  settings: Record<string, unknown>;
  worktrees: Worktree[];
  fanning: boolean;
  linkedPr: number | null;
}): From {
  const agents = useAppState().agents;
  const { points, loading } = usePoints(opts.project?.repo_path ?? null, true);
  const [key, setKey] = useState("base");
  const [query, setQuery] = useState("");
  const base = workBase(opts.card, opts.settings.worktree_base_branch);
  const agentBranches: AgentBranch[] = opts.worktrees
    // One on no branch has none to start from.
    .filter((w) => !w.is_main && !isDetached(w))
    .map((w) => ({ branch: w.branch, threads: Object.values(agents).filter((a) => a.worktree_id === w.id && !a.archived).map((a) => a.name) }));
  const input = { base, originDefault: points.originDefault, originBranches: points.branches, agentBranches, prs: opts.fanning ? null : points.prs };
  const all = fromOptions(input);
  const shown = useMemo(() => fromOptions({ ...input, query }), [JSON.stringify(input), query]);
  useEffect(() => {
    if (opts.linkedPr !== null && points.prs.some((p) => p.number === opts.linkedPr)) setKey(`pr:${opts.linkedPr}`);
  }, [opts.linkedPr, points.prs]);
  const picked = all.find((o) => o.key === key) ?? all[0];
  return {
    picked,
    prHead: picked.kind === "pr" ? prBranch(picked.pr) : null,
    isDefault: picked.kind === "base",
    plan: (branch) => startPlan(picked, branch),
    field: { all, pick: setKey, loading, query, setQuery, shown },
  };
}

/** What a pick means, under the field. */
function pickNote(o: FromOption): string | null {
  if (o.kind === "agent") return `Stacks on ${o.label}: the new branch is cut from its tip, unpushed commits too.`;
  if (o.kind === "pr") return `Works on the pull request's own branch, ${o.hint.replace(/ · draft$/, "")}, not a new one.`;
  return null;
}

/** The picker: a box that filters as you type, the list under it. */
export function FromField({ from }: { from: From }) {
  const { picked, field } = from;
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const shown = field.shown;
  useEffect(() => setAt(0), [field.query]);
  const choose = (o: FromOption) => {
    field.pick(o.key);
    setOpen(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // ⌘↵ starts the task from here too (LaunchDialog.tsx).
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) return;
    if (!open && (e.key === "ArrowDown" || e.key === "Enter")) {
      e.preventDefault();
      setOpen(true);
    } else if (open && e.key === "ArrowDown") {
      e.preventDefault();
      setAt((i) => Math.min(i + 1, shown.length - 1));
    } else if (open && e.key === "ArrowUp") {
      e.preventDefault();
      setAt((i) => Math.max(i - 1, 0));
    } else if (open && e.key === "Enter") {
      e.preventDefault();
      if (shown[at]) choose(shown[at]);
    } else if (open && e.key === "Escape") {
      // Closes the list, not the dialog.
      e.stopPropagation();
      setOpen(false);
    }
  };
  const note = pickNote(picked);
  return (
    <>
      <div className="field from-field">
        <label htmlFor="launch-from">From</label>
        <div className="from-pick">
          <input
            id="launch-from"
            role="combobox"
            aria-expanded={open}
            aria-controls="from-list"
            aria-autocomplete="list"
            value={open ? field.query : picked.label}
            placeholder={picked.label}
            onFocus={() => {
              field.setQuery("");
              setOpen(true);
            }}
            // After a pick the box still has the focus: a click opens it again.
            onClick={() => {
              if (open) return;
              field.setQuery("");
              setOpen(true);
            }}
            onBlur={() => setOpen(false)}
            onChange={(e) => {
              // Typing over a pick starts a new search, without the pick's name in it.
              const typed = e.target.value;
              field.setQuery(open ? typed : typed.startsWith(picked.label) ? typed.slice(picked.label.length) : typed);
              setOpen(true);
            }}
            onKeyDown={onKeyDown}
            spellCheck={false}
            title={`${picked.label}: ${picked.hint}`}
          />
          {open && (
            <div className="issue-results from-list" role="listbox" id="from-list" aria-label="Start from" aria-busy={field.loading}>
              {!shown.length && <p className="palette-empty">{field.loading ? "Reading branches and pull requests…" : "Nothing matches."}</p>}
              {shown.map((o, i) => (
                <div key={o.key}>
                  {(i === 0 || shown[i - 1].kind !== o.kind) && <p className="from-heading">{HEADING[o.kind]}</p>}
                  <div
                    role="option"
                    aria-selected={i === at}
                    className={`palette-item issue-item${i === at ? " is-hover" : ""}${o.key === picked.key ? " is-picked" : ""}`}
                    onMouseMove={() => setAt(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(o)}
                  >
                    <span className="issue-title">{o.label}</span>
                    <span className="palette-detail">{o.hint}</span>
                  </div>
                </div>
              ))}
              {field.loading && !!shown.length && <p className="palette-empty">Reading branches and pull requests…</p>}
            </div>
          )}
        </div>
      </div>
      {note && <p className="dialog-note from-note">{note}</p>}
    </>
  );
}

/** "Start new work from" on a project's page: Default, or one of origin's
 *  branches (or the one saved, should origin have dropped it). */
export function ProjectBaseRow({ repo, card, settings, patch }: { repo: string; card: ProjectCard; settings: Record<string, unknown>; patch: (p: Partial<ProjectCard>) => void }) {
  const { points } = usePoints(repo, false);
  const global: WorkBase = workBase(null, settings.worktree_base_branch);
  const fallback = global.ref ? `${global.ref}, from Settings` : `origin's default${points.originDefault ? `, ${points.originDefault}` : ""}`;
  const listed = [...points.branches, ...points.local];
  const names = !card.startFrom || listed.includes(card.startFrom) ? listed : [card.startFrom, ...listed];
  return (
    <Setting id="project-base">
      <div className="setting-text">
        <label className="setting-label" htmlFor="proj-base">
          Start new work from
        </label>
        <span className="setting-hint">The branch new worktrees are cut from. New task can pick another.</span>
      </div>
      <select id="proj-base" className="setting-input" value={card.startFrom ?? ""} onChange={(e) => patch({ startFrom: e.target.value || undefined })}>
        <option value="">Default ({fallback})</option>
        {names.map((b) => (
          <option key={b} value={b}>
            {b}
          </option>
        ))}
      </select>
    </Setting>
  );
}
